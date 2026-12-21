-- Migration: 20261221000007_purge_old_bookings_1month.sql
-- Description: Automatically remove (soft-delete) bookings once more than 1 month has passed
--              since their booked travel_date (in Asia/Kolkata IST), release any lingering
--              seat locks, run once immediately, and schedule a nightly pg_cron job.

BEGIN;

CREATE OR REPLACE FUNCTION public.purge_old_bookings_1month()
RETURNS INT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = 'public'
AS $$
DECLARE
    v_cutoff_date DATE := ((now() AT TIME ZONE 'Asia/Kolkata')::DATE - INTERVAL '1 month')::DATE;
    v_expired_ids UUID[];
    v_count INT := 0;
BEGIN
    SELECT ARRAY_AGG(id)
      INTO v_expired_ids
    FROM public.bookings
    WHERE deleted_at IS NULL
      AND travel_date < v_cutoff_date;

    IF v_expired_ids IS NULL OR array_length(v_expired_ids, 1) IS NULL THEN
        RETURN 0;
    END IF;

    -- Soft-delete expired bookings so they are removed from all customer/operator views
    UPDATE public.bookings
    SET deleted_at = now(),
        updated_at = now()
    WHERE id = ANY(v_expired_ids)
      AND deleted_at IS NULL;

    GET DIAGNOSTICS v_count = ROW_COUNT;

    -- Soft-delete linked whole-vehicle mappings
    UPDATE public.booking_vehicles
    SET deleted_at = now(),
        updated_at = now()
    WHERE booking_id = ANY(v_expired_ids)
      AND deleted_at IS NULL;

    -- Release any lingering active seat locks for removed bookings
    UPDATE public.booking_seats
    SET status = 'released',
        released_at = now()
    WHERE booking_id = ANY(v_expired_ids)
      AND status = 'active';

    RETURN v_count;
END;
$$;

REVOKE ALL ON FUNCTION public.purge_old_bookings_1month() FROM PUBLIC, anon, authenticated;

-- Run once immediately to clear any bookings already past 1 month
SELECT public.purge_old_bookings_1month();

-- Schedule daily cleanup at 20:30 UTC (02:00 AM IST) if pg_cron is enabled
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
        BEGIN
            PERFORM cron.unschedule('purge-old-bookings-daily');
        EXCEPTION WHEN OTHERS THEN END;

        PERFORM cron.schedule(
            'purge-old-bookings-daily',
            '30 20 * * *',
            'SELECT public.purge_old_bookings_1month();'
        );
    END IF;
END $$;

COMMIT;
