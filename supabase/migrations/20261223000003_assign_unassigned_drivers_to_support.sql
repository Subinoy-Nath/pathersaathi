-- Migration: 20261223000003_assign_unassigned_drivers_to_support.sql
-- Description: Assign any currently unassigned active drivers (operator_id IS NULL)
--              exclusively to the support@pathersaathi.in operator.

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

    IF v_support_operator_id IS NOT NULL THEN
        UPDATE public.users
        SET operator_id = v_support_operator_id,
            updated_at = now()
        WHERE role = 'driver'
          AND operator_id IS NULL
          AND deleted_at IS NULL;
    END IF;
END $$;

COMMIT;
