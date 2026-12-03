-- =============================================================================
-- ServerRadar Ad GIF Media Support Migration (Non-Destructive & Idempotent)
-- - Extends public.ad_media_assets.mime_type CHECK constraint to allow image/gif
--   alongside image/jpeg, image/png, and image/webp.
-- - Safe to run repeatedly in Supabase SQL Editor without touching existing data.
-- =============================================================================

BEGIN;

DO $$
DECLARE
  c RECORD;
BEGIN
  IF to_regclass('public.ad_media_assets') IS NULL THEN
    RAISE NOTICE 'public.ad_media_assets table does not exist yet; skipping.';
    RETURN;
  END IF;

  FOR c IN
    SELECT conname
    FROM pg_constraint
    WHERE conrelid = 'public.ad_media_assets'::regclass
      AND contype = 'c'
      AND pg_get_constraintdef(oid) LIKE '%mime_type%'
  LOOP
    EXECUTE format('ALTER TABLE public.ad_media_assets DROP CONSTRAINT IF EXISTS %I', c.conname);
  END LOOP;

  ALTER TABLE public.ad_media_assets
    ADD CONSTRAINT ad_media_assets_mime_type_check
    CHECK (mime_type IN ('image/jpeg', 'image/png', 'image/webp', 'image/gif'));
END $$;

COMMIT;
