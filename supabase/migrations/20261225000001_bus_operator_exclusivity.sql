-- Migration: 20261225000001_bus_operator_exclusivity.sql
-- Description: Strictly enforce bus (vehicle) ownership exclusivity so each operator can only
--              view/manage their own buses, templates, schedules, and broadcasts. Also lock down
--              legacy SECURITY DEFINER RPCs and block client-side owner_id tampering.

BEGIN;

-- 1. Harden helper function: require caller to be an operator AND own the vehicle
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
        WHERE v.id = p_vehicle_id
          AND v.owner_id = auth.uid()
          AND public.get_current_user_role() = 'operator'
    );
$$;

REVOKE ALL ON FUNCTION public.operator_owns_vehicle(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.operator_owns_vehicle(UUID) TO authenticated;

-- 2. Block direct client-side tampering with vehicles.owner_id
CREATE OR REPLACE FUNCTION public.prevent_vehicle_owner_change()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    IF (current_setting('role') IN ('authenticated', 'anon')) THEN
        IF NEW.owner_id IS DISTINCT FROM OLD.owner_id THEN
            RAISE EXCEPTION 'Not authorized to change vehicle owner_id';
        END IF;
    END IF;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_prevent_vehicle_owner_change ON public.vehicles;
CREATE TRIGGER trg_prevent_vehicle_owner_change
    BEFORE UPDATE OF owner_id ON public.vehicles
    FOR EACH ROW
    EXECUTE FUNCTION public.prevent_vehicle_owner_change();

-- 3. Tighten RLS policies on public.vehicles
DROP POLICY IF EXISTS "Operators can view own vehicles" ON public.vehicles;
CREATE POLICY "Operators can view own vehicles"
    ON public.vehicles FOR SELECT
    TO authenticated
    USING (
        deleted_at IS NULL
        AND auth.uid() = owner_id
        AND public.get_current_user_role() = 'operator'
    );

DROP POLICY IF EXISTS "Operators can insert their own vehicles" ON public.vehicles;
CREATE POLICY "Operators can insert their own vehicles"
    ON public.vehicles FOR INSERT
    TO authenticated
    WITH CHECK (
        auth.uid() = owner_id
        AND public.get_current_user_role() = 'operator'
    );

DROP POLICY IF EXISTS "Operators can update their own vehicles" ON public.vehicles;
CREATE POLICY "Operators can update their own vehicles"
    ON public.vehicles FOR UPDATE
    TO authenticated
    USING (
        auth.uid() = owner_id
        AND public.get_current_user_role() = 'operator'
    )
    WITH CHECK (
        auth.uid() = owner_id
        AND public.get_current_user_role() = 'operator'
    );

-- 4. Enforce vehicle ownership on public.recurring_schedule_templates (RLS + trigger)
CREATE OR REPLACE FUNCTION public.enforce_template_vehicle_ownership()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_owner_id UUID;
BEGIN
    SELECT owner_id INTO v_owner_id
    FROM public.vehicles
    WHERE id = NEW.vehicle_id
      AND deleted_at IS NULL;

    IF v_owner_id IS NULL OR v_owner_id IS DISTINCT FROM NEW.operator_id THEN
        RAISE EXCEPTION 'Recurring schedule templates can only use buses owned by the same operator.';
    END IF;

    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_enforce_template_vehicle_ownership ON public.recurring_schedule_templates;
CREATE TRIGGER trg_enforce_template_vehicle_ownership
    BEFORE INSERT OR UPDATE OF vehicle_id, operator_id ON public.recurring_schedule_templates
    FOR EACH ROW
    EXECUTE FUNCTION public.enforce_template_vehicle_ownership();

DROP POLICY IF EXISTS "Operators manage own recurring templates" ON public.recurring_schedule_templates;
CREATE POLICY "Operators manage own recurring templates"
    ON public.recurring_schedule_templates
    FOR ALL TO authenticated
    USING (
        operator_id = auth.uid()
        AND public.operator_owns_vehicle(vehicle_id)
    )
    WITH CHECK (
        operator_id = auth.uid()
        AND public.operator_owns_vehicle(vehicle_id)
    );

-- 5. Enforce vehicle ownership on public.schedules INSERT policy consistently
DROP POLICY IF EXISTS "Operators can insert schedules for their vehicles" ON public.schedules;
CREATE POLICY "Operators can insert schedules for their vehicles"
    ON public.schedules FOR INSERT
    TO authenticated
    WITH CHECK (public.operator_owns_vehicle(vehicle_id));

-- 6. Enforce vehicle/schedule ownership on public.broadcast_notifications
DROP POLICY IF EXISTS "Operators manage own broadcasts" ON public.broadcast_notifications;
CREATE POLICY "Operators manage own broadcasts"
    ON public.broadcast_notifications
    FOR ALL TO authenticated
    USING (
        operator_id = auth.uid()
        AND (vehicle_id IS NULL OR public.operator_owns_vehicle(vehicle_id))
        AND (
            schedule_id IS NULL
            OR EXISTS (
                SELECT 1
                FROM public.schedules s
                WHERE s.id = schedule_id
                  AND public.operator_owns_vehicle(s.vehicle_id)
            )
        )
    )
    WITH CHECK (
        operator_id = auth.uid()
        AND (vehicle_id IS NULL OR public.operator_owns_vehicle(vehicle_id))
        AND (
            schedule_id IS NULL
            OR EXISTS (
                SELECT 1
                FROM public.schedules s
                WHERE s.id = schedule_id
                  AND public.operator_owns_vehicle(s.vehicle_id)
            )
        )
    );

-- 7. Close wide-open SECURITY DEFINER RPC (upsert_schedules is unused by frontend)
DO $$
BEGIN
    IF to_regprocedure('public.upsert_schedules(jsonb)') IS NOT NULL THEN
        EXECUTE 'REVOKE ALL ON FUNCTION public.upsert_schedules(jsonb) FROM PUBLIC, anon, authenticated';
    END IF;
END $$;

-- 8. Tighten clear_operator_schedules & delete_single_schedule_run to verify operator role
CREATE OR REPLACE FUNCTION public.clear_operator_schedules(p_vehicle_ids UUID[])
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_count INTEGER;
BEGIN
    IF auth.uid() IS NULL OR public.get_current_user_role() IS DISTINCT FROM 'operator' THEN
        RAISE EXCEPTION 'Unauthorized: Only operators can clear schedules.';
    END IF;

    IF p_vehicle_ids IS NULL OR array_length(p_vehicle_ids, 1) IS NULL THEN
        RETURN 0;
    END IF;

    -- Verify all requested vehicle IDs belong to the calling operator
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

REVOKE ALL ON FUNCTION public.clear_operator_schedules(UUID[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.clear_operator_schedules(UUID[]) TO authenticated;

CREATE OR REPLACE FUNCTION public.delete_single_schedule_run(p_schedule_id UUID)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_vehicle_id UUID;
BEGIN
    IF auth.uid() IS NULL OR public.get_current_user_role() IS DISTINCT FROM 'operator' THEN
        RAISE EXCEPTION 'Unauthorized: Only operators can delete schedules.';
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

REVOKE ALL ON FUNCTION public.delete_single_schedule_run(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.delete_single_schedule_run(UUID) TO authenticated;

COMMIT;
