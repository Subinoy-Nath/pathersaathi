-- Migration: 20261221000005_upcoming_whole_vehicle_reservations.sql
-- Description: Privacy-safe bulk RPC returning all upcoming (date, vehicle_id) whole-bus
--              reservations from p_from_date onward so the homepage can check availability
--              instantaneously (0ms) on date changes without per-click Server Action hops.

BEGIN;

CREATE OR REPLACE FUNCTION public.get_upcoming_reserved_whole_vehicles(p_from_date DATE)
RETURNS TABLE (
    travel_date DATE,
    vehicle_id UUID
)
LANGUAGE sql
SECURITY DEFINER
STABLE
SET search_path = public
AS $$
    SELECT DISTINCT b.travel_date, bv.vehicle_id
    FROM public.booking_vehicles bv
    JOIN public.bookings b ON b.id = bv.booking_id
    WHERE b.booking_type = 'whole_vehicle'
      AND b.travel_date >= p_from_date
      AND b.deleted_at IS NULL
      AND bv.deleted_at IS NULL
      AND b.status IN ('pending', 'approved', 'completed')
    ORDER BY b.travel_date, bv.vehicle_id;
$$;

REVOKE ALL ON FUNCTION public.get_upcoming_reserved_whole_vehicles(DATE) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_upcoming_reserved_whole_vehicles(DATE) TO anon, authenticated;

COMMIT;
