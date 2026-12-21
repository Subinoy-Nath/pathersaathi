-- Migration: 20261221000008_booking_cutoff_10min.sql
-- Description: Enforce at the database RPC level that ticket/seat bookings close
--              10 minutes before the scheduled departure_time.

BEGIN;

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
BEGIN
    IF v_user_id IS NULL THEN
        RETURN jsonb_build_object('success', false, 'error', 'AUTH_REQUIRED');
    END IF;

    IF p_seat_numbers IS NULL OR array_length(p_seat_numbers, 1) IS NULL THEN
        RETURN jsonb_build_object('success', false, 'error', 'Please select at least one seat.');
    END IF;

    -- Reject NULL elements and normalize to sorted unique integers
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

    -- Lock the schedule row to serialize concurrent bookings cleanly
    SELECT id, departure_time, total_seats, available_seats, status
    INTO v_schedule
    FROM public.schedules
    WHERE id = p_schedule_id
      AND deleted_at IS NULL
    FOR UPDATE;

    IF NOT FOUND OR v_schedule.status <> 'scheduled' THEN
        RETURN jsonb_build_object('success', false, 'error', 'Schedule not found or no longer available.');
    END IF;

    -- Allow bookings strictly up to 10 minutes before departure
    IF v_schedule.departure_time <= (now() + INTERVAL '10 minutes') THEN
        RETURN jsonb_build_object(
            'success', false,
            'error', 'Booking is closed. Ticket bookings close 10 minutes before departure.'
        );
    END IF;

    -- Validate all requested seats exist within this bus's capacity
    IF EXISTS (SELECT 1 FROM unnest(v_sorted_seats) AS s WHERE s > v_schedule.total_seats) THEN
        RETURN jsonb_build_object(
            'success', false,
            'error', format('Invalid seat number. This bus only has seats 1 to %s.', v_schedule.total_seats)
        );
    END IF;

    -- Check for already sold/reserved seats before decrementing available_seats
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

    -- Decrement available_seats atomically
    UPDATE public.schedules
    SET available_seats = available_seats - v_seat_count
    WHERE id = p_schedule_id;

    -- Insert booking record with integer seat_numbers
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

    -- Insert one active lock row per seat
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
