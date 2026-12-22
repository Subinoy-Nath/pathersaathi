-- Migration: 20261222000005_routes_partial_unique_active.sql
-- Description: Replace the full-table UNIQUE (origin_id, destination_id) constraint on public.routes
--              with a partial unique index WHERE deleted_at IS NULL so soft-deleted routes can be
--              re-created without hitting duplicate key errors (matching schedules).

BEGIN;

ALTER TABLE public.routes
    DROP CONSTRAINT IF EXISTS routes_origin_destination_unique;

CREATE UNIQUE INDEX IF NOT EXISTS routes_origin_destination_unique_active
    ON public.routes (origin_id, destination_id)
    WHERE deleted_at IS NULL;

COMMIT;
