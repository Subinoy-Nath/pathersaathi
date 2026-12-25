-- Migration: 20261225000002_assign_available_buses_to_support.sql
-- Description: Transfer ownership of all currently available (non-deleted) buses
--              exclusively to the support@pathersaathi.in operator, and align their
--              active recurring schedule templates and active broadcast alerts.

BEGIN;

DO $$
DECLARE
    v_support_operator_id UUID;
BEGIN
    SELECT id
    INTO v_support_operator_id
    FROM public.users
    WHERE lower(email) = 'support@pathersaathi.in'
      AND role = 'operator'
      AND deleted_at IS NULL
    LIMIT 1;

    IF v_support_operator_id IS NULL THEN
        RAISE EXCEPTION 'Operator account support@pathersaathi.in not found; aborting bus ownership transfer.';
    END IF;

    -- 1. Transfer all currently available (non-deleted) buses to support@pathersaathi.in
    UPDATE public.vehicles
    SET owner_id = v_support_operator_id,
        updated_at = now()
    WHERE deleted_at IS NULL
      AND owner_id IS DISTINCT FROM v_support_operator_id;

    -- 2. Keep active recurring schedule templates aligned with the bus owner
    UPDATE public.recurring_schedule_templates t
    SET operator_id = v_support_operator_id,
        updated_at = now()
    FROM public.vehicles v
    WHERE t.vehicle_id = v.id
      AND v.deleted_at IS NULL
      AND v.owner_id = v_support_operator_id
      AND t.deleted_at IS NULL
      AND t.operator_id IS DISTINCT FROM v_support_operator_id;

    -- 3. Keep active broadcast notifications aligned with the bus owner
    UPDATE public.broadcast_notifications b
    SET operator_id = v_support_operator_id,
        updated_at = now()
    FROM public.vehicles v
    WHERE b.vehicle_id = v.id
      AND v.deleted_at IS NULL
      AND v.owner_id = v_support_operator_id
      AND b.is_active = true
      AND b.operator_id IS DISTINCT FROM v_support_operator_id;
END $$;

COMMIT;
