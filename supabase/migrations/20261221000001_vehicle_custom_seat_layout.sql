-- Migration: 20261221000001_vehicle_custom_seat_layout.sql
-- Description: Allow operators to customize each bus's seat layout (door placement,
--              driver seat side, and row-by-row integer seat arrangement).

BEGIN;

ALTER TABLE public.vehicles
    ADD COLUMN IF NOT EXISTS seat_layout JSONB;

COMMENT ON COLUMN public.vehicles.seat_layout IS
    'Optional custom bus seat layout JSON (version, door_position, driver_position, rows with integer seat numbers). When NULL, default 2x2 + 5-seat rear layout is generated from capacity_seats.';

COMMIT;
