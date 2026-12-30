-- Migration: 20261230000004_allow_optional_intermediate_stop_times.sql
-- Description: Allow intermediate stops in operator_update_schedule_times to omit timing
--              (stored as empty string "") while keeping origin and destination times required.

BEGIN;

CREATE OR REPLACE FUNCTION public.operator_update_schedule_times(
    p_schedule_id UUID DEFAULT NULL,
    p_template_id UUID DEFAULT NULL,
    p_station_times JSONB DEFAULT NULL,
    p_apply_to_series BOOLEAN DEFAULT true
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_caller_id UUID := auth.uid();
    v_role TEXT;
    v_target_template_id UUID := p_template_id;
    v_schedule RECORD;
    v_template RECORD;
    v_elem JSONB;
    v_raw_time TEXT;
    v_h INTEGER;
    v_m INTEGER;
    v_norm_time TEXT;
    v_clean_times JSONB := '[]'::JSONB;
    v_len INTEGER;
    v_origin_time TEXT;
    v_dest_time TEXT;
    v_origin_mins INTEGER;
    v_dest_mins INTEGER;
    v_duration_mins INTEGER;
    v_updated_runs INTEGER := 0;
    v_updated_template BOOLEAN := false;
    v_idx INTEGER := 0;
    v_label TEXT;
    v_is_endpoint BOOLEAN;
BEGIN
    IF v_caller_id IS NULL THEN
        RETURN jsonb_build_object('success', false, 'error', 'You must be logged in.');
    END IF;

    SELECT role INTO v_role
    FROM public.users
    WHERE id = v_caller_id;

    IF v_role IS DISTINCT FROM 'operator' THEN
        RETURN jsonb_build_object('success', false, 'error', 'Only operators can update schedule times.');
    END IF;

    IF p_schedule_id IS NULL AND p_template_id IS NULL THEN
        RETURN jsonb_build_object('success', false, 'error', 'A schedule or template ID is required.');
    END IF;

    IF p_station_times IS NULL OR jsonb_typeof(p_station_times) <> 'array' THEN
        RETURN jsonb_build_object('success', false, 'error', 'Station times must be a valid list.');
    END IF;

    v_len := jsonb_array_length(p_station_times);
    IF v_len < 2 THEN
        RETURN jsonb_build_object('success', false, 'error', 'At least origin and destination times are required.');
    END IF;

    FOR v_elem IN SELECT * FROM jsonb_array_elements(p_station_times) LOOP
        v_raw_time := btrim(COALESCE(v_elem->>'time', ''));
        v_label := COALESCE(NULLIF(btrim(v_elem->>'name'), ''), format('Stop %s', v_idx + 1));
        v_is_endpoint := (v_idx = 0 OR v_idx = v_len - 1);

        IF v_raw_time = '' THEN
            IF v_is_endpoint THEN
                RETURN jsonb_build_object('success', false, 'error', format('Time is required for "%s".', v_label));
            END IF;
            v_norm_time := '';
        ELSE
            IF v_raw_time !~ '^\d{1,2}:\d{2}$' THEN
                RETURN jsonb_build_object('success', false, 'error', format('Invalid time format (HH:MM) for "%s".', v_label));
            END IF;

            v_h := split_part(v_raw_time, ':', 1)::INTEGER;
            v_m := split_part(v_raw_time, ':', 2)::INTEGER;
            IF v_h < 0 OR v_h > 23 OR v_m < 0 OR v_m > 59 THEN
                RETURN jsonb_build_object('success', false, 'error', format('Time for "%s" must be between 00:00 and 23:59.', v_label));
            END IF;

            v_norm_time := lpad(v_h::TEXT, 2, '0') || ':' || lpad(v_m::TEXT, 2, '0');
            IF v_idx = 0 THEN
                v_origin_time := v_norm_time;
            END IF;
            IF v_idx = v_len - 1 THEN
                v_dest_time := v_norm_time;
            END IF;
        END IF;

        v_clean_times := v_clean_times || jsonb_build_array(
            jsonb_build_object(
                'name', v_label,
                'stop_order', COALESCE(NULLIF(v_elem->>'stop_order', '')::INTEGER, v_idx),
                'time', v_norm_time
            )
        );
        v_idx := v_idx + 1;
    END LOOP;

    v_origin_mins := split_part(v_origin_time, ':', 1)::INTEGER * 60 + split_part(v_origin_time, ':', 2)::INTEGER;
    v_dest_mins := split_part(v_dest_time, ':', 1)::INTEGER * 60 + split_part(v_dest_time, ':', 2)::INTEGER;
    v_duration_mins := v_dest_mins - v_origin_mins;
    IF v_duration_mins <= 0 THEN
        v_duration_mins := v_duration_mins + 1440;
    END IF;

    -- Resolve target schedule if provided
    IF v_target_template_id IS NULL AND p_schedule_id IS NOT NULL THEN
        SELECT s.id, s.template_id, s.vehicle_id, s.departure_time, s.status, s.deleted_at, v.owner_id
        INTO v_schedule
        FROM public.schedules s
        JOIN public.vehicles v ON v.id = s.vehicle_id
        WHERE s.id = p_schedule_id
        FOR UPDATE OF s;

        IF NOT FOUND OR v_schedule.deleted_at IS NOT NULL THEN
            RETURN jsonb_build_object('success', false, 'error', 'Schedule not found.');
        END IF;

        IF v_schedule.owner_id IS DISTINCT FROM v_caller_id THEN
            RETURN jsonb_build_object('success', false, 'error', 'You can only update schedules for your own vehicles.');
        END IF;

        IF v_schedule.status NOT IN ('scheduled', 'boarding', 'paused') THEN
            RETURN jsonb_build_object('success', false, 'error', 'Cannot change times for an in-transit, completed, or cancelled run.');
        END IF;

        IF COALESCE(p_apply_to_series, true) AND v_schedule.template_id IS NOT NULL THEN
            v_target_template_id := v_schedule.template_id;
        END IF;
    END IF;

    -- Branch A: Update recurring template + all its already scheduled non-finalized runs
    IF v_target_template_id IS NOT NULL THEN
        SELECT id, operator_id, deleted_at
        INTO v_template
        FROM public.recurring_schedule_templates
        WHERE id = v_target_template_id
        FOR UPDATE;

        IF NOT FOUND OR v_template.deleted_at IS NOT NULL THEN
            RETURN jsonb_build_object('success', false, 'error', 'Recurring template not found.');
        END IF;

        IF v_template.operator_id IS DISTINCT FROM v_caller_id THEN
            RETURN jsonb_build_object('success', false, 'error', 'You can only update templates you own.');
        END IF;

        UPDATE public.recurring_schedule_templates
        SET departure_time = (v_origin_time || ':00')::TIME,
            estimated_duration_mins = v_duration_mins,
            station_times = v_clean_times,
            updated_at = now()
        WHERE id = v_target_template_id
          AND operator_id = v_caller_id;

        v_updated_template := true;

        -- Preserve each already-scheduled run's own IST calendar date and shift its clock time to the new origin time.
        UPDATE public.schedules s
        SET departure_time = (((s.departure_time AT TIME ZONE 'Asia/Kolkata')::DATE)::TEXT || ' ' || v_origin_time || ':00')::TIMESTAMP AT TIME ZONE 'Asia/Kolkata',
            arrival_time = ((((s.departure_time AT TIME ZONE 'Asia/Kolkata')::DATE)::TEXT || ' ' || v_origin_time || ':00')::TIMESTAMP AT TIME ZONE 'Asia/Kolkata')
                + make_interval(mins => v_duration_mins),
            station_times = v_clean_times,
            updated_at = now()
        WHERE s.template_id = v_target_template_id
          AND s.deleted_at IS NULL
          AND s.status IN ('scheduled', 'boarding', 'paused')
          AND EXISTS (
              SELECT 1 FROM public.vehicles v
              WHERE v.id = s.vehicle_id
                AND v.owner_id = v_caller_id
          );

        GET DIAGNOSTICS v_updated_runs = ROW_COUNT;

        RETURN jsonb_build_object(
            'success', true,
            'updated_template', v_updated_template,
            'updated_runs', v_updated_runs,
            'message', format(
                'Schedule times updated to %s — %s (%s already scheduled run%s updated).',
                v_origin_time,
                v_dest_time,
                v_updated_runs,
                CASE WHEN v_updated_runs = 1 THEN '' ELSE 's' END
            )
        );
    END IF;

    -- Branch B: Update a single schedule run only
    UPDATE public.schedules
    SET departure_time = (((v_schedule.departure_time AT TIME ZONE 'Asia/Kolkata')::DATE)::TEXT || ' ' || v_origin_time || ':00')::TIMESTAMP AT TIME ZONE 'Asia/Kolkata',
        arrival_time = ((((v_schedule.departure_time AT TIME ZONE 'Asia/Kolkata')::DATE)::TEXT || ' ' || v_origin_time || ':00')::TIMESTAMP AT TIME ZONE 'Asia/Kolkata')
            + make_interval(mins => v_duration_mins),
        station_times = v_clean_times,
        updated_at = now()
    WHERE id = v_schedule.id;

    GET DIAGNOSTICS v_updated_runs = ROW_COUNT;

    RETURN jsonb_build_object(
        'success', true,
        'updated_template', false,
        'updated_runs', v_updated_runs,
        'message', format('Departure times updated to %s — %s.', v_origin_time, v_dest_time)
    );
EXCEPTION
    WHEN unique_violation THEN
        RETURN jsonb_build_object(
            'success', false,
            'error', format('Another schedule for this bus and route already exists at %s. Please pick a different time.', COALESCE(v_origin_time, 'that time'))
        );
END;
$$;

REVOKE ALL ON FUNCTION public.operator_update_schedule_times(UUID, UUID, JSONB, BOOLEAN) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.operator_update_schedule_times(UUID, UUID, JSONB, BOOLEAN) TO authenticated;

COMMIT;
