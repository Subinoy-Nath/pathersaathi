-- Migration: 20261230000003_notify_operator_on_whole_bus_booking.sql
-- Description: Notify each owning operator via private server_notifications whenever
--              a customer submits a whole-bus (charter) booking. Groups multiple buses
--              owned by the same operator into a single notification so operators never
--              get duplicate alerts or see another operator's vehicles.

BEGIN;

CREATE OR REPLACE FUNCTION public.book_whole_vehicle_atomic(
    p_vehicle_ids UUID[],
    p_travel_date DATE,
    p_occasion TEXT,
    p_customer_id UUID,
    p_booking_reference TEXT,
    p_contact_phone TEXT
) RETURNS UUID AS $$
DECLARE
    v_booking_id UUID;
    v_vehicle_id UUID;
    v_unique_vehicle_ids UUID[];
    v_has_conflict BOOLEAN;
    v_phone TEXT;
    v_customer_name TEXT;
    v_date_label TEXT;
    v_occasion_clean TEXT;
    v_owner RECORD;
    v_title TEXT;
    v_message TEXT;
BEGIN
    IF auth.uid() IS NULL OR auth.uid() <> p_customer_id THEN
        RAISE EXCEPTION 'AUTH_REQUIRED' USING ERRCODE = '42501';
    END IF;

    v_phone := trim(COALESCE(p_contact_phone, ''));
    IF v_phone = '' OR v_phone !~ '^\+91[6-9][0-9]{9}$' THEN
        RAISE EXCEPTION 'PHONE_REQUIRED' USING ERRCODE = 'P0001';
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
        contact_phone,
        status
    ) VALUES (
        p_booking_reference,
        p_customer_id,
        'whole_vehicle',
        p_travel_date,
        p_occasion,
        v_phone,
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

    -- 3. Notify each owning operator privately (one grouped notification per operator)
    SELECT COALESCE(NULLIF(btrim(u.name), ''), 'A customer')
    INTO v_customer_name
    FROM public.users u
    WHERE u.id = p_customer_id;

    v_customer_name := COALESCE(v_customer_name, 'A customer');
    v_date_label := to_char(p_travel_date, 'DD Mon YYYY');
    v_occasion_clean := COALESCE(NULLIF(left(btrim(COALESCE(p_occasion, '')), 120), ''), 'Not specified');

    FOR v_owner IN
        SELECT
            v.owner_id,
            COUNT(*)::INTEGER AS bus_count,
            MIN(v.name) AS single_bus_name,
            STRING_AGG(
                CASE
                    WHEN NULLIF(btrim(COALESCE(v.registration_number, '')), '') IS NOT NULL
                        THEN format('%s (%s)', v.name, btrim(v.registration_number))
                    ELSE v.name
                END,
                ', '
                ORDER BY v.name
            ) AS buses_label
        FROM public.vehicles v
        WHERE v.id = ANY(v_unique_vehicle_ids)
          AND v.deleted_at IS NULL
          AND v.owner_id IS NOT NULL
        GROUP BY v.owner_id
    LOOP
        IF v_owner.bus_count = 1 THEN
            v_title := left(
                format('Whole Bus Booking: %s (%s)', v_owner.single_bus_name, to_char(p_travel_date, 'DD Mon')),
                100
            );
        ELSE
            v_title := left(
                format('Whole Bus Booking: %s Buses (%s)', v_owner.bus_count, to_char(p_travel_date, 'DD Mon')),
                100
            );
        END IF;

        v_message := left(
            format(
                'Ref: %s. %s booked %s for %s. Occasion: %s. Contact: %s. Please review and approve.',
                COALESCE(p_booking_reference, 'N/A'),
                v_customer_name,
                v_owner.buses_label,
                v_date_label,
                v_occasion_clean,
                v_phone
            ),
            500
        );

        INSERT INTO public.server_notifications (
            title,
            message,
            severity,
            target_role,
            recipient_user_id,
            link_url,
            is_active,
            expires_at
        )
        VALUES (
            v_title,
            v_message,
            'info',
            'operator',
            v_owner.owner_id,
            '/operator',
            true,
            now() + interval '14 days'
        );
    END LOOP;

    RETURN v_booking_id;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER
   SET search_path = public;

REVOKE ALL ON FUNCTION public.book_whole_vehicle_atomic(UUID[], DATE, TEXT, UUID, TEXT, TEXT) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.book_whole_vehicle_atomic(UUID[], DATE, TEXT, UUID, TEXT, TEXT) FROM anon;
GRANT EXECUTE ON FUNCTION public.book_whole_vehicle_atomic(UUID[], DATE, TEXT, UUID, TEXT, TEXT) TO authenticated;

COMMIT;
