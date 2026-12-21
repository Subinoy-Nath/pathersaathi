-- Migration: 20261221000003_whole_vehicle_availability.sql
-- Description: Privacy-safe RPC to check which buses are already reserved for whole-bus
--              charter on a given date, plus atomic double-booking guard inside
--              book_whole_vehicle_atomic.

BEGIN;

-- 1. Supporting indexes for fast date-based charter availability lookups
CREATE INDEX IF NOT EXISTS idx_bookings_whole_vehicle_date_status
    ON public.bookings (travel_date, status)
    WHERE booking_type = 'whole_vehicle' AND deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_booking_vehicles_vehicle_booking
    ON public.booking_vehicles (vehicle_id, booking_id)
    WHERE deleted_at IS NULL;

-- 2. Privacy-safe RPC: returns only reserved vehicle UUIDs for a date (zero PII)
CREATE OR REPLACE FUNCTION public.get_reserved_whole_vehicles(p_travel_date DATE)
RETURNS UUID[]
LANGUAGE sql
SECURITY DEFINER
STABLE
SET search_path = public
AS $$
    SELECT COALESCE(ARRAY_AGG(DISTINCT bv.vehicle_id), ARRAY[]::UUID[])
    FROM public.booking_vehicles bv
    JOIN public.bookings b ON b.id = bv.booking_id
    WHERE b.booking_type = 'whole_vehicle'
      AND b.travel_date = p_travel_date
      AND b.deleted_at IS NULL
      AND bv.deleted_at IS NULL
      AND b.status IN ('pending', 'approved', 'completed');
$$;

REVOKE ALL ON FUNCTION public.get_reserved_whole_vehicles(DATE) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_reserved_whole_vehicles(DATE) TO anon, authenticated;

-- 3. Guard book_whole_vehicle_atomic against race-condition double reservations
CREATE OR REPLACE FUNCTION public.book_whole_vehicle_atomic(
    p_vehicle_ids UUID[],
    p_travel_date DATE,
    p_occasion TEXT,
    p_customer_id UUID,
    p_booking_reference TEXT
) RETURNS UUID AS $$
DECLARE
    v_booking_id UUID;
    v_vehicle_id UUID;
    v_unique_vehicle_ids UUID[];
    v_has_conflict BOOLEAN;
BEGIN
    IF auth.uid() IS NULL OR auth.uid() <> p_customer_id THEN
        RAISE EXCEPTION 'AUTH_REQUIRED' USING ERRCODE = '42501';
    END IF;

    IF p_vehicle_ids IS NULL OR array_length(p_vehicle_ids, 1) IS NULL THEN
        RAISE EXCEPTION 'INVALID_VEHICLES' USING ERRCODE = 'P0001';
    END IF;

    SELECT ARRAY_AGG(DISTINCT id ORDER BY id)
      INTO v_unique_vehicle_ids
    FROM unnest(p_vehicle_ids) AS id
    WHERE id IS NOT NULL;

    IF v_unique_vehicle_ids IS NULL OR array_length(v_unique_vehicle_ids, 1) IS NULL THEN
        RAISE EXCEPTION 'INVALID_VEHICLES' USING ERRCODE = 'P0001';
    END IF;

    -- Lock requested vehicle rows in deterministic order to serialize concurrent charter requests
    PERFORM 1
    FROM public.vehicles v
    WHERE v.id = ANY(v_unique_vehicle_ids)
      AND v.is_active = true
      AND v.deleted_at IS NULL
    ORDER BY v.id
    FOR UPDATE;

    -- Check if any requested vehicle already has an active whole-bus booking on p_travel_date
    SELECT EXISTS (
        SELECT 1
        FROM public.booking_vehicles bv
        JOIN public.bookings b ON b.id = bv.booking_id
        WHERE bv.vehicle_id = ANY(v_unique_vehicle_ids)
          AND bv.deleted_at IS NULL
          AND b.deleted_at IS NULL
          AND b.booking_type = 'whole_vehicle'
          AND b.travel_date = p_travel_date
          AND b.status IN ('pending', 'approved', 'completed')
    ) INTO v_has_conflict;

    IF v_has_conflict THEN
        RAISE EXCEPTION 'VEHICLE_ALREADY_RESERVED' USING ERRCODE = 'P0001';
    END IF;

    -- 1. Insert the booking record
    INSERT INTO public.bookings (
        booking_reference,
        customer_id,
        booking_type,
        travel_date,
        occasion,
        status
    ) VALUES (
        p_booking_reference,
        p_customer_id,
        'whole_vehicle',
        p_travel_date,
        p_occasion,
        'pending'
    ) RETURNING id INTO v_booking_id;

    -- 2. Link all unique vehicles via booking_vehicles
    FOREACH v_vehicle_id IN ARRAY v_unique_vehicle_ids
    LOOP
        INSERT INTO public.booking_vehicles (
            booking_id,
            vehicle_id
        ) VALUES (
            v_booking_id,
            v_vehicle_id
        );
    END LOOP;

    RETURN v_booking_id;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER
   SET search_path = public;

REVOKE ALL ON FUNCTION public.book_whole_vehicle_atomic(UUID[], DATE, TEXT, UUID, TEXT) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.book_whole_vehicle_atomic(UUID[], DATE, TEXT, UUID, TEXT) FROM anon;
GRANT EXECUTE ON FUNCTION public.book_whole_vehicle_atomic(UUID[], DATE, TEXT, UUID, TEXT) TO authenticated;

COMMIT;
