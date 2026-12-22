-- Migration: 20261222000004_operator_add_locations.sql
-- Description: Allow verified operators to add new destinations/locations to public.locations
--              via a SECURITY DEFINER RPC with case-insensitive duplicate checking and soft-delete restore.

BEGIN;

CREATE OR REPLACE FUNCTION public.operator_add_location(
    p_name TEXT,
    p_description TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_user_id UUID := auth.uid();
    v_profile RECORD;
    v_name TEXT;
    v_desc TEXT;
    v_existing RECORD;
    v_saved RECORD;
BEGIN
    IF v_user_id IS NULL THEN
        RETURN jsonb_build_object('success', false, 'error', 'You must be logged in.');
    END IF;

    SELECT role, verification_status
    INTO v_profile
    FROM public.users
    WHERE id = v_user_id;

    IF v_profile.role IS DISTINCT FROM 'operator' OR v_profile.verification_status IS DISTINCT FROM 'verified' THEN
        RETURN jsonb_build_object('success', false, 'error', 'Only verified operators can add destinations.');
    END IF;

    v_name := btrim(regexp_replace(COALESCE(p_name, ''), '\s+', ' ', 'g'));
    v_desc := NULLIF(btrim(COALESCE(p_description, '')), '');

    IF char_length(v_name) < 2 OR char_length(v_name) > 100 THEN
        RETURN jsonb_build_object('success', false, 'error', 'Destination name must be between 2 and 100 characters.');
    END IF;

    IF v_desc IS NOT NULL AND char_length(v_desc) > 200 THEN
        RETURN jsonb_build_object('success', false, 'error', 'Description must be 200 characters or less.');
    END IF;

    SELECT id, name, description, deleted_at
    INTO v_existing
    FROM public.locations
    WHERE lower(btrim(name)) = lower(v_name)
    LIMIT 1;

    IF FOUND THEN
        IF v_existing.deleted_at IS NULL THEN
            RETURN jsonb_build_object(
                'success', false,
                'error', format('Destination "%s" already exists.', v_existing.name)
            );
        END IF;

        UPDATE public.locations
        SET name = v_name,
            description = COALESCE(v_desc, description),
            deleted_at = NULL,
            updated_at = now()
        WHERE id = v_existing.id
        RETURNING id, name, description INTO v_saved;
    ELSE
        INSERT INTO public.locations (name, description)
        VALUES (v_name, v_desc)
        RETURNING id, name, description INTO v_saved;
    END IF;

    RETURN jsonb_build_object(
        'success', true,
        'location', jsonb_build_object(
            'id', v_saved.id,
            'name', v_saved.name,
            'description', v_saved.description
        ),
        'message', format('Destination "%s" added successfully.', v_saved.name)
    );
EXCEPTION
    WHEN unique_violation THEN
        RETURN jsonb_build_object(
            'success', false,
            'error', format('Destination "%s" already exists.', v_name)
        );
END;
$$;

REVOKE ALL ON FUNCTION public.operator_add_location(TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.operator_add_location(TEXT, TEXT) TO authenticated;

COMMIT;
