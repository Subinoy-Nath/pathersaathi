-- Migration: 20261225000003_server_ban_and_delete_operator.sql
-- Description: Give the 'server' role full authority to:
--   1. Temporarily ban/suspend an operator (pausing/hiding all their buses, routes, templates,
--      upcoming schedules, and active broadcasts while preserving a snapshot) and resume them
--      cleanly restoring only what was active prior to the ban.
--   2. Permanently delete an operator and atomically remove everything related to them
--      (vehicles, schedules, recurring templates, routes, route stops, unused custom locations,
--      broadcasts, seat locks, trip locations, and bookings on their fleet), while revoking
--      driver portal access for their exclusive drivers.

BEGIN;

-- 1. Add ban tracking columns to public.users
ALTER TABLE public.users
    ADD COLUMN IF NOT EXISTS ban_reason TEXT,
    ADD COLUMN IF NOT EXISTS banned_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS ban_snapshot JSONB;

-- 2. Guard ban metadata against client-side tampering
CREATE OR REPLACE FUNCTION public.prevent_role_escalation()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    IF (current_setting('app.bypass_role_guard', true) = 'true') THEN
        RETURN NEW;
    END IF;

    IF (current_setting('role') IN ('authenticated', 'anon')) THEN
        IF (NEW.role IS DISTINCT FROM OLD.role) THEN
            RAISE EXCEPTION 'Not authorized to change role';
        END IF;
        IF (NEW.verification_status IS DISTINCT FROM OLD.verification_status) THEN
            RAISE EXCEPTION 'Not authorized to change verification_status';
        END IF;
        IF (NEW.operator_id IS DISTINCT FROM OLD.operator_id) THEN
            RAISE EXCEPTION 'Not authorized to change operator_id';
        END IF;
        IF (NEW.ban_reason IS DISTINCT FROM OLD.ban_reason)
           OR (NEW.banned_at IS DISTINCT FROM OLD.banned_at)
           OR (NEW.ban_snapshot IS DISTINCT FROM OLD.ban_snapshot) THEN
            RAISE EXCEPTION 'Not authorized to change ban fields';
        END IF;
    END IF;
    RETURN NEW;
END;
$$;

-- 3. Block banned/suspended operators from mutating vehicles, schedules, templates, or broadcasts
CREATE OR REPLACE FUNCTION public.operator_owns_vehicle(p_vehicle_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
    SELECT EXISTS (
        SELECT 1
        FROM public.vehicles v
        JOIN public.users u ON u.id = auth.uid()
        WHERE v.id = p_vehicle_id
          AND v.owner_id = auth.uid()
          AND u.role = 'operator'
          AND u.verification_status <> 'suspended'
          AND u.deleted_at IS NULL
    );
$$;

REVOKE ALL ON FUNCTION public.operator_owns_vehicle(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.operator_owns_vehicle(UUID) TO authenticated;

DROP POLICY IF EXISTS "Operators can insert their own vehicles" ON public.vehicles;
CREATE POLICY "Operators can insert their own vehicles"
    ON public.vehicles FOR INSERT
    TO authenticated
    WITH CHECK (
        auth.uid() = owner_id
        AND EXISTS (
            SELECT 1 FROM public.users u
            WHERE u.id = auth.uid()
              AND u.role = 'operator'
              AND u.verification_status <> 'suspended'
              AND u.deleted_at IS NULL
        )
    );

DROP POLICY IF EXISTS "Operators can update their own vehicles" ON public.vehicles;
CREATE POLICY "Operators can update their own vehicles"
    ON public.vehicles FOR UPDATE
    TO authenticated
    USING (
        auth.uid() = owner_id
        AND EXISTS (
            SELECT 1 FROM public.users u
            WHERE u.id = auth.uid()
              AND u.role = 'operator'
              AND u.verification_status <> 'suspended'
              AND u.deleted_at IS NULL
        )
    )
    WITH CHECK (
        auth.uid() = owner_id
        AND EXISTS (
            SELECT 1 FROM public.users u
            WHERE u.id = auth.uid()
              AND u.role = 'operator'
              AND u.verification_status <> 'suspended'
              AND u.deleted_at IS NULL
        )
    );

-- 3b. Allow 'server' role to view all recurring templates and schedules for accurate oversight counts
DROP POLICY IF EXISTS "Servers can view all recurring templates" ON public.recurring_schedule_templates;
CREATE POLICY "Servers can view all recurring templates"
    ON public.recurring_schedule_templates FOR SELECT
    TO authenticated
    USING (public.get_current_user_role() = 'server');

DROP POLICY IF EXISTS "Servers can view all schedules" ON public.schedules;
CREATE POLICY "Servers can view all schedules"
    ON public.schedules FOR SELECT
    TO authenticated
    USING (public.get_current_user_role() = 'server');

-- 4. Temporarily Ban / Suspend an Operator (pauses/hides everything with reversible snapshot)
CREATE OR REPLACE FUNCTION public.server_ban_operator(
    p_operator_id UUID,
    p_reason TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_caller_role TEXT;
    v_target RECORD;
    v_reason TEXT := COALESCE(NULLIF(btrim(p_reason), ''), 'Temporarily banned by server administrator');
    v_vehicle_ids UUID[] := '{}'::UUID[];
    v_route_ids UUID[] := '{}'::UUID[];
    v_template_ids UUID[] := '{}'::UUID[];
    v_schedule_ids UUID[] := '{}'::UUID[];
    v_broadcast_ids UUID[] := '{}'::UUID[];
    v_all_vehicle_ids UUID[] := '{}'::UUID[];
    v_snapshot JSONB;
BEGIN
    v_caller_role := public.get_current_user_role();
    IF v_caller_role IS DISTINCT FROM 'server' THEN
        RETURN jsonb_build_object('success', false, 'error', 'Unauthorized: Only server admins can ban operators.');
    END IF;

    IF p_operator_id IS NULL THEN
        RETURN jsonb_build_object('success', false, 'error', 'Operator ID is required.');
    END IF;

    SELECT id, name, role, verification_status, ban_snapshot, deleted_at
    INTO v_target
    FROM public.users
    WHERE id = p_operator_id
    FOR UPDATE;

    IF NOT FOUND OR v_target.deleted_at IS NOT NULL OR v_target.role IS DISTINCT FROM 'operator' THEN
        RETURN jsonb_build_object('success', false, 'error', 'Operator not found.');
    END IF;

    SELECT COALESCE(array_agg(id), '{}'::UUID[])
    INTO v_all_vehicle_ids
    FROM public.vehicles
    WHERE owner_id = p_operator_id
      AND deleted_at IS NULL;

    -- Capture snapshot of currently active items so resume restores only what the ban paused.
    -- If already banned with a snapshot, preserve the original snapshot.
    IF v_target.verification_status = 'suspended' AND v_target.ban_snapshot IS NOT NULL THEN
        v_snapshot := v_target.ban_snapshot;
    ELSE
        SELECT COALESCE(array_agg(id), '{}'::UUID[])
        INTO v_vehicle_ids
        FROM public.vehicles
        WHERE owner_id = p_operator_id
          AND deleted_at IS NULL
          AND is_active = true;

        SELECT COALESCE(array_agg(id), '{}'::UUID[])
        INTO v_route_ids
        FROM public.routes
        WHERE owner_id = p_operator_id
          AND deleted_at IS NULL
          AND is_active = true;

        SELECT COALESCE(array_agg(id), '{}'::UUID[])
        INTO v_template_ids
        FROM public.recurring_schedule_templates
        WHERE operator_id = p_operator_id
          AND deleted_at IS NULL
          AND is_paused = false;

        SELECT COALESCE(array_agg(id), '{}'::UUID[])
        INTO v_schedule_ids
        FROM public.schedules
        WHERE vehicle_id = ANY(v_all_vehicle_ids)
          AND deleted_at IS NULL
          AND status IN ('scheduled', 'boarding');

        SELECT COALESCE(array_agg(id), '{}'::UUID[])
        INTO v_broadcast_ids
        FROM public.broadcast_notifications
        WHERE operator_id = p_operator_id
          AND is_active = true;

        v_snapshot := jsonb_build_object(
            'vehicle_ids', to_jsonb(v_vehicle_ids),
            'route_ids', to_jsonb(v_route_ids),
            'template_ids', to_jsonb(v_template_ids),
            'schedule_ids', to_jsonb(v_schedule_ids),
            'broadcast_ids', to_jsonb(v_broadcast_ids)
        );
    END IF;

    -- Hide all active vehicles
    UPDATE public.vehicles
    SET is_active = false,
        updated_at = now()
    WHERE owner_id = p_operator_id
      AND deleted_at IS NULL
      AND is_active = true;

    -- Hide all active operator-owned routes
    UPDATE public.routes
    SET is_active = false,
        updated_at = now()
    WHERE owner_id = p_operator_id
      AND deleted_at IS NULL
      AND is_active = true;

    -- Pause all active recurring templates so rolling engine won't generate new runs
    UPDATE public.recurring_schedule_templates
    SET is_paused = true,
        pause_reason = v_reason,
        updated_at = now()
    WHERE operator_id = p_operator_id
      AND deleted_at IS NULL
      AND is_paused = false;

    -- Pause all upcoming scheduled/boarding departures for this operator's buses
    UPDATE public.schedules
    SET status = 'paused',
        pause_reason = v_reason,
        updated_at = now()
    WHERE vehicle_id = ANY(v_all_vehicle_ids)
      AND deleted_at IS NULL
      AND status IN ('scheduled', 'boarding');

    -- Deactivate active broadcasts from this operator
    UPDATE public.broadcast_notifications
    SET is_active = false,
        updated_at = now()
    WHERE operator_id = p_operator_id
      AND is_active = true;

    PERFORM set_config('app.bypass_role_guard', 'true', true);

    UPDATE public.users
    SET verification_status = 'suspended',
        ban_reason = v_reason,
        banned_at = COALESCE(banned_at, now()),
        ban_snapshot = v_snapshot,
        updated_at = now()
    WHERE id = p_operator_id;

    RETURN jsonb_build_object(
        'success', true,
        'operator_name', v_target.name,
        'paused_vehicles', COALESCE(jsonb_array_length(v_snapshot->'vehicle_ids'), 0),
        'paused_routes', COALESCE(jsonb_array_length(v_snapshot->'route_ids'), 0),
        'paused_templates', COALESCE(jsonb_array_length(v_snapshot->'template_ids'), 0),
        'paused_schedules', COALESCE(jsonb_array_length(v_snapshot->'schedule_ids'), 0)
    );
END;
$$;

-- 5. Resume a Temporarily Banned Operator (restores snapshot items + rolling horizon)
CREATE OR REPLACE FUNCTION public.server_resume_operator(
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
    v_broadcast_ids UUID[] := '{}'::UUID[];
    v_restored_vehicles INTEGER := 0;
    v_restored_routes INTEGER := 0;
    v_restored_templates INTEGER := 0;
    v_restored_schedules INTEGER := 0;
BEGIN
    v_caller_role := public.get_current_user_role();
    IF v_caller_role IS DISTINCT FROM 'server' THEN
        RETURN jsonb_build_object('success', false, 'error', 'Unauthorized: Only server admins can resume operators.');
    END IF;

    IF p_operator_id IS NULL THEN
        RETURN jsonb_build_object('success', false, 'error', 'Operator ID is required.');
    END IF;

    SELECT id, name, role, verification_status, ban_snapshot, deleted_at
    INTO v_target
    FROM public.users
    WHERE id = p_operator_id
    FOR UPDATE;

    IF NOT FOUND OR v_target.deleted_at IS NOT NULL OR v_target.role IS DISTINCT FROM 'operator' THEN
        RETURN jsonb_build_object('success', false, 'error', 'Operator not found.');
    END IF;

    IF v_target.ban_snapshot IS NOT NULL THEN
        SELECT COALESCE(array_agg(value::UUID), '{}'::UUID[])
        INTO v_vehicle_ids
        FROM jsonb_array_elements_text(COALESCE(v_target.ban_snapshot->'vehicle_ids', '[]'::jsonb));

        SELECT COALESCE(array_agg(value::UUID), '{}'::UUID[])
        INTO v_route_ids
        FROM jsonb_array_elements_text(COALESCE(v_target.ban_snapshot->'route_ids', '[]'::jsonb));

        SELECT COALESCE(array_agg(value::UUID), '{}'::UUID[])
        INTO v_template_ids
        FROM jsonb_array_elements_text(COALESCE(v_target.ban_snapshot->'template_ids', '[]'::jsonb));

        SELECT COALESCE(array_agg(value::UUID), '{}'::UUID[])
        INTO v_schedule_ids
        FROM jsonb_array_elements_text(COALESCE(v_target.ban_snapshot->'schedule_ids', '[]'::jsonb));

        SELECT COALESCE(array_agg(value::UUID), '{}'::UUID[])
        INTO v_broadcast_ids
        FROM jsonb_array_elements_text(COALESCE(v_target.ban_snapshot->'broadcast_ids', '[]'::jsonb));

        UPDATE public.vehicles
        SET is_active = true,
            updated_at = now()
        WHERE id = ANY(v_vehicle_ids)
          AND owner_id = p_operator_id
          AND deleted_at IS NULL;
        GET DIAGNOSTICS v_restored_vehicles = ROW_COUNT;

        UPDATE public.routes
        SET is_active = true,
            updated_at = now()
        WHERE id = ANY(v_route_ids)
          AND owner_id = p_operator_id
          AND deleted_at IS NULL;
        GET DIAGNOSTICS v_restored_routes = ROW_COUNT;

        UPDATE public.recurring_schedule_templates
        SET is_paused = false,
            pause_reason = NULL,
            updated_at = now()
        WHERE id = ANY(v_template_ids)
          AND operator_id = p_operator_id
          AND deleted_at IS NULL;
        GET DIAGNOSTICS v_restored_templates = ROW_COUNT;

        UPDATE public.schedules
        SET status = 'scheduled',
            pause_reason = NULL,
            updated_at = now()
        WHERE id = ANY(v_schedule_ids)
          AND deleted_at IS NULL
          AND status = 'paused'
          AND departure_time >= now() - interval '30 minutes';
        GET DIAGNOSTICS v_restored_schedules = ROW_COUNT;

        UPDATE public.broadcast_notifications
        SET is_active = true,
            updated_at = now()
        WHERE id = ANY(v_broadcast_ids)
          AND operator_id = p_operator_id
          AND (expires_at IS NULL OR expires_at > now());
    END IF;

    PERFORM set_config('app.bypass_role_guard', 'true', true);

    UPDATE public.users
    SET verification_status = 'verified',
        ban_reason = NULL,
        banned_at = NULL,
        ban_snapshot = NULL,
        updated_at = now()
    WHERE id = p_operator_id;

    -- Backfill any upcoming rolling schedules missed during the ban
    IF v_restored_templates > 0 THEN
        PERFORM public.generate_rolling_schedules(14);
    END IF;

    RETURN jsonb_build_object(
        'success', true,
        'operator_name', v_target.name,
        'restored_vehicles', v_restored_vehicles,
        'restored_routes', v_restored_routes,
        'restored_templates', v_restored_templates,
        'restored_schedules', v_restored_schedules
    );
END;
$$;

-- 6. Keep server_update_operator_status aligned with ban/resume semantics
CREATE OR REPLACE FUNCTION public.server_update_operator_status(
    p_user_id UUID,
    p_verification_status TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_caller_role TEXT;
    v_current_status TEXT;
BEGIN
    v_caller_role := public.get_current_user_role();
    IF v_caller_role IS DISTINCT FROM 'server' THEN
        RETURN jsonb_build_object('success', false, 'error', 'Unauthorized: Only server admins can update operator status.');
    END IF;

    IF p_verification_status NOT IN ('unverified', 'verified', 'suspended') THEN
        RETURN jsonb_build_object('success', false, 'error', 'Invalid verification status.');
    END IF;

    IF p_verification_status = 'suspended' THEN
        RETURN public.server_ban_operator(p_user_id, NULL);
    END IF;

    SELECT verification_status INTO v_current_status
    FROM public.users
    WHERE id = p_user_id
      AND role = 'operator'
      AND deleted_at IS NULL;

    IF NOT FOUND THEN
        RETURN jsonb_build_object('success', false, 'error', 'Operator not found.');
    END IF;

    IF p_verification_status = 'verified' AND v_current_status = 'suspended' THEN
        RETURN public.server_resume_operator(p_user_id);
    END IF;

    PERFORM set_config('app.bypass_role_guard', 'true', true);

    UPDATE public.users
    SET verification_status = p_verification_status,
        updated_at = now()
    WHERE id = p_user_id
      AND role = 'operator'
      AND deleted_at IS NULL;

    RETURN jsonb_build_object('success', true);
END;
$$;

-- 7. Permanently Delete an Operator and EVERYTHING related to them atomically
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

-- 8. Also block suspended operators in schedule clearing / single deletion RPCs
CREATE OR REPLACE FUNCTION public.clear_operator_schedules(p_vehicle_ids UUID[])
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_count INTEGER;
BEGIN
    IF auth.uid() IS NULL OR NOT EXISTS (
        SELECT 1 FROM public.users
        WHERE id = auth.uid()
          AND role = 'operator'
          AND verification_status <> 'suspended'
          AND deleted_at IS NULL
    ) THEN
        RAISE EXCEPTION 'Unauthorized: Only active operators can clear schedules.';
    END IF;

    IF p_vehicle_ids IS NULL OR array_length(p_vehicle_ids, 1) IS NULL THEN
        RETURN 0;
    END IF;

    IF EXISTS (
        SELECT 1 FROM unnest(p_vehicle_ids) AS vid
        WHERE NOT EXISTS (
            SELECT 1 FROM public.vehicles v
            WHERE v.id = vid AND v.owner_id = auth.uid()
        )
    ) THEN
        RAISE EXCEPTION 'Unauthorized: One or more vehicles do not belong to current operator.';
    END IF;

    UPDATE public.schedules
    SET deleted_at = now(),
        status = 'cancelled',
        cancelled_at = now(),
        cancelled_by = auth.uid(),
        pause_reason = 'Cleared by operator',
        updated_at = now()
    WHERE vehicle_id = ANY(p_vehicle_ids)
      AND deleted_at IS NULL;

    GET DIAGNOSTICS v_count = ROW_COUNT;

    UPDATE public.broadcast_notifications
    SET is_active = false,
        updated_at = now()
    WHERE operator_id = auth.uid()
      AND vehicle_id = ANY(p_vehicle_ids)
      AND is_active = true;

    RETURN v_count;
END;
$$;

CREATE OR REPLACE FUNCTION public.delete_single_schedule_run(p_schedule_id UUID)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_vehicle_id UUID;
BEGIN
    IF auth.uid() IS NULL OR NOT EXISTS (
        SELECT 1 FROM public.users
        WHERE id = auth.uid()
          AND role = 'operator'
          AND verification_status <> 'suspended'
          AND deleted_at IS NULL
    ) THEN
        RAISE EXCEPTION 'Unauthorized: Only active operators can delete schedules.';
    END IF;

    SELECT vehicle_id INTO v_vehicle_id
    FROM public.schedules
    WHERE id = p_schedule_id;

    IF v_vehicle_id IS NULL THEN
        RAISE EXCEPTION 'Schedule not found.';
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM public.vehicles
        WHERE id = v_vehicle_id AND owner_id = auth.uid()
    ) THEN
        RAISE EXCEPTION 'Unauthorized: You do not own this schedule.';
    END IF;

    UPDATE public.schedules
    SET deleted_at = now(),
        status = 'cancelled',
        cancelled_at = now(),
        cancelled_by = auth.uid(),
        pause_reason = 'Cancelled by operator',
        updated_at = now()
    WHERE id = p_schedule_id;

    UPDATE public.broadcast_notifications
    SET is_active = false,
        updated_at = now()
    WHERE schedule_id = p_schedule_id;

    RETURN true;
END;
$$;

-- 9. Grants
REVOKE ALL ON FUNCTION public.server_ban_operator(UUID, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.server_ban_operator(UUID, TEXT) TO authenticated;

REVOKE ALL ON FUNCTION public.server_resume_operator(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.server_resume_operator(UUID) TO authenticated;

REVOKE ALL ON FUNCTION public.server_delete_operator(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.server_delete_operator(UUID) TO authenticated;

REVOKE ALL ON FUNCTION public.server_update_operator_status(UUID, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.server_update_operator_status(UUID, TEXT) TO authenticated;

REVOKE ALL ON FUNCTION public.clear_operator_schedules(UUID[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.clear_operator_schedules(UUID[]) TO authenticated;

REVOKE ALL ON FUNCTION public.delete_single_schedule_run(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.delete_single_schedule_run(UUID) TO authenticated;

COMMIT;
