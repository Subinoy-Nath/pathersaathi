-- Migration: 20261225000004_fix_delete_operator_booking_seats.sql
-- Description: Fix table name in server_delete_operator (public.booking_seats instead of
--              non-existent public.schedule_seat_bookings).

BEGIN;

CREATE OR REPLACE FUNCTION public.server_delete_operator(
    p_operator_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_caller_role TEXT;
    v_target RECORD;
    v_vehicle_ids UUID[] := '{}'::UUID[];
    v_route_ids UUID[] := '{}'::UUID[];
    v_template_ids UUID[] := '{}'::UUID[];
    v_schedule_ids UUID[] := '{}'::UUID[];
    v_driver_ids UUID[] := '{}'::UUID[];
    v_booking_ids UUID[] := '{}'::UUID[];
    v_deleted_vehicles INTEGER := 0;
    v_deleted_routes INTEGER := 0;
    v_deleted_templates INTEGER := 0;
    v_deleted_schedules INTEGER := 0;
    v_deleted_bookings INTEGER := 0;
    v_removed_drivers INTEGER := 0;
    v_deleted_locations INTEGER := 0;
BEGIN
    v_caller_role := public.get_current_user_role();
    IF v_caller_role IS DISTINCT FROM 'server' THEN
        RETURN jsonb_build_object('success', false, 'error', 'Unauthorized: Only server admins can delete operators.');
    END IF;

    IF p_operator_id IS NULL THEN
        RETURN jsonb_build_object('success', false, 'error', 'Operator ID is required.');
    END IF;

    IF p_operator_id = auth.uid() THEN
        RETURN jsonb_build_object('success', false, 'error', 'You cannot delete your own account.');
    END IF;

    SELECT id, name, email, role
    INTO v_target
    FROM public.users
    WHERE id = p_operator_id
    FOR UPDATE;

    IF NOT FOUND OR v_target.role IS DISTINCT FROM 'operator' THEN
        RETURN jsonb_build_object('success', false, 'error', 'Operator not found.');
    END IF;

    -- Collect all related entity IDs (including soft-deleted rows so FK constraints never block deletion)
    SELECT COALESCE(array_agg(id), '{}'::UUID[])
    INTO v_vehicle_ids
    FROM public.vehicles
    WHERE owner_id = p_operator_id;

    SELECT COALESCE(array_agg(id), '{}'::UUID[])
    INTO v_route_ids
    FROM public.routes
    WHERE owner_id = p_operator_id;

    SELECT COALESCE(array_agg(id), '{}'::UUID[])
    INTO v_template_ids
    FROM public.recurring_schedule_templates
    WHERE operator_id = p_operator_id
       OR vehicle_id = ANY(v_vehicle_ids)
       OR route_id = ANY(v_route_ids);

    SELECT COALESCE(array_agg(id), '{}'::UUID[])
    INTO v_schedule_ids
    FROM public.schedules
    WHERE vehicle_id = ANY(v_vehicle_ids)
       OR route_id = ANY(v_route_ids)
       OR template_id = ANY(v_template_ids);

    SELECT COALESCE(array_agg(id), '{}'::UUID[])
    INTO v_driver_ids
    FROM public.users
    WHERE role = 'driver'
      AND operator_id = p_operator_id;

    SELECT COALESCE(array_agg(DISTINCT id), '{}'::UUID[])
    INTO v_booking_ids
    FROM (
        SELECT b.id
        FROM public.bookings b
        WHERE b.schedule_id = ANY(v_schedule_ids)
           OR b.customer_id = p_operator_id
        UNION
        SELECT bv.booking_id AS id
        FROM public.booking_vehicles bv
        WHERE bv.vehicle_id = ANY(v_vehicle_ids)
    ) all_bookings;

    -- 1. Remove broadcast alerts
    DELETE FROM public.broadcast_notifications
    WHERE operator_id = p_operator_id
       OR vehicle_id = ANY(v_vehicle_ids)
       OR route_id = ANY(v_route_ids)
       OR schedule_id = ANY(v_schedule_ids);

    -- 2. Remove live GPS telemetry
    DELETE FROM public.trip_locations
    WHERE schedule_id = ANY(v_schedule_ids)
       OR vehicle_id = ANY(v_vehicle_ids)
       OR driver_id = ANY(v_driver_ids);

    -- 3. Remove seat locks
    DELETE FROM public.booking_seats
    WHERE schedule_id = ANY(v_schedule_ids)
       OR booking_id = ANY(v_booking_ids);

    -- 4. Remove booking events referencing deleted bookings or actor_id = operator
    DELETE FROM public.booking_events
    WHERE booking_id = ANY(v_booking_ids)
       OR actor_id = p_operator_id;

    -- 5. Remove whole-vehicle booking links and bookings on this operator's fleet
    DELETE FROM public.booking_vehicles
    WHERE vehicle_id = ANY(v_vehicle_ids)
       OR booking_id = ANY(v_booking_ids);

    DELETE FROM public.bookings
    WHERE id = ANY(v_booking_ids);
    GET DIAGNOSTICS v_deleted_bookings = ROW_COUNT;

    -- 6. Remove schedules
    DELETE FROM public.schedules
    WHERE id = ANY(v_schedule_ids);
    GET DIAGNOSTICS v_deleted_schedules = ROW_COUNT;

    -- 7. Remove recurring schedule templates
    DELETE FROM public.recurring_schedule_templates
    WHERE id = ANY(v_template_ids);
    GET DIAGNOSTICS v_deleted_templates = ROW_COUNT;

    -- 8. Remove vehicles
    DELETE FROM public.vehicles
    WHERE id = ANY(v_vehicle_ids);
    GET DIAGNOSTICS v_deleted_vehicles = ROW_COUNT;

    -- 9. Remove route stops & operator-owned routes
    DELETE FROM public.route_stops
    WHERE route_id = ANY(v_route_ids);

    DELETE FROM public.routes
    WHERE id = ANY(v_route_ids);
    GET DIAGNOSTICS v_deleted_routes = ROW_COUNT;

    -- 10. Remove custom locations created by this operator if unused by any remaining route/stop
    DELETE FROM public.locations l
    WHERE l.created_by = p_operator_id
      AND NOT EXISTS (
          SELECT 1 FROM public.routes r
          WHERE r.origin_id = l.id OR r.destination_id = l.id
      )
      AND NOT EXISTS (
          SELECT 1 FROM public.route_stops rs
          WHERE rs.location_id = l.id
      );
    GET DIAGNOSTICS v_deleted_locations = ROW_COUNT;

    -- 11. Revoke driver portal access for drivers belonging exclusively to this operator
    PERFORM set_config('app.bypass_role_guard', 'true', true);

    IF array_length(v_driver_ids, 1) IS NOT NULL THEN
        UPDATE public.users
        SET role = 'customer',
            operator_id = NULL,
            verification_status = 'unverified',
            updated_at = now()
        WHERE id = ANY(v_driver_ids);
        GET DIAGNOSTICS v_removed_drivers = ROW_COUNT;
    END IF;

    -- 12. Delete operator profile row (frees unique email/phone immediately)
    DELETE FROM public.users
    WHERE id = p_operator_id;

    RETURN jsonb_build_object(
        'success', true,
        'operator_name', v_target.name,
        'operator_email', v_target.email,
        'deleted_vehicles', v_deleted_vehicles,
        'deleted_schedules', v_deleted_schedules,
        'deleted_templates', v_deleted_templates,
        'deleted_routes', v_deleted_routes,
        'deleted_bookings', v_deleted_bookings,
        'deleted_locations', v_deleted_locations,
        'removed_drivers', v_removed_drivers
    );
END;
$$;

REVOKE ALL ON FUNCTION public.server_delete_operator(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.server_delete_operator(UUID) TO authenticated;

COMMIT;
