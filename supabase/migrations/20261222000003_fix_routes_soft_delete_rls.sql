-- Migration: 20261222000003_fix_routes_soft_delete_rls.sql
-- Description: Fix RLS failure ("new row violates row-level security policy for table 'routes'")
--              when operators soft-delete their own custom routes via UPDATE SET deleted_at = now(), is_active = false.
--              Provides an atomic SECURITY DEFINER RPC matching delete_single_schedule_run.

BEGIN;

CREATE OR REPLACE FUNCTION public.delete_operator_route(p_route_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_user_id UUID := auth.uid();
    v_role TEXT;
    v_route RECORD;
    v_active_schedules INTEGER := 0;
    v_active_templates INTEGER := 0;
    v_parts TEXT[] := ARRAY[]::TEXT[];
BEGIN
    IF v_user_id IS NULL THEN
        RETURN jsonb_build_object('success', false, 'error', 'You must be logged in.');
    END IF;

    SELECT role INTO v_role
    FROM public.users
    WHERE id = v_user_id;

    IF v_role IS DISTINCT FROM 'operator' THEN
        RETURN jsonb_build_object('success', false, 'error', 'Only operators can delete routes.');
    END IF;

    SELECT id, owner_id, deleted_at
    INTO v_route
    FROM public.routes
    WHERE id = p_route_id
    FOR UPDATE;

    IF NOT FOUND OR v_route.deleted_at IS NOT NULL THEN
        RETURN jsonb_build_object('success', false, 'error', 'Route not found.');
    END IF;

    IF v_route.owner_id IS DISTINCT FROM v_user_id THEN
        RETURN jsonb_build_object('success', false, 'error', 'You can only delete custom routes that you own.');
    END IF;

    SELECT COUNT(*)::INTEGER INTO v_active_schedules
    FROM public.schedules
    WHERE route_id = p_route_id
      AND deleted_at IS NULL
      AND status IN ('scheduled', 'boarding', 'in_transit', 'paused');

    SELECT COUNT(*)::INTEGER INTO v_active_templates
    FROM public.recurring_schedule_templates
    WHERE route_id = p_route_id
      AND deleted_at IS NULL;

    IF v_active_schedules > 0 OR v_active_templates > 0 THEN
        IF v_active_schedules > 0 THEN
            v_parts := array_append(
                v_parts,
                format('%s active departure%s', v_active_schedules, CASE WHEN v_active_schedules = 1 THEN '' ELSE 's' END)
            );
        END IF;
        IF v_active_templates > 0 THEN
            v_parts := array_append(
                v_parts,
                format('%s recurring template%s', v_active_templates, CASE WHEN v_active_templates = 1 THEN '' ELSE 's' END)
            );
        END IF;

        RETURN jsonb_build_object(
            'success', false,
            'error', format('Cannot delete this route while it is used by %s. Delete them in the Schedules tab first.', array_to_string(v_parts, ' and '))
        );
    END IF;

    UPDATE public.routes
    SET deleted_at = now(),
        is_active = false,
        updated_at = now()
    WHERE id = p_route_id
      AND owner_id = v_user_id;

    UPDATE public.broadcast_notifications
    SET is_active = false,
        updated_at = now()
    WHERE route_id = p_route_id
      AND operator_id = v_user_id
      AND is_active = true;

    RETURN jsonb_build_object(
        'success', true,
        'message', 'Route deleted successfully.'
    );
END;
$$;

REVOKE ALL ON FUNCTION public.delete_operator_route(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.delete_operator_route(UUID) TO authenticated;

COMMIT;
