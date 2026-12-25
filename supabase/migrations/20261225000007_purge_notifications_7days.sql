-- Migration: 20261225000007_purge_notifications_7days.sql
-- Description: Automatically purge server_notifications older than 7 days (or past expires_at),
--              run immediately once, schedule a nightly pg_cron job, and update the pause/cancel
--              passenger notification trigger expiry to 7 days.

BEGIN;

CREATE OR REPLACE FUNCTION public.purge_old_notifications_7days()
RETURNS INT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = 'public'
AS $$
DECLARE
    v_count INT := 0;
BEGIN
    DELETE FROM public.server_notifications
    WHERE created_at < now() - INTERVAL '7 days'
       OR (expires_at IS NOT NULL AND expires_at < now());

    GET DIAGNOSTICS v_count = ROW_COUNT;
    RETURN v_count;
END;
$$;

REVOKE ALL ON FUNCTION public.purge_old_notifications_7days() FROM PUBLIC, anon, authenticated;

-- Run once immediately to remove any expired / older than 7 days notifications
SELECT public.purge_old_notifications_7days();

-- Schedule daily cleanup at 20:30 UTC (02:00 AM IST) if pg_cron is enabled
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
        BEGIN
            PERFORM cron.unschedule('purge-old-notifications-7days');
        EXCEPTION WHEN OTHERS THEN END;

        PERFORM cron.schedule(
            'purge-old-notifications-7days',
            '30 20 * * *',
            'SELECT public.purge_old_notifications_7days();'
        );
    END IF;
END $$;

-- Update automatic pause/cancel passenger notification trigger to expire after 7 days
CREATE OR REPLACE FUNCTION public.notify_passengers_on_schedule_disruption()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_became_paused BOOLEAN := false;
    v_became_cancelled BOOLEAN := false;
    v_bus_name TEXT;
    v_origin_name TEXT;
    v_dest_name TEXT;
    v_dep_label TEXT;
    v_reason TEXT;
    v_title TEXT;
    v_severity TEXT;
    v_action_word TEXT;
    v_booking RECORD;
    v_message TEXT;
BEGIN
    v_became_paused := (
        NEW.status = 'paused'
        AND OLD.status IS DISTINCT FROM 'paused'
        AND NEW.deleted_at IS NULL
    );

    v_became_cancelled := (
        (
            (NEW.status = 'cancelled' AND OLD.status IS DISTINCT FROM 'cancelled')
            OR (NEW.deleted_at IS NOT NULL AND OLD.deleted_at IS NULL)
        )
        AND OLD.status IS DISTINCT FROM 'cancelled'
        AND OLD.deleted_at IS NULL
    );

    IF NOT v_became_paused AND NOT v_became_cancelled THEN
        RETURN NEW;
    END IF;

    SELECT COALESCE(v.name, 'Scheduled Bus')
    INTO v_bus_name
    FROM public.vehicles v
    WHERE v.id = NEW.vehicle_id;

    SELECT
        COALESCE(o.name, 'Origin'),
        COALESCE(d.name, 'Destination')
    INTO v_origin_name, v_dest_name
    FROM public.routes r
    LEFT JOIN public.locations o ON o.id = r.origin_id
    LEFT JOIN public.locations d ON d.id = r.destination_id
    WHERE r.id = NEW.route_id;

    v_bus_name := COALESCE(v_bus_name, 'Scheduled Bus');
    v_origin_name := COALESCE(v_origin_name, 'Origin');
    v_dest_name := COALESCE(v_dest_name, 'Destination');

    v_dep_label := to_char(NEW.departure_time AT TIME ZONE 'Asia/Kolkata', 'DD Mon, HH12:MI AM');

    IF v_became_cancelled THEN
        v_action_word := 'cancelled';
        v_severity := 'critical';
        v_reason := COALESCE(NULLIF(btrim(NEW.pause_reason), ''), 'Cancelled by operator');
        v_title := left(format('Bus Cancelled: %s → %s (%s)', v_origin_name, v_dest_name, v_dep_label), 100);
    ELSE
        v_action_word := 'paused';
        v_severity := 'warning';
        v_reason := COALESCE(NULLIF(btrim(NEW.pause_reason), ''), 'Temporarily paused by operator');
        v_title := left(format('Bus Paused: %s → %s (%s)', v_origin_name, v_dest_name, v_dep_label), 100);
    END IF;

    FOR v_booking IN
        SELECT b.customer_id, b.booking_reference
        FROM public.bookings b
        WHERE b.schedule_id = NEW.id
          AND b.deleted_at IS NULL
          AND b.status IN ('pending', 'approved')
          AND b.customer_id IS NOT NULL
    LOOP
        v_message := left(
            format(
                'Your booked bus (%s, Ref: %s) has been %s. Reason: %s. Your refund will be processed within 3 to 7 working days.',
                v_bus_name,
                COALESCE(v_booking.booking_reference, 'N/A'),
                v_action_word,
                v_reason
            ),
            500
        );

        INSERT INTO public.server_notifications (
            title,
            message,
            severity,
            target_role,
            recipient_user_id,
            link_url,
            is_active,
            expires_at
        )
        VALUES (
            v_title,
            v_message,
            v_severity,
            'customer',
            v_booking.customer_id,
            '/bookings',
            true,
            now() + INTERVAL '7 days'
        );
    END LOOP;

    RETURN NEW;
END;
$$;

COMMIT;
