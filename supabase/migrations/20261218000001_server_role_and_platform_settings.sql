-- Migration: 20261218000001_server_role_and_platform_settings.sql
-- Description: Add 'server' role, operator management RPCs, and singleton platform_settings table with Realtime.

BEGIN;

-- 1. Extend user roles to include 'server'
ALTER TABLE public.users DROP CONSTRAINT IF EXISTS users_role_check;
ALTER TABLE public.users ADD CONSTRAINT users_role_check
    CHECK (role IN ('customer', 'operator', 'driver', 'admin', 'server'));

-- 2. Allow 'server' role to view all user profiles and all vehicles for oversight
DROP POLICY IF EXISTS "Operators and Admins can view all user profiles" ON public.users;
DROP POLICY IF EXISTS "Operators, Admins and Servers can view all user profiles" ON public.users;
CREATE POLICY "Operators, Admins and Servers can view all user profiles"
    ON public.users FOR SELECT
    USING (
        public.get_current_user_role() IN ('operator', 'admin', 'server')
    );

DROP POLICY IF EXISTS "Servers can view all vehicles" ON public.vehicles;
CREATE POLICY "Servers can view all vehicles"
    ON public.vehicles FOR SELECT
    USING (
        public.get_current_user_role() = 'server'
    );

-- 3. Update privilege escalation trigger to permit authorized server RPCs via transaction-local GUC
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
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

-- 4. Server-only RPCs for Operator Management
CREATE OR REPLACE FUNCTION public.server_promote_user_to_operator(
    p_identifier TEXT,
    p_name TEXT DEFAULT NULL,
    p_whatsapp_number TEXT DEFAULT NULL,
    p_business_name TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_caller_role TEXT;
    v_target RECORD;
    v_clean_identifier TEXT := NULLIF(TRIM(p_identifier), '');
    v_clean_name TEXT := NULLIF(TRIM(p_name), '');
    v_clean_whatsapp TEXT := NULLIF(TRIM(p_whatsapp_number), '');
    v_clean_business TEXT := NULLIF(TRIM(p_business_name), '');
BEGIN
    v_caller_role := public.get_current_user_role();
    IF v_caller_role IS DISTINCT FROM 'server' THEN
        RETURN jsonb_build_object('success', false, 'error', 'Unauthorized: Only server admins can add operators.');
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
        RETURN jsonb_build_object('success', false, 'error', 'No registered user found with that email or phone number.');
    END IF;

    IF v_target.role = 'server' THEN
        RETURN jsonb_build_object('success', false, 'error', 'Cannot change the role of a server account.');
    END IF;

    PERFORM set_config('app.bypass_role_guard', 'true', true);

    UPDATE public.users
    SET role = 'operator',
        verification_status = 'verified',
        name = COALESCE(v_clean_name, name),
        whatsapp_number = COALESCE(v_clean_whatsapp, whatsapp_number),
        operator_business_details = CASE
            WHEN v_clean_business IS NOT NULL THEN
                COALESCE(operator_business_details, '{}'::jsonb) || jsonb_build_object('business_name', v_clean_business)
            ELSE operator_business_details
        END,
        updated_at = now()
    WHERE id = v_target.id;

    RETURN jsonb_build_object('success', true, 'user_id', v_target.id);
END;
$$;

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
BEGIN
    v_caller_role := public.get_current_user_role();
    IF v_caller_role IS DISTINCT FROM 'server' THEN
        RETURN jsonb_build_object('success', false, 'error', 'Unauthorized: Only server admins can update operator status.');
    END IF;

    IF p_verification_status NOT IN ('unverified', 'verified', 'suspended') THEN
        RETURN jsonb_build_object('success', false, 'error', 'Invalid verification status.');
    END IF;

    PERFORM set_config('app.bypass_role_guard', 'true', true);

    UPDATE public.users
    SET verification_status = p_verification_status,
        updated_at = now()
    WHERE id = p_user_id
      AND role = 'operator'
      AND deleted_at IS NULL;

    IF NOT FOUND THEN
        RETURN jsonb_build_object('success', false, 'error', 'Operator not found.');
    END IF;

    RETURN jsonb_build_object('success', true);
END;
$$;

CREATE OR REPLACE FUNCTION public.server_update_operator_details(
    p_user_id UUID,
    p_name TEXT,
    p_phone_number TEXT DEFAULT NULL,
    p_whatsapp_number TEXT DEFAULT NULL,
    p_business_name TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_caller_role TEXT;
    v_clean_name TEXT := NULLIF(TRIM(p_name), '');
    v_clean_phone TEXT := NULLIF(TRIM(p_phone_number), '');
    v_clean_whatsapp TEXT := NULLIF(TRIM(p_whatsapp_number), '');
    v_clean_business TEXT := NULLIF(TRIM(p_business_name), '');
BEGIN
    v_caller_role := public.get_current_user_role();
    IF v_caller_role IS DISTINCT FROM 'server' THEN
        RETURN jsonb_build_object('success', false, 'error', 'Unauthorized: Only server admins can update operator details.');
    END IF;

    IF v_clean_name IS NULL THEN
        RETURN jsonb_build_object('success', false, 'error', 'Operator name is required.');
    END IF;

    UPDATE public.users
    SET name = v_clean_name,
        phone_number = v_clean_phone,
        whatsapp_number = v_clean_whatsapp,
        operator_business_details = CASE
            WHEN v_clean_business IS NOT NULL THEN
                COALESCE(operator_business_details, '{}'::jsonb) || jsonb_build_object('business_name', v_clean_business)
            ELSE operator_business_details - 'business_name'
        END,
        updated_at = now()
    WHERE id = p_user_id
      AND role = 'operator'
      AND deleted_at IS NULL;

    IF NOT FOUND THEN
        RETURN jsonb_build_object('success', false, 'error', 'Operator not found.');
    END IF;

    RETURN jsonb_build_object('success', true);
END;
$$;

REVOKE ALL ON FUNCTION public.server_promote_user_to_operator(TEXT, TEXT, TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.server_promote_user_to_operator(TEXT, TEXT, TEXT, TEXT) TO authenticated;

REVOKE ALL ON FUNCTION public.server_update_operator_status(UUID, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.server_update_operator_status(UUID, TEXT) TO authenticated;

REVOKE ALL ON FUNCTION public.server_update_operator_details(UUID, TEXT, TEXT, TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.server_update_operator_details(UUID, TEXT, TEXT, TEXT, TEXT) TO authenticated;

-- 5. Singleton Platform Settings Table
CREATE TABLE IF NOT EXISTS public.platform_settings (
    id INTEGER PRIMARY KEY DEFAULT 1 CHECK (id = 1),
    ticket_booking_enabled BOOLEAN NOT NULL DEFAULT true,
    ticket_booking_unavailable_message TEXT NOT NULL DEFAULT 'Ticket booking is temporarily unavailable. Please check back shortly.',
    whole_bus_booking_enabled BOOLEAN NOT NULL DEFAULT true,
    whole_bus_booking_unavailable_message TEXT NOT NULL DEFAULT 'Whole bus booking is temporarily unavailable. Please check back shortly.',
    maintenance_mode BOOLEAN NOT NULL DEFAULT false,
    maintenance_title TEXT NOT NULL DEFAULT 'Server Under Maintenance',
    maintenance_message TEXT NOT NULL DEFAULT 'We are currently performing scheduled maintenance to improve your experience. Please check back shortly.',
    header_notice_enabled BOOLEAN NOT NULL DEFAULT false,
    header_notice_message TEXT NOT NULL DEFAULT '',
    header_notice_variant TEXT NOT NULL DEFAULT 'info' CHECK (header_notice_variant IN ('info', 'warning', 'critical', 'success')),
    updated_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

INSERT INTO public.platform_settings (id) VALUES (1) ON CONFLICT (id) DO NOTHING;

DROP TRIGGER IF EXISTS set_platform_settings_updated_at ON public.platform_settings;
CREATE TRIGGER set_platform_settings_updated_at
    BEFORE UPDATE ON public.platform_settings
    FOR EACH ROW
    EXECUTE FUNCTION public.set_current_timestamp_updated_at();

ALTER TABLE public.platform_settings ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Public read platform settings" ON public.platform_settings;
CREATE POLICY "Public read platform settings"
    ON public.platform_settings
    FOR SELECT TO anon, authenticated
    USING (true);

DROP POLICY IF EXISTS "Servers manage platform settings" ON public.platform_settings;
CREATE POLICY "Servers manage platform settings"
    ON public.platform_settings
    FOR ALL TO authenticated
    USING (public.get_current_user_role() = 'server')
    WITH CHECK (public.get_current_user_role() = 'server');

-- Enable Realtime on platform_settings
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_publication_tables
        WHERE pubname = 'supabase_realtime' AND tablename = 'platform_settings'
    ) THEN
        ALTER PUBLICATION supabase_realtime ADD TABLE public.platform_settings;
    END IF;
END $$;

COMMIT;
