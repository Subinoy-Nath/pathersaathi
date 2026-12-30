-- Migration: 20261230000001_vehicle_advance_booking_days.sql
-- Description: Allow operators to limit advance seat booking per bus (for selected buses
--              or all buses owned by the operator). NULL means unlimited; 0 means same day only;
--              positive integer N means customers can book up to N days ahead in IST.

BEGIN;

ALTER TABLE public.vehicles
    ADD COLUMN IF NOT EXISTS advance_booking_days INTEGER NULL;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE conname = 'vehicles_advance_booking_days_range_check'
          AND conrelid = 'public.vehicles'::regclass
    ) THEN
        ALTER TABLE public.vehicles
            ADD CONSTRAINT vehicles_advance_booking_days_range_check
            CHECK (
                advance_booking_days IS NULL
                OR (advance_booking_days >= 0 AND advance_booking_days <= 365)
            );
    END IF;
END $$;

COMMENT ON COLUMN public.vehicles.advance_booking_days IS
    'Maximum days in advance (IST calendar days) customers may book seats on this bus. NULL = no limit, 0 = same day only, N = today + N days.';

-- Ensure public.vehicles emits Realtime events for live operator & passenger updates
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM pg_publication_tables
        WHERE pubname = 'supabase_realtime' AND tablename = 'vehicles'
    ) THEN
        ALTER PUBLICATION supabase_realtime ADD TABLE public.vehicles;
    END IF;
END $$;

-- Enforce advance_booking_days inside atomic seat booking RPC while preserving
-- seat_booking_enabled, 10-minute cutoff, and separate cabin seat validation (C1..C10).
CREATE OR REPLACE FUNCTION public.book_specific_seats(
    p_schedule_id UUID,
    p_travel_date DATE,
    p_seat_numbers INTEGER[],
    p_booking_reference TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_user_id UUID := auth.uid();
    v_schedule RECORD;
    v_sorted_seats INTEGER[];
    v_seat_count INTEGER;
    v_unique_count INTEGER;
    v_taken_seats INTEGER[];
    v_booking_id UUID;
    v_cabin_enabled BOOLEAN := false;
    v_cabin_start INTEGER := 0;
    v_cabin_end INTEGER := 0;
    v_bad_seat INTEGER;
    v_today_ist DATE;
    v_departure_date_ist DATE;
    v_max_date_ist DATE;
BEGIN
    IF v_user_id IS NULL THEN
        RETURN jsonb_build_object('success', false, 'error', 'AUTH_REQUIRED');
    END IF;

    IF p_seat_numbers IS NULL OR array_length(p_seat_numbers, 1) IS NULL THEN
        RETURN jsonb_build_object('success', false, 'error', 'Please select at least one seat.');
    END IF;

    IF EXISTS (SELECT 1 FROM unnest(p_seat_numbers) AS s WHERE s IS NULL OR s < 1) THEN
        RETURN jsonb_build_object('success', false, 'error', 'Seat numbers must be positive integers.');
    END IF;

    SELECT ARRAY_AGG(DISTINCT s ORDER BY s), COUNT(DISTINCT s)
    INTO v_sorted_seats, v_unique_count
    FROM unnest(p_seat_numbers) AS s;

    v_seat_count := array_length(p_seat_numbers, 1);

    IF v_unique_count IS DISTINCT FROM v_seat_count THEN
        RETURN jsonb_build_object('success', false, 'error', 'Duplicate seat numbers are not allowed.');
    END IF;

    IF v_seat_count < 1 OR v_seat_count > 20 THEN
        RETURN jsonb_build_object('success', false, 'error', 'Invalid number of seats (1-20 allowed).');
    END IF;

    -- Lock the schedule row and read vehicle flags, layout, and advance booking limit
    SELECT
        s.id,
        s.departure_time,
        s.total_seats,
        s.available_seats,
        s.status,
        v.seat_booking_enabled,
        v.seat_layout,
        v.advance_booking_days
    INTO v_schedule
    FROM public.schedules s
    JOIN public.vehicles v ON v.id = s.vehicle_id
    WHERE s.id = p_schedule_id
      AND s.deleted_at IS NULL
    FOR UPDATE OF s;

    IF NOT FOUND OR v_schedule.status <> 'scheduled' THEN
        RETURN jsonb_build_object('success', false, 'error', 'Schedule not found or no longer available.');
    END IF;

    IF COALESCE(v_schedule.seat_booking_enabled, true) = false THEN
        RETURN jsonb_build_object(
            'success', false,
            'error', 'Seat booking is currently disabled for this bus.'
        );
    END IF;

    -- Enforce operator-configured advance seat booking limit using actual departure date in IST
    IF v_schedule.advance_booking_days IS NOT NULL THEN
        v_today_ist := (now() AT TIME ZONE 'Asia/Kolkata')::date;
        v_departure_date_ist := (v_schedule.departure_time AT TIME ZONE 'Asia/Kolkata')::date;
        v_max_date_ist := v_today_ist + v_schedule.advance_booking_days;

        IF v_departure_date_ist > v_max_date_ist THEN
            RETURN jsonb_build_object(
                'success', false,
                'error', format(
                    'Advance seat booking for this bus is limited to %s (available up to %s).',
                    CASE
                        WHEN v_schedule.advance_booking_days = 0 THEN 'same day only'
                        WHEN v_schedule.advance_booking_days = 1 THEN '1 day in advance'
                        ELSE format('%s days in advance', v_schedule.advance_booking_days)
                    END,
                    to_char(v_max_date_ist, 'DD Mon YYYY')
                )
            );
        END IF;
    END IF;

    -- Allow bookings strictly up to 10 minutes before departure
    IF v_schedule.departure_time <= (now() + INTERVAL '10 minutes') THEN
        RETURN jsonb_build_object(
            'success', false,
            'error', 'Booking is closed. Ticket bookings close 10 minutes before departure.'
        );
    END IF;

    -- Extract optional separate cabin seat range (C1..C10 mapped to IDs 101..110)
    IF v_schedule.seat_layout IS NOT NULL
       AND (v_schedule.seat_layout->'cabin'->>'enabled')::boolean IS TRUE THEN
        v_cabin_enabled := true;
        v_cabin_start := COALESCE((v_schedule.seat_layout->'cabin'->>'start_seat')::integer, 1);
        v_cabin_end := COALESCE((v_schedule.seat_layout->'cabin'->>'end_seat')::integer, 1);
    END IF;

    -- Validate cabin seat IDs (101..110) against cabin config and deck seats (1..100) against capacity
    FOREACH v_bad_seat IN ARRAY v_sorted_seats LOOP
        IF v_bad_seat BETWEEN 101 AND 110 THEN
            IF NOT v_cabin_enabled
               OR (v_bad_seat - 100) < v_cabin_start
               OR (v_bad_seat - 100) > v_cabin_end THEN
                RETURN jsonb_build_object(
                    'success', false,
                    'error', format('Invalid cabin seat C%s for this bus layout.', v_bad_seat - 100)
                );
            END IF;
        ELSIF v_bad_seat > 110 OR v_bad_seat > v_schedule.total_seats THEN
            RETURN jsonb_build_object(
                'success', false,
                'error', format('Invalid seat number. This bus only has seats 1 to %s.', v_schedule.total_seats)
            );
        END IF;
    END LOOP;

    SELECT ARRAY_AGG(bs.seat_number ORDER BY bs.seat_number)
    INTO v_taken_seats
    FROM public.booking_seats bs
    JOIN public.bookings b ON b.id = bs.booking_id
    WHERE bs.schedule_id = p_schedule_id
      AND bs.status = 'active'
      AND b.deleted_at IS NULL
      AND bs.seat_number = ANY(v_sorted_seats);

    IF v_taken_seats IS NOT NULL AND array_length(v_taken_seats, 1) > 0 THEN
        RETURN jsonb_build_object(
            'success', false,
            'error', 'SEAT_TAKEN',
            'taken_seats', to_jsonb(v_taken_seats)
        );
    END IF;

    IF v_schedule.available_seats < v_seat_count THEN
        RETURN jsonb_build_object('success', false, 'error', 'Not enough seats available.');
    END IF;

    UPDATE public.schedules
    SET available_seats = available_seats - v_seat_count
    WHERE id = p_schedule_id;

    INSERT INTO public.bookings (
        booking_reference,
        customer_id,
        booking_type,
        schedule_id,
        travel_date,
        seats_requested,
        seat_numbers,
        status
    )
    VALUES (
        p_booking_reference,
        v_user_id,
        'ticket',
        p_schedule_id,
        p_travel_date,
        v_seat_count,
        v_sorted_seats,
        'pending'
    )
    RETURNING id INTO v_booking_id;

    INSERT INTO public.booking_seats (booking_id, schedule_id, seat_number, status)
    SELECT v_booking_id, p_schedule_id, s, 'active'
    FROM unnest(v_sorted_seats) AS s;

    RETURN jsonb_build_object(
        'success', true,
        'booking_id', v_booking_id,
        'booking_reference', p_booking_reference,
        'seat_numbers', to_jsonb(v_sorted_seats)
    );
EXCEPTION
    WHEN unique_violation THEN
        SELECT ARRAY_AGG(bs.seat_number ORDER BY bs.seat_number)
        INTO v_taken_seats
        FROM public.booking_seats bs
        WHERE bs.schedule_id = p_schedule_id
          AND bs.status = 'active'
          AND bs.seat_number = ANY(v_sorted_seats);

        RETURN jsonb_build_object(
            'success', false,
            'error', 'SEAT_TAKEN',
            'taken_seats', COALESCE(to_jsonb(v_taken_seats), '[]'::jsonb)
        );
END;
$$;

REVOKE ALL ON FUNCTION public.book_specific_seats(UUID, DATE, INTEGER[], TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.book_specific_seats(UUID, DATE, INTEGER[], TEXT) TO authenticated;

COMMIT;
