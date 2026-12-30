-- Migration: 20261230000006_faqs.sql
-- Description: Create public.faqs table managed exclusively by the 'server' role,
--              enable RLS (public reads active FAQs; server manages all), and seed
--              the 3 existing homepage FAQs so the server can edit or delete them.

BEGIN;

CREATE TABLE IF NOT EXISTS public.faqs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    question TEXT NOT NULL CHECK (char_length(btrim(question)) BETWEEN 3 AND 300),
    answer TEXT NOT NULL CHECK (char_length(btrim(answer)) BETWEEN 3 AND 2000),
    display_order INTEGER NOT NULL DEFAULT 0,
    is_active BOOLEAN NOT NULL DEFAULT true,
    created_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_faqs_active_order
    ON public.faqs (display_order ASC, created_at ASC)
    WHERE is_active = true;

DROP TRIGGER IF EXISTS trg_faqs_updated_at ON public.faqs;
CREATE TRIGGER trg_faqs_updated_at
    BEFORE UPDATE ON public.faqs
    FOR EACH ROW
    EXECUTE FUNCTION public.set_current_timestamp_updated_at();

ALTER TABLE public.faqs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Public read active faqs" ON public.faqs;
CREATE POLICY "Public read active faqs"
    ON public.faqs
    FOR SELECT TO anon, authenticated
    USING (
        is_active = true
        OR (auth.uid() IS NOT NULL AND public.get_current_user_role() = 'server')
    );

DROP POLICY IF EXISTS "Servers manage faqs" ON public.faqs;
CREATE POLICY "Servers manage faqs"
    ON public.faqs
    FOR ALL TO authenticated
    USING (public.get_current_user_role() = 'server')
    WITH CHECK (public.get_current_user_role() = 'server');

GRANT SELECT ON public.faqs TO anon, authenticated;
GRANT INSERT, UPDATE, DELETE ON public.faqs TO authenticated;

-- Seed the 3 existing homepage FAQs idempotently so the server can edit them immediately
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM public.faqs) THEN
        INSERT INTO public.faqs (question, answer, display_order, is_active) VALUES
        (
            'What is Pather Saathi?',
            'Pather Saathi is the premier ultra-local fleet booking platform connecting the regions of Sribhumi, Silchar, and Hailakandi in Barak Valley, Assam. We provide secure online seat booking and whole vehicle chartering with verified operators to ensure safe and reliable journeys.',
            1,
            true
        ),
        (
            'How do I book a bus in Barak Valley?',
            'To book a bus in Barak Valley through Pather Saathi, simply create a free account, select your pickup and destination locations, choose your travel date, and confirm your seat. Your booking will be instantly sent to the operator for final confirmation.',
            2,
            true
        ),
        (
            'Can I charter a whole vehicle in Silchar or Sribhumi?',
            'Yes, Pather Saathi allows you to easily request whole vehicle charters in Silchar, Sribhumi, and Hailakandi. Navigate to the Charter section on our homepage, select your travel dates, and submit a request to our verified local fleet operators.',
            3,
            true
        );
    END IF;
END $$;

NOTIFY pgrst, 'reload schema';

COMMIT;
