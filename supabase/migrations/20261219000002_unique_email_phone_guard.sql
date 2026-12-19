-- Migration: 20261219000002_unique_email_phone_guard.sql
-- Description: Normalize email/phone on public.users, enforce partial unique indexes,
--              and stop handle_new_user() from silently swallowing duplicate email/phone violations.

BEGIN;

-- 1. Normalize existing active records (trim whitespace, lowercase email)
UPDATE public.users
SET email = LOWER(TRIM(email))
WHERE email IS NOT NULL AND email <> LOWER(TRIM(email));

UPDATE public.users
SET phone_number = NULLIF(TRIM(phone_number), '')
WHERE phone_number IS NOT NULL AND phone_number <> NULLIF(TRIM(phone_number), '');

-- 2. Re-assert case-insensitive email uniqueness and phone uniqueness for active users
CREATE UNIQUE INDEX IF NOT EXISTS users_email_unique_idx
    ON public.users (LOWER(email))
    WHERE email IS NOT NULL AND deleted_at IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS users_phone_number_unique_idx
    ON public.users (phone_number)
    WHERE phone_number IS NOT NULL AND deleted_at IS NULL;

-- 3. Trigger to keep email lowercase/trimmed and phone_number trimmed on every write
CREATE OR REPLACE FUNCTION public.normalize_user_identifiers()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
    IF NEW.email IS NOT NULL THEN
        NEW.email := NULLIF(LOWER(TRIM(NEW.email)), '');
    END IF;
    IF NEW.phone_number IS NOT NULL THEN
        NEW.phone_number := NULLIF(TRIM(NEW.phone_number), '');
    END IF;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_normalize_user_identifiers ON public.users;
CREATE TRIGGER trg_normalize_user_identifiers
    BEFORE INSERT OR UPDATE OF email, phone_number ON public.users
    FOR EACH ROW
    EXECUTE FUNCTION public.normalize_user_identifiers();

-- 4. Update handle_new_user() so duplicate email or phone raises cleanly
--    instead of swallowing unique_violation and leaving an orphan auth user without a profile.
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    normalized_email text;
    normalized_phone text;
    safe_name text;
    is_owner boolean;
BEGIN
    normalized_email := NULLIF(LOWER(TRIM(new.email)), '');
    normalized_phone := NULLIF(TRIM(COALESCE(
        new.phone,
        new.raw_user_meta_data->>'phone_number',
        new.raw_user_meta_data->>'phone'
    )), '');

    safe_name := NULLIF(TRIM(COALESCE(
        new.raw_user_meta_data->>'name',
        new.raw_user_meta_data->>'full_name',
        new.raw_user_meta_data->>'user_name'
    )), '');

    IF safe_name IS NULL THEN
        IF normalized_phone IS NOT NULL AND length(normalized_phone) >= 4 THEN
            safe_name := 'Passenger ' || RIGHT(normalized_phone, 4);
        ELSIF normalized_email IS NOT NULL THEN
            safe_name := split_part(normalized_email, '@', 1);
        ELSE
            safe_name := 'Passenger';
        END IF;
    END IF;

    is_owner := (normalized_email = 'support@pathersaathi.in');

    BEGIN
        INSERT INTO public.users (
            id, name, email, phone_number, role, verification_status, created_at, updated_at
        )
        VALUES (
            new.id, safe_name, normalized_email, normalized_phone,
            CASE WHEN is_owner THEN 'operator' ELSE 'customer' END,
            CASE WHEN is_owner THEN 'verified' ELSE 'unverified' END,
            now(), now()
        )
        ON CONFLICT (id) DO UPDATE SET
            name = COALESCE(public.users.name, EXCLUDED.name),
            email = COALESCE(public.users.email, EXCLUDED.email),
            phone_number = COALESCE(public.users.phone_number, EXCLUDED.phone_number),
            role = CASE WHEN is_owner THEN 'operator' ELSE public.users.role END,
            verification_status = CASE WHEN is_owner THEN 'verified' ELSE public.users.verification_status END,
            updated_at = now();

        IF is_owner THEN
            UPDATE public.vehicles SET owner_id = new.id WHERE owner_id IS NULL;
        END IF;
    EXCEPTION
        WHEN unique_violation THEN
            RAISE EXCEPTION 'An account with this email or phone number already exists.'
                USING ERRCODE = '23505';
        WHEN OTHERS THEN
            RAISE WARNING 'CRITICAL: Failed to create public.users profile for auth UID %: %', new.id, SQLERRM;
    END;

    RETURN new;
END;
$$;

COMMIT;
