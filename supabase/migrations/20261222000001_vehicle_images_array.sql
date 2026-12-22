-- Migration: 20261222000001_vehicle_images_array.sql
-- Description: Support multiple public photos per bus via vehicles.image_urls TEXT[].
--              Backfills existing image_url values and keeps image_url synced as the cover photo.

BEGIN;

ALTER TABLE public.vehicles
    ADD COLUMN IF NOT EXISTS image_urls TEXT[] NOT NULL DEFAULT '{}'::text[];

-- Backfill existing single cover photo into image_urls
UPDATE public.vehicles
SET image_urls = ARRAY[image_url]
WHERE image_url IS NOT NULL
  AND btrim(image_url) <> ''
  AND cardinality(image_urls) = 0;

-- Guard against excessive array size (max 10 photos per bus)
ALTER TABLE public.vehicles
    DROP CONSTRAINT IF EXISTS vehicles_image_urls_max_count;
ALTER TABLE public.vehicles
    ADD CONSTRAINT vehicles_image_urls_max_count
    CHECK (cardinality(image_urls) <= 10);

COMMIT;
