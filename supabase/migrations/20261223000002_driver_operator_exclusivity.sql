-- Migration: 20261223000002_driver_operator_exclusivity.sql
-- Description: Make drivers exclusive to a single operator via public.users.operator_id,
--              enforce exclusivity in triggers/RPCs, prevent client tampering with operator_id,
--              and allow an operator to remove only their own drivers.

BEGIN;

-- 1. Link each driver exclusively to a single operator.
ALTER TABLE public.users
    ADD COLUMN IF NOT EXISTS operator_id UUID REFERENCES public.users(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_users_driver_operator_id
    ON public.users(operator_id)
    WHERE role = 'driver' AND deleted_at IS NULL;

-- 2. Backfill operator_id for existing drivers unambiguously linked to exactly one operator.
WITH driver_operators AS (
    SELECT
        driver_id,
        MIN(operator_id::text)::uuid AS inferred_operator_id,
        COUNT(DISTINCT operator_id) AS op_count
    FROM (
        SELECT assigned_driver_id AS driver_id, owner_id AS operator_id
        FROM public.vehicles
        WHERE assigned_driver_id IS NOT NULL
          AND owner_id IS NOT NULL
          AND deleted_at IS NULL
        UNION
        SELECT default_driver_id AS driver_id, operator_id
        FROM public.recurring_schedule_templates
        WHERE default_driver_id IS NOT NULL
          AND operator_id IS NOT NULL
          AND deleted_at IS NULL
        UNION
        SELECT s.driver_id, v.owner_id AS operator_id
        FROM public.schedules s
        JOIN public.vehicles v ON v.id = s.vehicle_id
        WHERE s.driver_id IS NOT NULL
          AND v.owner_id IS NOT NULL
          AND s.deleted_at IS NULL
          AND v.deleted_at IS NULL
    ) links
    GROUP BY driver_id
)
UPDATE public.users u
SET operator_id = d.inferred_operator_id,
    updated_at = now()
FROM driver_operators d
WHERE u.id = d.driver_id
  AND u.role = 'driver'
  AND u.operator_id IS NULL
  AND d.op_count = 1;

-- 3. Guard operator_id against direct client modification in prevent_role_escalation().
CREATE OR REPLACE FUNCTION public.prevent_role_escalation()
RETURNS TRIGGER AS $$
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
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

-- 4. Enforce driver-operator exclusivity at the database layer on vehicles, templates, and schedules.
CREATE OR REPLACE FUNCTION public.enforce_driver_operator_exclusivity()
RETURNS TRIGGER AS $$
DECLARE
    v_driver_id UUID;
    v_operator_id UUID;
    v_driver RECORD;
BEGIN
    IF TG_TABLE_NAME = 'vehicles' THEN
        IF TG_OP = 'UPDATE' AND NEW.assigned_driver_id IS NOT DISTINCT FROM OLD.assigned_driver_id THEN
            RETURN NEW;
        END IF;
        v_driver_id := NEW.assigned_driver_id;
        v_operator_id := NEW.owner_id;
    ELSIF TG_TABLE_NAME = 'recurring_schedule_templates' THEN
        IF TG_OP = 'UPDATE' AND NEW.default_driver_id IS NOT DISTINCT FROM OLD.default_driver_id THEN
            RETURN NEW;
        END IF;
        v_driver_id := NEW.default_driver_id;
        v_operator_id := NEW.operator_id;
    ELSIF TG_TABLE_NAME = 'schedules' THEN
        IF TG_OP = 'UPDATE' AND NEW.driver_id IS NOT DISTINCT FROM OLD.driver_id THEN
            RETURN NEW;
        END IF;
        v_driver_id := NEW.driver_id;
        SELECT owner_id INTO v_operator_id
        FROM public.vehicles
        WHERE id = NEW.vehicle_id;
    END IF;

    IF v_driver_id IS NULL THEN
        RETURN NEW;
    END IF;

    SELECT id, role, operator_id, verification_status, deleted_at
    INTO v_driver
    FROM public.users
    WHERE id = v_driver_id;

    IF NOT FOUND OR v_driver.deleted_at IS NOT NULL OR v_driver.role IS DISTINCT FROM 'driver' THEN
        RAISE EXCEPTION 'Selected user is not an active driver.';
    END IF;

    IF v_driver.verification_status = 'suspended' THEN
        RAISE EXCEPTION 'Cannot assign a suspended driver.';
    END IF;

    IF v_operator_id IS NOT NULL AND v_driver.operator_id IS DISTINCT FROM v_operator_id THEN
        RAISE EXCEPTION 'This driver belongs to another operator and cannot be assigned.';
    END IF;

    RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

DROP TRIGGER IF EXISTS trg_vehicles_driver_exclusivity ON public.vehicles;
CREATE TRIGGER trg_vehicles_driver_exclusivity
    BEFORE INSERT OR UPDATE OF assigned_driver_id ON public.vehicles
    FOR EACH ROW
    EXECUTE FUNCTION public.enforce_driver_operator_exclusivity();

DROP TRIGGER IF EXISTS trg_templates_driver_exclusivity ON public.recurring_schedule_templates;
CREATE TRIGGER trg_templates_driver_exclusivity
    BEFORE INSERT OR UPDATE OF default_driver_id ON public.recurring_schedule_templates
    FOR EACH ROW
    EXECUTE FUNCTION public.enforce_driver_operator_exclusivity();

DROP TRIGGER IF EXISTS trg_schedules_driver_exclusivity ON public.schedules;
CREATE TRIGGER trg_schedules_driver_exclusivity
    BEFORE INSERT OR UPDATE OF driver_id ON public.schedules
    FOR EACH ROW
    EXECUTE FUNCTION public.enforce_driver_operator_exclusivity();

-- 5. Update driver_is_allotted_to_schedule to require the driver belongs to the bus owner.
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
          AND (s.driver_id = p_user_id OR v.assigned_driver_id = p_user_id)
    );
$$;

-- 6. Update driver_start_trip & driver_end_trip to verify exclusive driver ownership.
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
    v_is_allotted_driver BOOLEAN;
BEGIN
    IF v_user_id IS NULL THEN
        RETURN jsonb_build_object('success', false, 'error', 'Not authenticated');
    END IF;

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

    v_is_allotted_driver := public.driver_is_allotted_to_schedule(p_schedule_id, v_user_id);

    IF NOT v_is_allotted_driver
       AND v_vehicle_owner IS DISTINCT FROM v_user_id
       AND public.get_current_user_role() IS DISTINCT FROM 'server' THEN
        RETURN jsonb_build_object('success', false, 'error', 'You are not allotted to this bus or schedule.');
    END IF;

    UPDATE public.schedules
    SET status = 'in_transit',
        driver_id = COALESCE(driver_id, CASE WHEN v_vehicle_driver = v_user_id AND v_is_allotted_driver THEN v_user_id ELSE driver_id END),
        updated_at = now()
    WHERE id = p_schedule_id;

    RETURN jsonb_build_object('success', true, 'status', 'in_transit');
END;
$$;

CREATE OR REPLACE FUNCTION public.driver_end_trip(p_schedule_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_user_id UUID := auth.uid();
    v_schedule RECORD;
    v_vehicle_owner UUID;
BEGIN
    IF v_user_id IS NULL THEN
        RETURN jsonb_build_object('success', false, 'error', 'Not authenticated');
    END IF;

    SELECT * INTO v_schedule
    FROM public.schedules
    WHERE id = p_schedule_id AND deleted_at IS NULL;

    IF NOT FOUND THEN
        RETURN jsonb_build_object('success', false, 'error', 'Schedule not found');
    END IF;

    SELECT owner_id
    INTO v_vehicle_owner
    FROM public.vehicles
    WHERE id = v_schedule.vehicle_id AND deleted_at IS NULL;

    IF NOT public.driver_is_allotted_to_schedule(p_schedule_id, v_user_id)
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

-- 7. Update operator_promote_user_to_driver to enforce single-operator exclusivity.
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
    v_caller_id UUID := auth.uid();
    v_caller_role TEXT := public.get_current_user_role();
    v_clean_identifier TEXT := NULLIF(TRIM(p_identifier), '');
    v_clean_name TEXT := NULLIF(TRIM(p_name), '');
    v_target RECORD;
BEGIN
    IF v_caller_id IS NULL OR v_caller_role NOT IN ('operator', 'server') THEN
        RETURN jsonb_build_object(
            'success', false,
            'code', 'unauthorized',
            'error', 'Only operators or server admins can add drivers.'
        );
    END IF;

    IF v_clean_identifier IS NULL THEN
        RETURN jsonb_build_object(
            'success', false,
            'code', 'invalid_input',
            'error', 'Email or phone number is required.'
        );
    END IF;

    SELECT * INTO v_target
    FROM public.users
    WHERE deleted_at IS NULL
      AND (
          (email IS NOT NULL AND LOWER(email) = LOWER(v_clean_identifier))
          OR (phone_number IS NOT NULL AND phone_number = v_clean_identifier)
      )
    LIMIT 1
    FOR UPDATE;

    IF NOT FOUND THEN
        RETURN jsonb_build_object(
            'success', false,
            'code', 'not_found',
            'error', 'No user found with that email or phone number.'
        );
    END IF;

    IF v_target.role IN ('operator', 'server', 'admin') THEN
        RETURN jsonb_build_object(
            'success', false,
            'code', 'forbidden_role',
            'error', 'Cannot reassign an operator or admin account to driver.'
        );
    END IF;

    -- Exclusivity: block claiming a driver already belonging to another operator
    IF v_target.role = 'driver' AND v_target.operator_id IS NOT NULL THEN
        IF v_caller_role = 'operator' AND v_target.operator_id IS DISTINCT FROM v_caller_id THEN
            RETURN jsonb_build_object(
                'success', false,
                'code', 'already_assigned',
                'error', 'This driver is already registered with another operator and cannot be added.'
            );
        END IF;

        IF v_caller_role = 'operator' AND v_target.operator_id = v_caller_id THEN
            RETURN jsonb_build_object(
                'success', false,
                'code', 'already_in_fleet',
                'error', 'This driver is already in your fleet.'
            );
        END IF;
    END IF;

    PERFORM set_config('app.bypass_role_guard', 'true', true);

    UPDATE public.users
    SET role = 'driver',
        verification_status = 'verified',
        operator_id = CASE
            WHEN v_caller_role = 'operator' THEN v_caller_id
            ELSE operator_id
        END,
        name = COALESCE(v_clean_name, name),
        updated_at = now()
    WHERE id = v_target.id;

    RETURN jsonb_build_object('success', true, 'user_id', v_target.id);
END;
$$;

-- 8. Allow an operator (or server admin) to remove only drivers belonging to their own fleet.
--    Blocks removal while the driver is on an active in_transit trip.
--    Unassigns the driver from vehicles, templates, and upcoming schedules, then demotes to customer
--    (preserving historical completed/cancelled schedule references).
CREATE OR REPLACE FUNCTION public.operator_remove_driver(
    p_driver_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_caller_id UUID := auth.uid();
    v_caller_role TEXT := public.get_current_user_role();
    v_target RECORD;
    v_in_transit_count INTEGER := 0;
BEGIN
    IF v_caller_id IS NULL OR v_caller_role NOT IN ('operator', 'server') THEN
        RETURN jsonb_build_object('success', false, 'error', 'Only operators can remove drivers.');
    END IF;

    SELECT id, name, role, operator_id, deleted_at
    INTO v_target
    FROM public.users
    WHERE id = p_driver_id
    FOR UPDATE;

    IF NOT FOUND OR v_target.deleted_at IS NOT NULL OR v_target.role IS DISTINCT FROM 'driver' THEN
        RETURN jsonb_build_object('success', false, 'error', 'Driver not found.');
    END IF;

    IF v_caller_role = 'operator' AND v_target.operator_id IS DISTINCT FROM v_caller_id THEN
        RETURN jsonb_build_object('success', false, 'error', 'You can only remove drivers belonging to your fleet.');
    END IF;

    SELECT COUNT(*)::INTEGER INTO v_in_transit_count
    FROM public.schedules s
    JOIN public.vehicles v ON v.id = s.vehicle_id
    WHERE s.deleted_at IS NULL
      AND v.deleted_at IS NULL
      AND s.status = 'in_transit'
      AND (s.driver_id = p_driver_id OR v.assigned_driver_id = p_driver_id)
      AND (v_caller_role = 'server' OR v.owner_id = v_caller_id);

    IF v_in_transit_count > 0 THEN
        RETURN jsonb_build_object(
            'success', false,
            'error', format(
                'Cannot remove "%s" while they have %s active trip%s in transit. End the trip first.',
                v_target.name,
                v_in_transit_count,
                CASE WHEN v_in_transit_count = 1 THEN '' ELSE 's' END
            )
        );
    END IF;

    -- Clear driver allotments from vehicles, recurring templates, and non-finalized schedules.
    UPDATE public.vehicles
    SET assigned_driver_id = NULL,
        updated_at = now()
    WHERE assigned_driver_id = p_driver_id
      AND (v_caller_role = 'server' OR owner_id = v_caller_id);

    UPDATE public.recurring_schedule_templates
    SET default_driver_id = NULL,
        updated_at = now()
    WHERE default_driver_id = p_driver_id
      AND (v_caller_role = 'server' OR operator_id = v_caller_id);

    UPDATE public.schedules s
    SET driver_id = NULL,
        updated_at = now()
    FROM public.vehicles v
    WHERE s.vehicle_id = v.id
      AND s.driver_id = p_driver_id
      AND s.deleted_at IS NULL
      AND s.status IN ('scheduled', 'boarding', 'paused')
      AND (v_caller_role = 'server' OR v.owner_id = v_caller_id);

    PERFORM set_config('app.bypass_role_guard', 'true', true);

    UPDATE public.users
    SET role = 'customer',
        operator_id = NULL,
        verification_status = 'unverified',
        updated_at = now()
    WHERE id = p_driver_id;

    RETURN jsonb_build_object(
        'success', true,
        'message', format('Driver "%s" removed from your fleet.', v_target.name)
    );
END;
$$;

REVOKE ALL ON FUNCTION public.enforce_driver_operator_exclusivity() FROM PUBLIC, anon, authenticated;

REVOKE ALL ON FUNCTION public.driver_is_allotted_to_schedule(UUID, UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.driver_is_allotted_to_schedule(UUID, UUID) TO authenticated;

REVOKE ALL ON FUNCTION public.driver_start_trip(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.driver_start_trip(UUID) TO authenticated;

REVOKE ALL ON FUNCTION public.driver_end_trip(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.driver_end_trip(UUID) TO authenticated;

REVOKE ALL ON FUNCTION public.operator_promote_user_to_driver(TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.operator_promote_user_to_driver(TEXT, TEXT) TO authenticated;

REVOKE ALL ON FUNCTION public.operator_remove_driver(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.operator_remove_driver(UUID) TO authenticated;

COMMIT;
