-- Migration: 20261223000004_driver_open_unassigned_runs.sql
-- Description: Allow an operator's exclusive drivers to see, start, end, and transmit GPS for
--              scheduled runs belonging to their own operator when no driver is assigned yet
--              (schedules.driver_id IS NULL AND vehicles.assigned_driver_id IS NULL).
--              When a driver starts an unassigned run, driver_start_trip atomically claims it
--              by setting schedules.driver_id = auth.uid().

BEGIN;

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
        JOIN public.users u ON u.id = p_user_id
        WHERE s.id = p_schedule_id
          AND s.deleted_at IS NULL
          AND v.deleted_at IS NULL
          AND u.deleted_at IS NULL
          AND u.role = 'driver'
          AND (v.owner_id IS NULL OR u.operator_id = v.owner_id)
          AND (
              s.driver_id = p_user_id
              OR v.assigned_driver_id = p_user_id
              OR (
                  s.driver_id IS NULL
                  AND v.assigned_driver_id IS NULL
                  AND v.owner_id IS NOT NULL
                  AND u.operator_id = v.owner_id
              )
          )
    );
$$;

CREATE OR REPLACE FUNCTION public.driver_start_trip(p_schedule_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_user_id UUID := auth.uid();
    v_schedule RECORD;
    v_vehicle_owner UUID;
    v_is_allotted_driver BOOLEAN;
BEGIN
    IF v_user_id IS NULL THEN
        RETURN jsonb_build_object('success', false, 'error', 'Not authenticated');
    END IF;

    -- Lock the schedule row so two drivers cannot claim an unassigned run simultaneously.
    SELECT * INTO v_schedule
    FROM public.schedules
    WHERE id = p_schedule_id AND deleted_at IS NULL
    FOR UPDATE;

    IF NOT FOUND THEN
        RETURN jsonb_build_object('success', false, 'error', 'Schedule not found');
    END IF;

    SELECT owner_id
    INTO v_vehicle_owner
    FROM public.vehicles
    WHERE id = v_schedule.vehicle_id AND deleted_at IS NULL;

    v_is_allotted_driver := public.driver_is_allotted_to_schedule(p_schedule_id, v_user_id);

    IF NOT v_is_allotted_driver
       AND v_vehicle_owner IS DISTINCT FROM v_user_id
       AND public.get_current_user_role() IS DISTINCT FROM 'server' THEN
        RETURN jsonb_build_object('success', false, 'error', 'You are not allotted to this bus or schedule.');
    END IF;

    UPDATE public.schedules
    SET status = 'in_transit',
        driver_id = COALESCE(
            driver_id,
            CASE WHEN v_is_allotted_driver THEN v_user_id ELSE driver_id END
        ),
        updated_at = now()
    WHERE id = p_schedule_id;

    RETURN jsonb_build_object('success', true, 'status', 'in_transit');
END;
$$;

REVOKE ALL ON FUNCTION public.driver_is_allotted_to_schedule(UUID, UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.driver_is_allotted_to_schedule(UUID, UUID) TO authenticated;

REVOKE ALL ON FUNCTION public.driver_start_trip(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.driver_start_trip(UUID) TO authenticated;

COMMIT;
