-- Migration: 20261225000006_notify_passengers_on_schedule_pause_cancel.sql
-- Description: Support per-user notifications via server_notifications.recipient_user_id and
--              automatically notify every passenger with an active seat booking when a
--              scheduled bus is paused or cancelled, including the reason and the 3 to 7
--              working days refund notice.

BEGIN;

-- 1. Add optional recipient_user_id for private per-passenger notifications
ALTER TABLE public.server_notifications
    ADD COLUMN IF NOT EXISTS recipient_user_id UUID REFERENCES public.users(id) ON DELETE CASCADE;

CREATE INDEX IF NOT EXISTS idx_server_notifications_recipient
    ON public.server_notifications (recipient_user_id, created_at DESC)
    WHERE is_active = true AND recipient_user_id IS NOT NULL;

-- 2. Scope SELECT RLS so private notifications are ONLY visible to their recipient
DROP POLICY IF EXISTS "Public read active server notifications" ON public.server_notifications;
CREATE POLICY "Public read active server notifications"
    ON public.server_notifications
    FOR SELECT TO anon, authenticated
    USING (
        is_active = true
        AND (expires_at IS NULL OR expires_at > now())
        AND (
            (recipient_user_id IS NOT NULL AND auth.uid() = recipient_user_id)
            OR (
                recipient_user_id IS NULL
                AND (
                    target_role = 'all'
                    OR (auth.uid() IS NOT NULL AND public.get_current_user_role() = target_role)
                    OR (auth.uid() IS NOT NULL AND public.get_current_user_role() = 'server')
                )
            )
        )
    );

-- 3. Trigger function to automatically notify all passengers who booked seats on a paused/cancelled schedule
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

    -- Fetch bus and route names once per schedule update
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
            now() + interval '14 days'
        );
    END LOOP;

    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_notify_passengers_on_schedule_disruption ON public.schedules;
CREATE TRIGGER trg_notify_passengers_on_schedule_disruption
    AFTER UPDATE OF status, deleted_at ON public.schedules
    FOR EACH ROW
    EXECUTE FUNCTION public.notify_passengers_on_schedule_disruption();

COMMIT;
