-- Migration: 20261225000005_server_notifications.sql
-- Description: Create server_notifications table for live navbar notifications pushed by the
--              'server' admin role, with RLS audience scoping and Realtime publication.

BEGIN;

CREATE TABLE IF NOT EXISTS public.server_notifications (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    title TEXT NOT NULL CHECK (char_length(btrim(title)) BETWEEN 2 AND 100),
    message TEXT NOT NULL CHECK (char_length(btrim(message)) BETWEEN 2 AND 500),
    severity TEXT NOT NULL DEFAULT 'info' CHECK (severity IN ('info', 'warning', 'critical', 'success')),
    target_role TEXT NOT NULL DEFAULT 'all' CHECK (target_role IN ('all', 'customer', 'operator', 'driver')),
    link_url TEXT CHECK (link_url IS NULL OR (link_url LIKE '/%' AND link_url NOT LIKE '//%')),
    created_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
    is_active BOOLEAN NOT NULL DEFAULT true,
    expires_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_server_notifications_active_created
    ON public.server_notifications (created_at DESC)
    WHERE is_active = true;

ALTER TABLE public.server_notifications ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Public read active server notifications" ON public.server_notifications;
CREATE POLICY "Public read active server notifications"
    ON public.server_notifications
    FOR SELECT TO anon, authenticated
    USING (
        is_active = true
        AND (expires_at IS NULL OR expires_at > now())
        AND (
            target_role = 'all'
            OR (auth.uid() IS NOT NULL AND public.get_current_user_role() = target_role)
            OR (auth.uid() IS NOT NULL AND public.get_current_user_role() = 'server')
        )
    );

DROP POLICY IF EXISTS "Servers manage server notifications" ON public.server_notifications;
CREATE POLICY "Servers manage server notifications"
    ON public.server_notifications
    FOR ALL TO authenticated
    USING (public.get_current_user_role() = 'server')
    WITH CHECK (public.get_current_user_role() = 'server');

-- Enable Realtime on server_notifications
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_publication_tables
        WHERE pubname = 'supabase_realtime' AND tablename = 'server_notifications'
    ) THEN
        ALTER PUBLICATION supabase_realtime ADD TABLE public.server_notifications;
    END IF;
END $$;

COMMIT;
