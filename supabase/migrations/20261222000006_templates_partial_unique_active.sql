-- Migration: 20261222000006_templates_partial_unique_active.sql
-- Description: Replace the full-table UNIQUE (vehicle_id, route_id, departure_time) constraint
--              on public.recurring_schedule_templates with a partial unique index
--              WHERE deleted_at IS NULL so soft-deleted templates can be re-created.

BEGIN;

ALTER TABLE public.recurring_schedule_templates
    DROP CONSTRAINT IF EXISTS templates_vehicle_route_dep_uniq;

CREATE UNIQUE INDEX IF NOT EXISTS templates_vehicle_route_dep_uniq_active
    ON public.recurring_schedule_templates (vehicle_id, route_id, departure_time)
    WHERE deleted_at IS NULL;

COMMIT;
