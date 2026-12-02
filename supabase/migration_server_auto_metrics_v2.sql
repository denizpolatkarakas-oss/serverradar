-- ============================================================================
-- ServerRadar – Yeni Sunucular İçin 24 Saatlik Otomatik Oy ve Gösterim Sistemi
-- (Supabase / PostgreSQL Idempotent Migration V2)
--
-- Özellikler:
-- 1. servers tablosuna auto_boost_stage, auto_votes, auto_views sütunlarını ekler.
-- 2. Mevcut tüm sunucuları (auto_boost_stage = -1) işaretleyerek mevcut oy ve
--    gösterim verilerini korur ve yeni otomatik rampaya dahil etmez.
-- 3. Eşzamanlı Cloudflare Worker / API isteklerinde aynı aşamanın iki kez
--    çalışmasını önleyen atomik PostgreSQL RPC fonksiyonunu oluşturur.
-- ============================================================================

BEGIN;

CREATE TABLE IF NOT EXISTS public.schema_migrations (
  key TEXT PRIMARY KEY,
  applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.servers
  ADD COLUMN IF NOT EXISTS auto_boost_stage INT NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS auto_votes INT NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS auto_views INT NOT NULL DEFAULT 0;

CREATE INDEX IF NOT EXISTS idx_servers_auto_boost
  ON public.servers (auto_boost_stage, created_at)
  WHERE auto_boost_stage >= 0 AND auto_boost_stage < 5;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.schema_migrations WHERE key = 'server_auto_metrics_v2'
  ) THEN
    UPDATE public.servers
       SET auto_boost_stage = -1
     WHERE auto_boost_stage = 0;

    INSERT INTO public.schema_migrations (key)
    VALUES ('server_auto_metrics_v2')
    ON CONFLICT (key) DO NOTHING;
  END IF;
END $$;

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
   RETURNING s.id, s.auto_boost_stage, s.auto_votes, s.auto_views, s.votes, s.detail_views;
END;
$$;

COMMIT;

NOTIFY pgrst, 'reload schema';
