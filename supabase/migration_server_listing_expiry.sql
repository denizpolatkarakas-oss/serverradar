-- ============================================================================
-- ServerRadar – 14 Günlük Otomatik Sunucu Yayın Süresi ve Süresi Dolanlar
-- (Supabase / PostgreSQL Idempotent Migration)
--
-- Özellikler:
-- 1. servers tablosuna listing_status, published_at, listing_starts_at,
--    listing_ends_at ve expired_at sütunlarını ekler.
-- 2. Mevcut yayındaki sunuculara geriye dönük bitiş tarihi atanmaz
--    (listing_ends_at = NULL kalır, listing_status = 'active' korunur),
--    böylece mevcut sunucular otomatik kaldırılmaz.
-- 3. Süresi dolacak sunucuların hızlı sorgulanması için kısmi indeksler ekler.
-- ============================================================================

BEGIN;

CREATE TABLE IF NOT EXISTS public.schema_migrations (
  key TEXT PRIMARY KEY,
  applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.servers
  ADD COLUMN IF NOT EXISTS listing_status TEXT NOT NULL DEFAULT 'active',
  ADD COLUMN IF NOT EXISTS published_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS listing_starts_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS listing_ends_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS expired_at TIMESTAMPTZ;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'servers_listing_status_check'
      AND conrelid = 'public.servers'::regclass
  ) THEN
    ALTER TABLE public.servers
      ADD CONSTRAINT servers_listing_status_check
      CHECK (listing_status IN ('active', 'expired'));
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_servers_listing_expiry
  ON public.servers (listing_status, listing_ends_at)
  WHERE listing_status = 'active' AND listing_ends_at IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_servers_expired_at
  ON public.servers (expired_at DESC)
  WHERE listing_status = 'expired';

DROP POLICY IF EXISTS "public_read_servers" ON public.servers;
CREATE POLICY "public_read_servers" ON public.servers
  FOR SELECT USING (listing_status = 'active');

INSERT INTO public.schema_migrations (key)
VALUES ('server_listing_expiry_v1')
ON CONFLICT (key) DO NOTHING;

CREATE OR REPLACE FUNCTION public.apply_server_auto_boost_stage(
  p_server_id BIGINT,
  p_expected_stage INT,
  p_next_stage INT,
  p_next_auto_votes INT,
  p_next_auto_views INT
)
RETURNS TABLE (
  id BIGINT,
  auto_boost_stage INT,
  auto_votes INT,
  auto_views INT,
  votes INT,
  detail_views INT
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  RETURN QUERY
  UPDATE public.servers AS s
     SET auto_boost_stage = p_next_stage,
         auto_votes = GREATEST(COALESCE(s.auto_votes, 0), p_next_auto_votes),
         auto_views = GREATEST(COALESCE(s.auto_views, 0), p_next_auto_views),
         votes = COALESCE(s.votes, 0) + GREATEST(0, GREATEST(COALESCE(s.auto_votes, 0), p_next_auto_votes) - COALESCE(s.auto_votes, 0)),
         detail_views = COALESCE(s.detail_views, 0) + GREATEST(0, GREATEST(COALESCE(s.auto_views, 0), p_next_auto_views) - COALESCE(s.auto_views, 0))
   WHERE s.id = p_server_id
     AND s.auto_boost_stage = p_expected_stage
     AND COALESCE(s.listing_status, 'active') = 'active'
     AND (s.listing_ends_at IS NULL OR s.listing_ends_at > now())
   RETURNING s.id, s.auto_boost_stage, s.auto_votes, s.auto_views, s.votes, s.detail_views;
END;
$$;

COMMIT;

NOTIFY pgrst, 'reload schema';
