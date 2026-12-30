-- Migration: 20261230000002_operator_change_schedule_bus.sql
-- Description: Allow an operator to atomically replace the bus assigned to a selected
--              schedule (scheduled, boarding, or paused) with another bus they own,
--              safely preserving booked seats and notifying every booked passenger
--              via server_notifications with the new bus name and registration number.

BEGIN;

CREATE OR REPLACE FUNCTION public.operator_change_schedule_bus(
    p_schedule_id UUID,
    p_new_vehicle_id UUID,
    p_reason TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_caller_id UUID := auth.uid();
    v_role TEXT;
    v_verification_status TEXT;
    v_schedule RECORD;
    v_old_vehicle RECORD;
    v_new_vehicle RECORD;
    v_booked_from_diff INTEGER := 0;
    v_booked_from_bookings INTEGER := 0;
    v_booked_seats INTEGER := 0;
    v_max_deck_seat INTEGER := 0;
    v_origin_name TEXT;
    v_dest_name TEXT;
    v_dep_label TEXT;
    v_old_bus_label TEXT;
    v_new_reg_label TEXT;
    v_clean_reason TEXT;
    v_title TEXT;
    v_message TEXT;
    v_booking RECORD;
    v_notified_count INTEGER := 0;
BEGIN
    IF v_caller_id IS NULL THEN
        RETURN jsonb_build_object('success', false, 'error', 'You must be logged in.');
    END IF;

    SELECT role, verification_status
    INTO v_role, v_verification_status
    FROM public.users
    WHERE id = v_caller_id;

    IF v_role IS DISTINCT FROM 'operator' THEN
        RETURN jsonb_build_object('success', false, 'error', 'Only operators can change the bus for a schedule.');
    END IF;

    IF v_verification_status = 'suspended' THEN
        RETURN jsonb_build_object('success', false, 'error', 'Your operator account is temporarily suspended.');
    END IF;

    IF p_schedule_id IS NULL OR p_new_vehicle_id IS NULL THEN
        RETURN jsonb_build_object('success', false, 'error', 'Schedule and new bus are required.');
    END IF;

    -- Lock the schedule row and verify operator owns the currently assigned vehicle
    SELECT
        s.id,
        s.vehicle_id,
        s.route_id,
        s.departure_time,
        s.total_seats,
        s.available_seats,
        s.status,
        s.deleted_at,
        v.owner_id AS current_owner_id
    INTO v_schedule
    FROM public.schedules s
    JOIN public.vehicles v ON v.id = s.vehicle_id
    WHERE s.id = p_schedule_id
    FOR UPDATE OF s;

    IF NOT FOUND OR v_schedule.deleted_at IS NOT NULL THEN
        RETURN jsonb_build_object('success', false, 'error', 'Schedule not found.');
    END IF;

    IF v_schedule.current_owner_id IS DISTINCT FROM v_caller_id THEN
        RETURN jsonb_build_object('success', false, 'error', 'You can only change buses for your own schedules.');
    END IF;

    IF v_schedule.status NOT IN ('scheduled', 'boarding', 'paused') THEN
        RETURN jsonb_build_object('success', false, 'error', 'Cannot change bus for an in-transit, completed, or cancelled schedule.');
    END IF;

    IF v_schedule.vehicle_id = p_new_vehicle_id THEN
        RETURN jsonb_build_object('success', false, 'error', 'Please select a different bus than the currently assigned one.');
    END IF;

    -- Read old bus details for passenger notification
    SELECT id, name, registration_number
    INTO v_old_vehicle
    FROM public.vehicles
    WHERE id = v_schedule.vehicle_id;

    -- Verify new vehicle exists, is not deleted, and belongs to the same operator
    SELECT id, name, registration_number, capacity_seats, owner_id, deleted_at
    INTO v_new_vehicle
    FROM public.vehicles
    WHERE id = p_new_vehicle_id;

    IF NOT FOUND OR v_new_vehicle.deleted_at IS NOT NULL THEN
        RETURN jsonb_build_object('success', false, 'error', 'Selected replacement bus was not found.');
    END IF;

    IF v_new_vehicle.owner_id IS DISTINCT FROM v_caller_id THEN
        RETURN jsonb_build_object('success', false, 'error', 'You can only assign buses from your own fleet.');
    END IF;

    -- Ensure capacity safely accommodates all already-booked seats
    v_booked_from_diff := GREATEST(0, COALESCE(v_schedule.total_seats, 0) - COALESCE(v_schedule.available_seats, 0));

    SELECT COALESCE(SUM(b.seats_requested), 0)::INTEGER
    INTO v_booked_from_bookings
    FROM public.bookings b
    WHERE b.schedule_id = p_schedule_id
      AND b.deleted_at IS NULL
      AND b.status IN ('pending', 'approved');

    v_booked_seats := GREATEST(v_booked_from_diff, v_booked_from_bookings);

    IF v_new_vehicle.capacity_seats < v_booked_seats THEN
        RETURN jsonb_build_object(
            'success', false,
            'error', format(
                'Cannot switch to "%s" (%s seats) because %s seat%s already booked on this schedule.',
                v_new_vehicle.name,
                v_new_vehicle.capacity_seats,
                v_booked_seats,
                CASE WHEN v_booked_seats = 1 THEN ' is' ELSE 's are' END
            )
        );
    END IF;

    -- Prevent orphaned deck seat numbers when moving to a smaller bus (cabin seats are 101..110)
    SELECT COALESCE(MAX(bs.seat_number), 0)
    INTO v_max_deck_seat
    FROM public.booking_seats bs
    JOIN public.bookings b ON b.id = bs.booking_id
    WHERE bs.schedule_id = p_schedule_id
      AND bs.status = 'active'
      AND bs.seat_number <= 100
      AND b.deleted_at IS NULL
      AND b.status IN ('pending', 'approved');

    IF v_max_deck_seat > v_new_vehicle.capacity_seats THEN
        RETURN jsonb_build_object(
            'success', false,
            'error', format(
                'Cannot switch to "%s" (%s seats) because seat #%s is already booked on this schedule.',
                v_new_vehicle.name,
                v_new_vehicle.capacity_seats,
                v_max_deck_seat
            )
        );
    END IF;

    -- Fetch route and departure time label for error/notification messages
    SELECT
        COALESCE(o.name, 'Origin'),
        COALESCE(d.name, 'Destination')
    INTO v_origin_name, v_dest_name
    FROM public.routes r
    LEFT JOIN public.locations o ON o.id = r.origin_id
    LEFT JOIN public.locations d ON d.id = r.destination_id
    WHERE r.id = v_schedule.route_id;

    v_origin_name := COALESCE(v_origin_name, 'Origin');
    v_dest_name := COALESCE(v_dest_name, 'Destination');
    v_dep_label := to_char(v_schedule.departure_time AT TIME ZONE 'Asia/Kolkata', 'DD Mon, HH12:MI AM');

    -- Update the selected schedule atomically
    UPDATE public.schedules
    SET vehicle_id = p_new_vehicle_id,
        total_seats = v_new_vehicle.capacity_seats,
        available_seats = GREATEST(0, v_new_vehicle.capacity_seats - v_booked_seats),
        updated_at = now()
    WHERE id = p_schedule_id;

    -- Build notification payload with new bus name & registration number
    v_old_bus_label := COALESCE(NULLIF(btrim(v_old_vehicle.name), ''), 'Previous Bus');
    v_new_reg_label := COALESCE(NULLIF(btrim(v_new_vehicle.registration_number), ''), 'Not listed');
    v_clean_reason := NULLIF(left(btrim(COALESCE(p_reason, '')), 200), '');

    v_title := left(format('Bus Changed: %s → %s (%s)', v_origin_name, v_dest_name, v_dep_label), 100);

    FOR v_booking IN
        SELECT b.customer_id, b.booking_reference
        FROM public.bookings b
        WHERE b.schedule_id = p_schedule_id
          AND b.deleted_at IS NULL
          AND b.status IN ('pending', 'approved')
          AND b.customer_id IS NOT NULL
    LOOP
        v_message := left(
            format(
                'Bus updated for your ticket (Ref: %s). Your previous bus (%s) has been changed to %s (Bus No: %s).%s Your booking and seats remain unchanged.',
                COALESCE(v_booking.booking_reference, 'N/A'),
                v_old_bus_label,
                COALESCE(NULLIF(btrim(v_new_vehicle.name), ''), 'New Bus'),
                v_new_reg_label,
                CASE WHEN v_clean_reason IS NOT NULL THEN format(' Reason: %s.', v_clean_reason) ELSE '' END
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
            'warning',
            'customer',
            v_booking.customer_id,
            '/bookings',
            true,
            now() + interval '14 days'
        );

        v_notified_count := v_notified_count + 1;
    END LOOP;

    RETURN jsonb_build_object(
        'success', true,
        'schedule_id', p_schedule_id,
        'old_vehicle_id', v_old_vehicle.id,
        'old_vehicle_name', v_old_vehicle.name,
        'new_vehicle_id', v_new_vehicle.id,
        'new_vehicle_name', v_new_vehicle.name,
        'new_vehicle_registration', v_new_vehicle.registration_number,
        'total_seats', v_new_vehicle.capacity_seats,
        'available_seats', GREATEST(0, v_new_vehicle.capacity_seats - v_booked_seats),
        'notified_count', v_notified_count,
        'message', format(
            'Bus changed from %s to %s (%s). %s',
            v_old_bus_label,
            v_new_vehicle.name,
            v_new_reg_label,
            CASE
                WHEN v_notified_count = 0 THEN 'No booked passengers needed notification.'
                WHEN v_notified_count = 1 THEN '1 booked passenger has been notified.'
                ELSE format('%s booked passengers have been notified.', v_notified_count)
            END
        )
    );
EXCEPTION
    WHEN unique_violation THEN
        RETURN jsonb_build_object(
            'success', false,
            'error', format(
                '"%s" is already scheduled on this route at %s. Please choose another bus.',
                COALESCE(v_new_vehicle.name, 'That bus'),
                COALESCE(v_dep_label, 'this time')
            )
        );
END;
$$;

REVOKE ALL ON FUNCTION public.operator_change_schedule_bus(UUID, UUID, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.operator_change_schedule_bus(UUID, UUID, TEXT) TO authenticated;

COMMIT;
