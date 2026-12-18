-- Migration: 20261218000002_driver_bus_allotment_and_tracking.sql
-- Description: Add bus-level driver allotment (vehicles.assigned_driver_id), driver telemetry/status RPCs, and allotted-bus RLS checks.

BEGIN;

-- 1. Allot a driver directly to a bus (vehicle)
ALTER TABLE public.vehicles
    ADD COLUMN IF NOT EXISTS assigned_driver_id UUID REFERENCES public.users(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_vehicles_assigned_driver_id
    ON public.vehicles(assigned_driver_id)
    WHERE deleted_at IS NULL;

-- 2. Helper: checks whether a user is allotted to a schedule directly OR via its bus
CREATE OR REPLACE FUNCTION public.driver_is_allotted_to_schedule(
    p_schedule_id UUID,
    p_user_id UUID DEFAULT auth.uid()
)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
    SELECT EXISTS (
        SELECT 1
        FROM public.schedules s
        JOIN public.vehicles v ON v.id = s.vehicle_id
        WHERE s.id = p_schedule_id
          AND s.deleted_at IS NULL
          AND v.deleted_at IS NULL
          AND (s.driver_id = p_user_id OR v.assigned_driver_id = p_user_id)
    );
$$;

-- 3. Update driver_start_trip to honor bus-level allotment as well as schedule.driver_id
CREATE OR REPLACE FUNCTION public.driver_start_trip(p_schedule_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_user_id UUID := auth.uid();
    v_schedule RECORD;
    v_vehicle_driver UUID;
    v_vehicle_owner UUID;
BEGIN
    SELECT * INTO v_schedule
    FROM public.schedules
    WHERE id = p_schedule_id AND deleted_at IS NULL;

    IF NOT FOUND THEN
        RETURN jsonb_build_object('success', false, 'error', 'Schedule not found');
    END IF;

    SELECT assigned_driver_id, owner_id
    INTO v_vehicle_driver, v_vehicle_owner
    FROM public.vehicles
    WHERE id = v_schedule.vehicle_id AND deleted_at IS NULL;

    IF v_schedule.driver_id IS DISTINCT FROM v_user_id
       AND v_vehicle_driver IS DISTINCT FROM v_user_id
       AND v_vehicle_owner IS DISTINCT FROM v_user_id
       AND public.get_current_user_role() IS DISTINCT FROM 'server' THEN
        RETURN jsonb_build_object('success', false, 'error', 'You are not allotted to this bus or schedule.');
    END IF;

    UPDATE public.schedules
    SET status = 'in_transit',
        driver_id = COALESCE(driver_id, CASE WHEN v_vehicle_driver = v_user_id THEN v_user_id ELSE driver_id END),
        updated_at = now()
    WHERE id = p_schedule_id;

    RETURN jsonb_build_object('success', true, 'status', 'in_transit');
END;
$$;

-- 4. Update driver_end_trip to honor bus-level allotment as well as schedule.driver_id
CREATE OR REPLACE FUNCTION public.driver_end_trip(p_schedule_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_user_id UUID := auth.uid();
    v_schedule RECORD;
    v_vehicle_driver UUID;
    v_vehicle_owner UUID;
BEGIN
    SELECT * INTO v_schedule
    FROM public.schedules
    WHERE id = p_schedule_id AND deleted_at IS NULL;

    IF NOT FOUND THEN
        RETURN jsonb_build_object('success', false, 'error', 'Schedule not found');
    END IF;

    SELECT assigned_driver_id, owner_id
    INTO v_vehicle_driver, v_vehicle_owner
    FROM public.vehicles
    WHERE id = v_schedule.vehicle_id AND deleted_at IS NULL;

    IF v_schedule.driver_id IS DISTINCT FROM v_user_id
       AND v_vehicle_driver IS DISTINCT FROM v_user_id
       AND v_vehicle_owner IS DISTINCT FROM v_user_id
       AND public.get_current_user_role() IS DISTINCT FROM 'server' THEN
        RETURN jsonb_build_object('success', false, 'error', 'You are not allotted to this bus or schedule.');
    END IF;

    UPDATE public.schedules
    SET status = 'completed',
        updated_at = now()
    WHERE id = p_schedule_id;

    RETURN jsonb_build_object('success', true, 'status', 'completed');
END;
$$;

-- 5. Safe RPC for allotted driver to post quick status notes (Break / Traffic Delay)
CREATE OR REPLACE FUNCTION public.driver_post_status_note(
    p_schedule_id UUID,
    p_note TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_user_id UUID := auth.uid();
    v_clean_note TEXT := NULLIF(TRIM(p_note), '');
BEGIN
    IF v_user_id IS NULL THEN
        RETURN jsonb_build_object('success', false, 'error', 'Not authenticated');
    END IF;

    IF NOT public.driver_is_allotted_to_schedule(p_schedule_id, v_user_id)
       AND NOT EXISTS (
           SELECT 1 FROM public.schedules s
           JOIN public.vehicles v ON v.id = s.vehicle_id
           WHERE s.id = p_schedule_id AND v.owner_id = v_user_id
       )
       AND public.get_current_user_role() IS DISTINCT FROM 'server' THEN
        RETURN jsonb_build_object('success', false, 'error', 'Not authorized for this bus schedule.');
    END IF;

    UPDATE public.schedules
    SET pause_reason = v_clean_note,
        updated_at = now()
    WHERE id = p_schedule_id AND deleted_at IS NULL;

    RETURN jsonb_build_object('success', true);
END;
$$;

-- 6. Operator/Server RPC to promote an existing user to 'driver'
CREATE OR REPLACE FUNCTION public.operator_promote_user_to_driver(
    p_identifier TEXT,
    p_name TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_caller_role TEXT := public.get_current_user_role();
    v_clean_identifier TEXT := NULLIF(TRIM(p_identifier), '');
    v_clean_name TEXT := NULLIF(TRIM(p_name), '');
    v_target RECORD;
BEGIN
    IF v_caller_role NOT IN ('operator', 'server') THEN
        RETURN jsonb_build_object('success', false, 'error', 'Only operators or server admins can add drivers.');
    END IF;

    IF v_clean_identifier IS NULL THEN
        RETURN jsonb_build_object('success', false, 'error', 'Email or phone number is required.');
    END IF;

    SELECT * INTO v_target
    FROM public.users
    WHERE deleted_at IS NULL
      AND (
          (email IS NOT NULL AND LOWER(email) = LOWER(v_clean_identifier))
          OR (phone_number IS NOT NULL AND phone_number = v_clean_identifier)
      )
    LIMIT 1;

    IF NOT FOUND THEN
        RETURN jsonb_build_object('success', false, 'error', 'No user found with that email or phone number.');
    END IF;

    IF v_target.role IN ('operator', 'server', 'admin') THEN
        RETURN jsonb_build_object('success', false, 'error', 'Cannot reassign an operator or admin account to driver.');
    END IF;

    PERFORM set_config('app.bypass_role_guard', 'true', true);

    UPDATE public.users
    SET role = 'driver',
        verification_status = 'verified',
        name = COALESCE(v_clean_name, name),
        updated_at = now()
    WHERE id = v_target.id;

    RETURN jsonb_build_object('success', true, 'user_id', v_target.id);
END;
$$;

REVOKE ALL ON FUNCTION public.driver_is_allotted_to_schedule(UUID, UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.driver_is_allotted_to_schedule(UUID, UUID) TO authenticated;

REVOKE ALL ON FUNCTION public.driver_post_status_note(UUID, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.driver_post_status_note(UUID, TEXT) TO authenticated;

REVOKE ALL ON FUNCTION public.operator_promote_user_to_driver(TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.operator_promote_user_to_driver(TEXT, TEXT) TO authenticated;

-- 7. Update trip_locations INSERT policy so allotted drivers can transmit GPS for their allotted bus
DROP POLICY IF EXISTS "Drivers can insert telemetry" ON public.trip_locations;
CREATE POLICY "Drivers can insert telemetry"
    ON public.trip_locations FOR INSERT
    TO authenticated
    WITH CHECK (
        driver_id = auth.uid()
        AND public.get_current_user_role() IN ('driver', 'operator', 'server')
        AND (
            public.driver_is_allotted_to_schedule(schedule_id, auth.uid())
            OR public.operator_owns_vehicle(vehicle_id)
            OR public.get_current_user_role() = 'server'
        )
    );

COMMIT;
