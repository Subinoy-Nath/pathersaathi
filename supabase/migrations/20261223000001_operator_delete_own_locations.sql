-- Migration: 20261223000001_operator_delete_own_locations.sql
-- Description: Track creator ownership (created_by) on public.locations and allow verified
--              operators to soft-delete only destinations they created themselves, via an
--              atomic SECURITY DEFINER RPC that blocks deletion while active routes or
--              route stops reference the destination.

BEGIN;

-- 1. Track which user created each destination/location.
--    Pre-existing / seeded system destinations remain NULL and cannot be deleted by operators.
ALTER TABLE public.locations
    ADD COLUMN IF NOT EXISTS created_by UUID REFERENCES public.users(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_locations_created_by
    ON public.locations(created_by)
    WHERE deleted_at IS NULL;

-- 2. Update operator_add_location to record created_by on insert and on soft-delete restore.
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
    LIMIT 1
    FOR UPDATE;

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
            created_by = v_user_id,
            deleted_at = NULL,
            updated_at = now()
        WHERE id = v_existing.id
        RETURNING id, name, description INTO v_saved;
    ELSE
        INSERT INTO public.locations (name, description, created_by)
        VALUES (v_name, v_desc, v_user_id)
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

-- 3. Allow verified operators to soft-delete only destinations they created themselves.
CREATE OR REPLACE FUNCTION public.operator_delete_location(
    p_location_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_user_id UUID := auth.uid();
    v_profile RECORD;
    v_location RECORD;
    v_active_routes INTEGER := 0;
    v_active_stops INTEGER := 0;
    v_parts TEXT[] := ARRAY[]::TEXT[];
BEGIN
    IF v_user_id IS NULL THEN
        RETURN jsonb_build_object('success', false, 'error', 'You must be logged in.');
    END IF;

    SELECT role, verification_status
    INTO v_profile
    FROM public.users
    WHERE id = v_user_id;

    IF v_profile.role IS DISTINCT FROM 'operator' OR v_profile.verification_status IS DISTINCT FROM 'verified' THEN
        RETURN jsonb_build_object('success', false, 'error', 'Only verified operators can remove destinations.');
    END IF;

    SELECT id, name, created_by, deleted_at
    INTO v_location
    FROM public.locations
    WHERE id = p_location_id
    FOR UPDATE;

    IF NOT FOUND OR v_location.deleted_at IS NOT NULL THEN
        RETURN jsonb_build_object('success', false, 'error', 'Destination not found.');
    END IF;

    IF v_location.created_by IS DISTINCT FROM v_user_id THEN
        RETURN jsonb_build_object('success', false, 'error', 'You can only remove destinations that you created.');
    END IF;

    SELECT COUNT(*)::INTEGER INTO v_active_routes
    FROM public.routes
    WHERE (origin_id = p_location_id OR destination_id = p_location_id)
      AND deleted_at IS NULL;

    SELECT COUNT(*)::INTEGER INTO v_active_stops
    FROM public.route_stops rs
    JOIN public.routes r ON r.id = rs.route_id
    WHERE rs.location_id = p_location_id
      AND r.deleted_at IS NULL;

    IF v_active_routes > 0 OR v_active_stops > 0 THEN
        IF v_active_routes > 0 THEN
            v_parts := array_append(
                v_parts,
                format('%s active route%s', v_active_routes, CASE WHEN v_active_routes = 1 THEN '' ELSE 's' END)
            );
        END IF;
        IF v_active_stops > 0 THEN
            v_parts := array_append(
                v_parts,
                format('%s route stop%s', v_active_stops, CASE WHEN v_active_stops = 1 THEN '' ELSE 's' END)
            );
        END IF;

        RETURN jsonb_build_object(
            'success', false,
            'error', format(
                'Cannot remove destination "%s" while it is used by %s. Update or remove those routes first.',
                v_location.name,
                array_to_string(v_parts, ' and ')
            )
        );
    END IF;

    UPDATE public.locations
    SET deleted_at = now(),
        updated_at = now()
    WHERE id = p_location_id
      AND created_by = v_user_id;

    RETURN jsonb_build_object(
        'success', true,
        'message', format('Destination "%s" removed successfully.', v_location.name)
    );
END;
$$;

REVOKE ALL ON FUNCTION public.operator_delete_location(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.operator_delete_location(UUID) TO authenticated;

COMMIT;
