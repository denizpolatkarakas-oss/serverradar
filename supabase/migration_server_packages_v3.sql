-- ============================================================================
-- ServerRadar – Sunucu Paket Sistemi V3 (4 Paketten 2 Pakete Geçiş) Migration
-- ÖNE ÇIKAN (one-cikan) ve PREMIUM (premium) aktif sunucu paketleri.
-- Mevcut sunucuları, ödemeleri, kampanyaları ve hakları korur (Idempotent).
-- ============================================================================

-- 1. servers tablosuna paket kademesi ve yayın süresi sütunları ekle
ALTER TABLE public.servers
  ADD COLUMN IF NOT EXISTS package_tier TEXT NOT NULL DEFAULT 'none',
  ADD COLUMN IF NOT EXISTS package_starts_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS package_ends_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS package_campaign_id BIGINT REFERENCES public.advertising_campaigns(id) ON DELETE SET NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'servers_package_tier_check'
  ) THEN
    ALTER TABLE public.servers
      ADD CONSTRAINT servers_package_tier_check
      CHECK (package_tier IN ('none', 'featured', 'premium'));
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_servers_package_tier ON public.servers(package_tier, package_ends_at);

-- 2. advertising_campaigns tablosuna tarihsel fiyat/süre snapshot sütunları ekle
ALTER TABLE public.advertising_campaigns
  ADD COLUMN IF NOT EXISTS package_name_snapshot TEXT,
  ADD COLUMN IF NOT EXISTS price_tl_snapshot NUMERIC(10, 2),
  ADD COLUMN IF NOT EXISTS duration_days_snapshot INT;

-- 3. Eski paketleri (Standart ve Ana Sayfa Sponsorluğu) satıştan kaldır (FK geçmişi korunur)
UPDATE public.advertising_packages
SET is_active = false
WHERE slug IN ('standart', 'ana-sayfa-sponsorlugu')
   OR placement IN ('listing_highlight', 'homepage_banner');

-- 4. Yeni 2 paketin (Öne Çıkan ve Premium) varlığından ve sıralamasından emin ol
INSERT INTO public.advertising_packages (name, slug, price_tl, duration_days, placement, description, features, is_active, sort_order)
VALUES
  (
    'Öne Çıkan',
    'one-cikan',
    500,
    7,
    'featured_grid',
    'Ana sayfa Öne Çıkan Sunucular vitrininde görünürlük, rehberde öncelikli sıralama ve belirgin kart tasarımı.',
    '["Ana sayfa Öne Çıkan Sunucular bölümünde yayın","Normal sunucuların üzerinde öncelikli sıralama","Özel Öne Çıkan rozeti ve vurgulu kart çerçevesi"]'::jsonb,
    true,
    1
  ),
  (
    'Premium',
    'premium',
    1000,
    7,
    'premium_spotlight',
    'Ana sayfanın en üstündeki Premium Sunucular alanında en yüksek prestijli görünüm ve maksimum erişim.',
    '["Ana sayfanın en üstünde Premium Sunucular vitrini","Tüm sunucuların ve Öne Çıkanların üzerinde zirve sıralama","Altın çerçeveli prestijli Premium kart tasarımı ve rozet"]'::jsonb,
    true,
    2
  )
ON CONFLICT (slug) DO NOTHING;

UPDATE public.advertising_packages SET sort_order = 1 WHERE slug = 'one-cikan';
UPDATE public.advertising_packages SET sort_order = 2 WHERE slug = 'premium';

-- 5. Geçmiş kampanyalara ödeme anındaki fiyat ve süre snapshot'larını doldur
UPDATE public.advertising_campaigns c
SET
  package_name_snapshot = COALESCE(c.package_name_snapshot, p.name),
  price_tl_snapshot = COALESCE(
    c.price_tl_snapshot,
    (SELECT pay.amount_tl FROM public.payments pay WHERE pay.campaign_id = c.id ORDER BY pay.id DESC LIMIT 1),
    p.price_tl
  ),
  duration_days_snapshot = COALESCE(
    c.duration_days_snapshot,
    CASE
      WHEN c.starts_at IS NOT NULL AND c.ends_at IS NOT NULL AND c.ends_at > c.starts_at
        THEN GREATEST(1, ROUND(EXTRACT(EPOCH FROM (c.ends_at - c.starts_at)) / 86400.0)::INT)
      ELSE p.duration_days
    END,
    7
  )
FROM public.advertising_packages p
WHERE p.id = c.package_id
  AND (c.package_name_snapshot IS NULL OR c.price_tl_snapshot IS NULL OR c.duration_days_snapshot IS NULL);

-- 6. Aktif kampanya haklarını koruyarak sunucu package_tier alanlarını güncelle (tek seferlik / idempotent)
WITH ranked_active AS (
  SELECT DISTINCT ON (server_id)
    id,
    server_id,
    placement,
    starts_at,
    ends_at
  FROM public.advertising_campaigns
  WHERE status = 'active'
    AND server_id IS NOT NULL
    AND (ends_at IS NULL OR ends_at > now())
  ORDER BY
    server_id,
    CASE placement
      WHEN 'premium_spotlight' THEN 3
      WHEN 'homepage_banner' THEN 2
      WHEN 'featured_grid' THEN 1
      ELSE 0
    END DESC,
    id DESC
)
UPDATE public.servers s
SET
  package_tier = CASE
    WHEN ra.placement IN ('premium_spotlight', 'homepage_banner') THEN 'premium'
    WHEN ra.placement = 'featured_grid' THEN 'featured'
    ELSE s.package_tier
  END,
  is_featured = CASE
    WHEN ra.placement IN ('premium_spotlight', 'homepage_banner', 'featured_grid') THEN true
    ELSE s.is_featured
  END,
  is_sponsored = CASE
    WHEN ra.placement IN ('premium_spotlight', 'homepage_banner') THEN true
    WHEN ra.placement = 'featured_grid' THEN false
    ELSE s.is_sponsored
  END,
  package_starts_at = COALESCE(ra.starts_at, s.package_starts_at),
  package_ends_at = COALESCE(ra.ends_at, s.package_ends_at),
  package_campaign_id = COALESCE(s.package_campaign_id, ra.id)
FROM ranked_active ra
WHERE s.id = ra.server_id
  AND ra.placement IN ('premium_spotlight', 'homepage_banner', 'featured_grid')
  AND s.package_tier = 'none';

-- 7. Kampanyasız eski is_sponsored / is_featured sunucuları yeni kademelere aktar
UPDATE public.servers
SET
  package_tier = CASE
    WHEN is_sponsored = true THEN 'premium'
    WHEN is_featured = true THEN 'featured'
    ELSE 'none'
  END,
  is_featured = CASE WHEN is_sponsored = true OR is_featured = true THEN true ELSE false END
WHERE package_tier = 'none'
  AND (is_sponsored = true OR is_featured = true);

NOTIFY pgrst, 'reload schema';
