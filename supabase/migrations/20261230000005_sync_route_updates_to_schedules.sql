-- Migration: 20261230000005_sync_route_updates_to_schedules.sql
-- Description: Whenever a route or its intermediate stops are updated, automatically sync
--              station_times across all non-deleted recurring_schedule_templates and
--              non-finalized schedules (scheduled, boarding, paused) using that route.
--              Existing stop times are preserved by case-insensitive station name; newly
--              added intermediate stops start with empty time "" (untimed); removed stops
--              are dropped; stop ordering follows the updated route.
--              Also backfills all existing active routes immediately.

BEGIN;

-- Internal helper: rebuilds station_times JSONB for one existing template/schedule
CREATE OR REPLACE FUNCTION public.rebuild_station_times_for_route(
    p_existing_times JSONB,
    p_station_names TEXT[],
    p_fallback_origin_time TEXT,
    p_fallback_dest_time TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
IMMUTABLE
SET search_path = public
AS $$
DECLARE
    v_len INTEGER := COALESCE(array_length(p_station_names, 1), 0);
    v_idx INTEGER;
    v_name TEXT;
    v_norm_name TEXT;
    v_elem JSONB;
    v_elem_name TEXT;
    v_matched_time TEXT;
    v_result JSONB := '[]'::JSONB;
BEGIN
    IF v_len < 2 THEN
        RETURN COALESCE(p_existing_times, '[]'::JSONB);
    END IF;

    FOR v_idx IN 1..v_len LOOP
        v_name := p_station_names[v_idx];
        v_norm_name := lower(btrim(COALESCE(v_name, '')));
        v_matched_time := '';

        -- Try exact case-insensitive match against existing station_times
        IF p_existing_times IS NOT NULL AND jsonb_typeof(p_existing_times) = 'array' THEN
            FOR v_elem IN SELECT * FROM jsonb_array_elements(p_existing_times) LOOP
                v_elem_name := lower(btrim(COALESCE(v_elem->>'name', '')));
                IF v_elem_name <> '' AND v_elem_name = v_norm_name THEN
                    v_matched_time := btrim(COALESCE(v_elem->>'time', ''));
                    EXIT;
                END IF;
            END LOOP;
        END IF;

        -- Preserve endpoint fallback times if origin/destination was renamed or missing
        IF v_matched_time IN ('', '--:--', '--', '—', '-') THEN
            IF v_idx = 1 THEN
                v_matched_time := COALESCE(NULLIF(btrim(COALESCE(p_fallback_origin_time, '')), ''), '');
            ELSIF v_idx = v_len THEN
                v_matched_time := COALESCE(NULLIF(btrim(COALESCE(p_fallback_dest_time, '')), ''), '');
            ELSE
                v_matched_time := '';
            END IF;
        END IF;

        v_result := v_result || jsonb_build_array(
            jsonb_build_object(
                'name', v_name,
                'stop_order', v_idx - 1,
                'time', v_matched_time
            )
        );
    END LOOP;

    RETURN v_result;
END;
$$;

-- Internal sync worker: syncs all templates & non-finalized schedules for p_route_id
CREATE OR REPLACE FUNCTION public.sync_route_station_times_internal(p_route_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_origin_name TEXT;
    v_dest_name TEXT;
    v_mid_names TEXT[];
    v_all_names TEXT[];
    v_template RECORD;
    v_schedule RECORD;
    v_new_times JSONB;
    v_origin_hhmm TEXT;
    v_dest_hhmm TEXT;
    v_updated_templates INTEGER := 0;
    v_updated_schedules INTEGER := 0;
BEGIN
    SELECT
        COALESCE(NULLIF(btrim(o.name), ''), 'Origin'),
        COALESCE(NULLIF(btrim(d.name), ''), 'Destination')
    INTO v_origin_name, v_dest_name
    FROM public.routes r
    LEFT JOIN public.locations o ON o.id = r.origin_id
    LEFT JOIN public.locations d ON d.id = r.destination_id
    WHERE r.id = p_route_id;

    IF NOT FOUND THEN
        RETURN jsonb_build_object('success', false, 'error', 'Route not found.');
    END IF;

    SELECT ARRAY_AGG(
        COALESCE(NULLIF(btrim(l.name), ''), NULLIF(btrim(rs.custom_name), ''), format('Stop %s', rs.stop_order))
        ORDER BY rs.stop_order ASC
    )
    INTO v_mid_names
    FROM public.route_stops rs
    LEFT JOIN public.locations l ON l.id = rs.location_id
    WHERE rs.route_id = p_route_id;

    v_all_names := ARRAY[v_origin_name] || COALESCE(v_mid_names, ARRAY[]::TEXT[]) || ARRAY[v_dest_name];

    -- Sync recurring schedule templates referencing this route
    FOR v_template IN
        SELECT id, departure_time, estimated_duration_mins, station_times
        FROM public.recurring_schedule_templates
        WHERE route_id = p_route_id
          AND deleted_at IS NULL
    LOOP
        v_origin_hhmm := to_char(v_template.departure_time, 'HH24:MI');
        v_dest_hhmm := to_char(
            (v_template.departure_time + make_interval(mins => COALESCE(v_template.estimated_duration_mins, 60))),
            'HH24:MI'
        );

        v_new_times := public.rebuild_station_times_for_route(
            v_template.station_times,
            v_all_names,
            v_origin_hhmm,
            v_dest_hhmm
        );

        IF v_template.station_times IS DISTINCT FROM v_new_times THEN
            UPDATE public.recurring_schedule_templates
            SET station_times = v_new_times,
                updated_at = now()
            WHERE id = v_template.id;
            v_updated_templates := v_updated_templates + 1;
        END IF;
    END LOOP;

    -- Sync non-finalized scheduled runs referencing this route
    FOR v_schedule IN
        SELECT id, departure_time, arrival_time, station_times
        FROM public.schedules
        WHERE route_id = p_route_id
          AND deleted_at IS NULL
          AND status IN ('scheduled', 'boarding', 'paused')
    LOOP
        v_origin_hhmm := to_char(v_schedule.departure_time AT TIME ZONE 'Asia/Kolkata', 'HH24:MI');
        v_dest_hhmm := to_char(v_schedule.arrival_time AT TIME ZONE 'Asia/Kolkata', 'HH24:MI');

        v_new_times := public.rebuild_station_times_for_route(
            v_schedule.station_times,
            v_all_names,
            v_origin_hhmm,
            v_dest_hhmm
        );

        IF v_schedule.station_times IS DISTINCT FROM v_new_times THEN
            UPDATE public.schedules
            SET station_times = v_new_times,
                updated_at = now()
            WHERE id = v_schedule.id;
            v_updated_schedules := v_updated_schedules + 1;
        END IF;
    END LOOP;

    RETURN jsonb_build_object(
        'success', true,
        'updated_templates', v_updated_templates,
        'updated_schedules', v_updated_schedules
    );
END;
$$;

REVOKE ALL ON FUNCTION public.sync_route_station_times_internal(UUID) FROM PUBLIC, anon, authenticated;

-- Public operator RPC called after updating a route or its stops
CREATE OR REPLACE FUNCTION public.operator_sync_route_station_times(p_route_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_caller_id UUID := auth.uid();
    v_role TEXT;
    v_owner_id UUID;
BEGIN
    IF v_caller_id IS NULL THEN
        RETURN jsonb_build_object('success', false, 'error', 'You must be logged in.');
    END IF;

    SELECT role INTO v_role
    FROM public.users
    WHERE id = v_caller_id;

    IF v_role IS DISTINCT FROM 'operator' THEN
        RETURN jsonb_build_object('success', false, 'error', 'Only operators can sync routes.');
    END IF;

    SELECT owner_id INTO v_owner_id
    FROM public.routes
    WHERE id = p_route_id
      AND deleted_at IS NULL;

    IF NOT FOUND THEN
        RETURN jsonb_build_object('success', false, 'error', 'Route not found.');
    END IF;

    IF v_owner_id IS DISTINCT FROM v_caller_id THEN
        RETURN jsonb_build_object('success', false, 'error', 'You can only sync routes you own.');
    END IF;

    RETURN public.sync_route_station_times_internal(p_route_id);
END;
$$;

REVOKE ALL ON FUNCTION public.operator_sync_route_station_times(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.operator_sync_route_station_times(UUID) TO authenticated;

-- Trigger on public.routes so changing origin/destination immediately syncs all schedules
CREATE OR REPLACE FUNCTION public.trg_sync_route_endpoints()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    IF NEW.origin_id IS DISTINCT FROM OLD.origin_id
       OR NEW.destination_id IS DISTINCT FROM OLD.destination_id THEN
        PERFORM public.sync_route_station_times_internal(NEW.id);
    END IF;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_routes_sync_station_times ON public.routes;
CREATE TRIGGER trg_routes_sync_station_times
    AFTER UPDATE OF origin_id, destination_id ON public.routes
    FOR EACH ROW
    EXECUTE FUNCTION public.trg_sync_route_endpoints();

-- NOTE: We intentionally do NOT attach an AFTER DELETE trigger on public.route_stops
-- because upsertRouteStops replaces stops via DELETE followed by INSERT; syncing inside
-- the DELETE would erase existing intermediate stop times before the INSERT runs.
-- Instead, upsertRouteStops calls public.operator_sync_route_station_times(routeId)
-- once after the complete new stop list is inserted, preserving every existing stop time.

-- Backfill all existing active routes right now so already-updated routes sync immediately
DO $$
DECLARE
    v_route RECORD;
BEGIN
    FOR v_route IN
        SELECT id FROM public.routes WHERE deleted_at IS NULL
    LOOP
        PERFORM public.sync_route_station_times_internal(v_route.id);
    END LOOP;
END $$;

COMMIT;
