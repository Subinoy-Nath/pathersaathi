-- Migration: 20261221000002_vehicle_images_bucket.sql
-- Description: Create public-read 'vehicle-images' storage bucket (max 2MB; JPG, PNG, WebP)
--              so operators can upload and update photos for their own buses.

BEGIN;

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
    'vehicle-images',
    'vehicle-images',
    true,
    2097152, -- 2 MB
    ARRAY['image/jpeg', 'image/png', 'image/webp']
)
ON CONFLICT (id) DO UPDATE SET
    public = true,
    file_size_limit = 2097152,
    allowed_mime_types = ARRAY['image/jpeg', 'image/png', 'image/webp'];

-- Anyone can view bus photos
DROP POLICY IF EXISTS "Public read vehicle images" ON storage.objects;
CREATE POLICY "Public read vehicle images"
    ON storage.objects FOR SELECT
    TO anon, authenticated
    USING (bucket_id = 'vehicle-images');

-- Operators can upload photos into their own folder (<user_id>/...)
DROP POLICY IF EXISTS "Operators can upload own vehicle images" ON storage.objects;
CREATE POLICY "Operators can upload own vehicle images"
    ON storage.objects FOR INSERT
    TO authenticated
    WITH CHECK (
        bucket_id = 'vehicle-images'
        AND public.get_current_user_role() = 'operator'
        AND (storage.foldername(name))[1] = auth.uid()::text
    );

-- Operators can update/replace their own vehicle photos
DROP POLICY IF EXISTS "Operators can update own vehicle images" ON storage.objects;
CREATE POLICY "Operators can update own vehicle images"
    ON storage.objects FOR UPDATE
    TO authenticated
    USING (
        bucket_id = 'vehicle-images'
        AND public.get_current_user_role() = 'operator'
        AND (storage.foldername(name))[1] = auth.uid()::text
    );

-- Operators can delete their own vehicle photos
DROP POLICY IF EXISTS "Operators can delete own vehicle images" ON storage.objects;
CREATE POLICY "Operators can delete own vehicle images"
    ON storage.objects FOR DELETE
    TO authenticated
    USING (
        bucket_id = 'vehicle-images'
        AND public.get_current_user_role() = 'operator'
        AND (storage.foldername(name))[1] = auth.uid()::text
    );

COMMIT;
