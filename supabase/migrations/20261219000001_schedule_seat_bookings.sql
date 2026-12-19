-- Migration: 20261219000001_schedule_seat_bookings.sql
-- Description: Add per-seat booking tracking (integer seat numbers), atomic race-condition-proof
--              seat reservation RPC, privacy-safe occupied seats lookup, and automatic seat release
--              on cancellation, rejection, or expiry.

BEGIN;

-- 1. Optional integer array on bookings for fast read display in /bookings and /operator
ALTER TABLE public.bookings
    ADD COLUMN IF NOT EXISTS seat_numbers INTEGER[];

-- 2. Per-seat reservation table with hard uniqueness constraint on active seats
CREATE TABLE IF NOT EXISTS public.booking_seats (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    booking_id UUID NOT NULL REFERENCES public.bookings(id) ON DELETE CASCADE,
    schedule_id UUID NOT NULL REFERENCES public.schedules(id) ON DELETE CASCADE,
    seat_number INTEGER NOT NULL CHECK (seat_number >= 1),
    status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'released')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    released_at TIMESTAMPTZ
);

-- Guarantees the same seat on the same schedule can never be double-booked while active
CREATE UNIQUE INDEX IF NOT EXISTS idx_booking_seats_unique_active
    ON public.booking_seats (schedule_id, seat_number)
    WHERE status = 'active';

CREATE INDEX IF NOT EXISTS idx_booking_seats_schedule_status
    ON public.booking_seats (schedule_id, status);

CREATE INDEX IF NOT EXISTS idx_booking_seats_booking_id
    ON public.booking_seats (booking_id);

-- 3. Row-Level Security (no direct client writes; reads scoped strictly)
ALTER TABLE public.booking_seats ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Customers can view own booking seats" ON public.booking_seats;
CREATE POLICY "Customers can view own booking seats"
    ON public.booking_seats FOR SELECT
    TO authenticated
    USING (
        EXISTS (
            SELECT 1 FROM public.bookings b
            WHERE b.id = booking_seats.booking_id
              AND b.customer_id = auth.uid()
        )
    );

DROP POLICY IF EXISTS "Operators and admins can view fleet booking seats" ON public.booking_seats;
CREATE POLICY "Operators and admins can view fleet booking seats"
    ON public.booking_seats FOR SELECT
    TO authenticated
    USING (
        public.get_current_user_role() IN ('admin', 'server')
        OR (
            public.get_current_user_role() = 'operator'
            AND EXISTS (
                SELECT 1
                FROM public.schedules s
                JOIN public.vehicles v ON v.id = s.vehicle_id
                WHERE s.id = booking_seats.schedule_id
                  AND v.owner_id = auth.uid()
            )
        )
    );

-- 4. Privacy-safe occupied seat lookup (returns only integer seat numbers, zero PII)
CREATE OR REPLACE FUNCTION public.get_occupied_seats(p_schedule_id UUID)
RETURNS INTEGER[]
LANGUAGE sql
SECURITY DEFINER
STABLE
SET search_path = public
AS $$
    SELECT COALESCE(ARRAY_AGG(bs.seat_number ORDER BY bs.seat_number), ARRAY[]::INTEGER[])
    FROM public.booking_seats bs
    JOIN public.bookings b ON b.id = bs.booking_id
    WHERE bs.schedule_id = p_schedule_id
      AND bs.status = 'active'
      AND b.deleted_at IS NULL
      AND b.status IN ('pending', 'approved', 'completed');
$$;

REVOKE ALL ON FUNCTION public.get_occupied_seats(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_occupied_seats(UUID) TO anon, authenticated;

-- 5. Atomic seat reservation RPC (locks schedule row + enforces partial unique index)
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
    SELECT id, total_seats, available_seats, status
    INTO v_schedule
    FROM public.schedules
    WHERE id = p_schedule_id
      AND deleted_at IS NULL
    FOR UPDATE;

    IF NOT FOUND OR v_schedule.status <> 'scheduled' THEN
        RETURN jsonb_build_object('success', false, 'error', 'Schedule not found or no longer available.');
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

-- 6. Update update_booking_status_atomic to release seat locks on reject/cancel
CREATE OR REPLACE FUNCTION public.update_booking_status_atomic(
    p_booking_id UUID,
    p_new_status TEXT,
    p_actor_id UUID,
    p_reason TEXT DEFAULT NULL
)
RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_booking RECORD;
    v_is_owner BOOLEAN := FALSE;
    v_actor_id UUID := COALESCE(auth.uid(), p_actor_id);
BEGIN
    IF auth.uid() IS NOT NULL AND p_actor_id IS DISTINCT FROM auth.uid() THEN
        RETURN 'unauthorized';
    END IF;

    SELECT b.id, b.status, b.schedule_id, b.seats_requested, b.booking_type
    INTO v_booking
    FROM public.bookings b
    WHERE b.id = p_booking_id
      AND b.deleted_at IS NULL
    FOR UPDATE;

    IF NOT FOUND THEN
        RETURN 'not_found';
    END IF;

    SELECT TRUE INTO v_is_owner
    FROM public.bookings b
    WHERE b.id = p_booking_id
      AND (
          EXISTS (
              SELECT 1 FROM public.schedules s
              JOIN public.vehicles v ON s.vehicle_id = v.id
              WHERE s.id = b.schedule_id AND v.owner_id = v_actor_id
          )
          OR EXISTS (
              SELECT 1 FROM public.booking_vehicles bv
              JOIN public.vehicles v ON bv.vehicle_id = v.id
              WHERE bv.booking_id = b.id AND v.owner_id = v_actor_id
          )
      );

    IF NOT COALESCE(v_is_owner, FALSE) THEN
        RETURN 'unauthorized';
    END IF;

    IF p_new_status IN ('approved', 'rejected') AND v_booking.status <> 'pending' THEN
        RETURN 'invalid_transition';
    END IF;

    IF p_new_status = 'cancelled' AND v_booking.status <> 'approved' THEN
        RETURN 'invalid_transition';
    END IF;

    IF p_new_status = 'cancelled' AND p_reason IS NOT NULL THEN
        UPDATE public.bookings
        SET status = p_new_status,
            operator_notes = 'Cancelled by operator: ' || TRIM(p_reason)
        WHERE id = p_booking_id;
    ELSIF p_new_status = 'rejected' AND p_reason IS NOT NULL THEN
        UPDATE public.bookings
        SET status = p_new_status,
            operator_notes = 'Rejected: ' || TRIM(p_reason)
        WHERE id = p_booking_id;
    ELSE
        UPDATE public.bookings
        SET status = p_new_status
        WHERE id = p_booking_id;
    END IF;

    IF p_new_status IN ('rejected', 'cancelled') THEN
        UPDATE public.booking_seats
        SET status = 'released',
            released_at = now()
        WHERE booking_id = p_booking_id
          AND status = 'active';

        IF v_booking.schedule_id IS NOT NULL AND v_booking.seats_requested IS NOT NULL THEN
            PERFORM public.restore_seats(v_booking.schedule_id, v_booking.seats_requested);
        END IF;
    END IF;

    RETURN 'success';
END;
$$;

REVOKE EXECUTE ON FUNCTION public.update_booking_status_atomic(UUID, TEXT, UUID, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.update_booking_status_atomic(UUID, TEXT, UUID, TEXT) TO authenticated;

-- 7. Update cancel_booking_atomic to release seat locks on customer cancellation
CREATE OR REPLACE FUNCTION public.cancel_booking_atomic(
    p_booking_id UUID,
    p_customer_id UUID
)
RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_booking RECORD;
    v_customer_id UUID := COALESCE(auth.uid(), p_customer_id);
BEGIN
    IF auth.uid() IS NOT NULL AND p_customer_id IS DISTINCT FROM auth.uid() THEN
        RETURN 'unauthorized';
    END IF;

    SELECT b.id, b.status, b.schedule_id, b.seats_requested, b.customer_id
    INTO v_booking
    FROM public.bookings b
    WHERE b.id = p_booking_id
      AND b.deleted_at IS NULL
    FOR UPDATE;

    IF NOT FOUND THEN
        RETURN 'not_found';
    END IF;

    IF v_booking.customer_id <> v_customer_id THEN
        RETURN 'unauthorized';
    END IF;

    IF v_booking.status <> 'pending' THEN
        RETURN 'not_pending';
    END IF;

    UPDATE public.bookings
    SET status = 'cancelled'
    WHERE id = p_booking_id;

    UPDATE public.booking_seats
    SET status = 'released',
        released_at = now()
    WHERE booking_id = p_booking_id
      AND status = 'active';

    IF v_booking.schedule_id IS NOT NULL AND v_booking.seats_requested IS NOT NULL THEN
        PERFORM public.restore_seats(v_booking.schedule_id, v_booking.seats_requested);
    END IF;

    RETURN 'success';
END;
$$;

REVOKE EXECUTE ON FUNCTION public.cancel_booking_atomic(UUID, UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.cancel_booking_atomic(UUID, UUID) TO authenticated;

-- 8. Update expire_stale_bookings to release expired seat locks
CREATE OR REPLACE FUNCTION public.expire_stale_bookings()
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    expired_count INTEGER := 0;
    rec RECORD;
BEGIN
    FOR rec IN
        SELECT b.id, b.schedule_id, b.seats_requested
        FROM public.bookings b
        WHERE b.status = 'pending'
          AND b.created_at < now() - interval '24 hours'
          AND b.deleted_at IS NULL
    LOOP
        UPDATE public.bookings
        SET status = 'cancelled',
            operator_notes = COALESCE(operator_notes || ' | ', '') || 'Auto-expired: pending for over 24 hours'
        WHERE id = rec.id;

        UPDATE public.booking_seats
        SET status = 'released',
            released_at = now()
        WHERE booking_id = rec.id
          AND status = 'active';

        IF rec.schedule_id IS NOT NULL AND rec.seats_requested IS NOT NULL THEN
            PERFORM public.restore_seats(rec.schedule_id, rec.seats_requested);
        END IF;

        expired_count := expired_count + 1;
    END LOOP;

    RETURN expired_count;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.expire_stale_bookings() FROM PUBLIC, anon, authenticated;

COMMIT;
