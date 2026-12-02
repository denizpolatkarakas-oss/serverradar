-- ============================================================================
-- ServerRadar – 7 Bağımsız Reklam Alanı, Çoklu Alan Siparişi ve İstatistik Migration (V4)
-- Mevcut verileri, sunucu paketlerini, canlı desteği ve Discovery tablolarını korur.
-- Supabase Dashboard -> SQL Editor içinde güvenle tekrar çalıştırılabilir (Idempotent).
-- ============================================================================

-- 1. ad_placements tablosuna 7 bağımsız alan yönetim sütunlarını ekle
ALTER TABLE public.ad_placements
  ADD COLUMN IF NOT EXISTS area_key TEXT,
  ADD COLUMN IF NOT EXISTS area_is_active BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS is_for_sale BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS daily_price_tl NUMERIC(10,2) NOT NULL DEFAULT 250,
  ADD COLUMN IF NOT EXISTS weekly_price_tl NUMERIC(10,2) NOT NULL DEFAULT 1200,
  ADD COLUMN IF NOT EXISTS monthly_price_tl NUMERIC(10,2) NOT NULL DEFAULT 4000,
  ADD COLUMN IF NOT EXISTS max_concurrent_ads INT NOT NULL DEFAULT 3,
  ADD COLUMN IF NOT EXISTS description TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS dimensions_text TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS supported_ratios TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS display_order INT NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS order_item_id BIGINT;

-- Yeni canonical alan satırlarını ekle (center_area, in_list, above_footer)
INSERT INTO public.ad_placements (
  slot_key, area_key, name, device_type, is_active, area_is_active, is_for_sale,
  daily_price_tl, weekly_price_tl, monthly_price_tl, max_concurrent_ads,
  description, dimensions_text, supported_ratios, display_order, status, popup_cooldown_hours
) VALUES
  (
    'center_area', 'center_area', 'Orta Alan Reklamı', 'desktop', false, true, true,
    400, 2000, 6800, 5,
    'Ana sayfanın orta bölümünde sunucu vitrinlerinin arasında yer alan geniş ve dönüşümlü reklam alanı.',
    '1280×540 px', '16:9 · 21:9 Geniş Afiş', 5, 'inactive', 12
  ),
  (
    'in_list', 'in_list', 'Liste İçi Reklam', 'desktop', false, true, true,
    200, 1000, 3500, 3,
    'Sunucu listelerinin ve rehber kartlarının arasında akışı bozmadan yer alan yatay sunucu tarzı reklam.',
    '1200×220 px', '5:1 · 16:3 Yatay Liste Kartı', 6, 'inactive', 12
  ),
  (
    'above_footer', 'above_footer', 'Footer Üstü Reklamı', 'desktop', false, true, true,
    220, 1100, 3800, 3,
    'Sayfanın en altındaki footer bölümünün hemen üzerinde yer alan tam genişlikte yatay kapanış bannerı.',
    '1280×200 px', '6:1 · 16:3 Geniş Yatay Banner', 7, 'inactive', 12
  )
ON CONFLICT (slot_key) DO NOTHING;

-- Mevcut yerleşim satırlarına canonical area_key ve varsayılan fiyat/ölçü bilgilerini backfill et (sadece area_key boşsa)
UPDATE public.ad_placements
SET
  area_key = 'top_banner',
  name = COALESCE(NULLIF(name, ''), 'Üst Banner Reklamı'),
  daily_price_tl = CASE WHEN daily_price_tl = 250 THEN 350 ELSE daily_price_tl END,
  weekly_price_tl = CASE WHEN weekly_price_tl = 1200 THEN 1750 ELSE weekly_price_tl END,
  monthly_price_tl = CASE WHEN monthly_price_tl = 4000 THEN 6000 ELSE monthly_price_tl END,
  description = CASE WHEN description = '' THEN 'Ana sayfada header ve navigasyon menüsünün hemen altında yer alan geniş yatay reklam alanı.' ELSE description END,
  dimensions_text = CASE WHEN dimensions_text = '' THEN '1200×180 px' ELSE dimensions_text END,
  supported_ratios = CASE WHEN supported_ratios = '' THEN '21:4 · 6:1 Yatay Banner' ELSE supported_ratios END,
  display_order = CASE WHEN display_order = 0 THEN 1 ELSE display_order END
WHERE slot_key = 'desktop_top' AND area_key IS NULL;

UPDATE public.ad_placements
SET
  area_key = 'left_sidebar',
  name = COALESCE(NULLIF(name, ''), 'Sol Sidebar Reklamı'),
  daily_price_tl = CASE WHEN daily_price_tl = 250 THEN 250 ELSE daily_price_tl END,
  weekly_price_tl = CASE WHEN weekly_price_tl = 1200 THEN 1250 ELSE weekly_price_tl END,
  monthly_price_tl = CASE WHEN monthly_price_tl = 4000 THEN 4200 ELSE monthly_price_tl END,
  description = CASE WHEN description = '' THEN 'Ana sayfanın sol dikey sütununda sabitlenen vitrin alanı; mobilde uyumlu vitrin olarak gösterilir.' ELSE description END,
  dimensions_text = CASE WHEN dimensions_text = '' THEN '240×680 px' ELSE dimensions_text END,
  supported_ratios = CASE WHEN supported_ratios = '' THEN '1:3 · 9:16 Dikey Skyscraper' ELSE supported_ratios END,
  display_order = CASE WHEN display_order = 0 THEN 2 ELSE display_order END
WHERE slot_key = 'desktop_left' AND area_key IS NULL;

UPDATE public.ad_placements
SET
  area_key = 'right_sidebar',
  name = COALESCE(NULLIF(name, ''), 'Sağ Sidebar Reklamı'),
  daily_price_tl = CASE WHEN daily_price_tl = 250 THEN 250 ELSE daily_price_tl END,
  weekly_price_tl = CASE WHEN weekly_price_tl = 1200 THEN 1250 ELSE weekly_price_tl END,
  monthly_price_tl = CASE WHEN monthly_price_tl = 4000 THEN 4200 ELSE monthly_price_tl END,
  description = CASE WHEN description = '' THEN 'Ana sayfanın sağ dikey sütununda sabitlenen vitrin alanı; mobilde uyumlu vitrin olarak gösterilir.' ELSE description END,
  dimensions_text = CASE WHEN dimensions_text = '' THEN '240×680 px' ELSE dimensions_text END,
  supported_ratios = CASE WHEN supported_ratios = '' THEN '1:3 · 9:16 Dikey Skyscraper' ELSE supported_ratios END,
  display_order = CASE WHEN display_order = 0 THEN 3 ELSE display_order END
WHERE slot_key = 'desktop_right' AND area_key IS NULL;

UPDATE public.ad_placements
SET
  area_key = 'entry_popup',
  name = COALESCE(NULLIF(name, ''), 'Giriş Popup Reklamı'),
  daily_price_tl = CASE WHEN daily_price_tl = 250 THEN 300 ELSE daily_price_tl END,
  weekly_price_tl = CASE WHEN weekly_price_tl = 1200 THEN 1500 ELSE weekly_price_tl END,
  monthly_price_tl = CASE WHEN monthly_price_tl = 4000 THEN 5000 ELSE monthly_price_tl END,
  max_concurrent_ads = CASE WHEN max_concurrent_ads = 3 THEN 2 ELSE max_concurrent_ads END,
  description = CASE WHEN description = '' THEN 'Kullanıcı siteye giriş yaptığında merkezde açılan büyük görsel popup penceresi.' ELSE description END,
  dimensions_text = CASE WHEN dimensions_text = '' THEN '1280×720 px' ELSE dimensions_text END,
  supported_ratios = CASE WHEN supported_ratios = '' THEN '16:9 · 4:3 Büyük Görsel' ELSE supported_ratios END,
  display_order = CASE WHEN display_order = 0 THEN 4 ELSE display_order END
WHERE slot_key = 'desktop_popup' AND area_key IS NULL;

UPDATE public.ad_placements SET area_key = 'top_banner' WHERE slot_key = 'mobile_top' AND area_key IS NULL;
UPDATE public.ad_placements SET area_key = 'right_sidebar' WHERE slot_key = 'mobile_inline' AND area_key IS NULL;
UPDATE public.ad_placements SET area_key = 'entry_popup' WHERE slot_key = 'mobile_popup' AND area_key IS NULL;
UPDATE public.ad_placements SET area_key = 'center_area' WHERE slot_key IN ('home_slider_1','home_slider_2','home_slider_3','home_slider_4','home_slider_5') AND area_key IS NULL;

-- 2. ad_orders kısıtlamalarını çoklu alan ve günlük/haftalık/aylık sürelere esnet
ALTER TABLE public.ad_orders ALTER COLUMN product_id DROP NOT NULL;

DO $$
DECLARE
  c RECORD;
BEGIN
  FOR c IN
    SELECT conname
    FROM pg_constraint
    WHERE conrelid = 'public.ad_orders'::regclass
      AND contype = 'c'
      AND (pg_get_constraintdef(oid) LIKE '%product_key%' OR pg_get_constraintdef(oid) LIKE '%duration_days%')
  LOOP
    EXECUTE format('ALTER TABLE public.ad_orders DROP CONSTRAINT IF EXISTS %I', c.conname);
  END LOOP;
END $$;

ALTER TABLE public.ad_orders
  ADD CONSTRAINT ad_orders_duration_days_positive CHECK (duration_days >= 1);

-- 3. ad_slot_reservations tekil kilidini kaldır (dönüşümlü çoklu reklam desteği)
DROP INDEX IF EXISTS public.idx_ad_slot_reservations_unique_busy;

-- 4. Çoklu reklam alanı sipariş kalemleri (ad_order_items)
CREATE TABLE IF NOT EXISTS public.ad_order_items (
  id BIGSERIAL PRIMARY KEY,
  order_id BIGINT NOT NULL REFERENCES public.ad_orders(id) ON DELETE CASCADE,
  area_key TEXT NOT NULL CHECK (area_key IN ('top_banner','right_sidebar','left_sidebar','entry_popup','center_area','in_list','above_footer')),
  slot_key TEXT NOT NULL,
  area_name_snapshot TEXT NOT NULL,
  duration_type TEXT NOT NULL DEFAULT 'weekly' CHECK (duration_type IN ('daily','weekly','monthly')),
  duration_days INT NOT NULL DEFAULT 7 CHECK (duration_days >= 1),
  unit_price_tl NUMERIC(10,2) NOT NULL DEFAULT 0 CHECK (unit_price_tl >= 0),
  ad_title TEXT NOT NULL DEFAULT '',
  ad_description TEXT NOT NULL DEFAULT '',
  image_url TEXT NOT NULL DEFAULT '',
  image_asset_id BIGINT REFERENCES public.ad_media_assets(id) ON DELETE SET NULL,
  target_url TEXT NOT NULL DEFAULT '',
  approval_status TEXT NOT NULL DEFAULT 'pending' CHECK (approval_status IN ('pending','approved','rejected','unpublished')),
  item_status TEXT NOT NULL DEFAULT 'pending_payment' CHECK (item_status IN ('pending_payment','awaiting_approval','active','paused','rejected','cancelled','expired')),
  starts_at TIMESTAMPTZ,
  ends_at TIMESTAMPTZ,
  impressions_served INT NOT NULL DEFAULT 0,
  last_served_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_ad_order_items_order ON public.ad_order_items(order_id);
CREATE INDEX IF NOT EXISTS idx_ad_order_items_area_status ON public.ad_order_items(area_key, approval_status, item_status, starts_at, ends_at);

-- 5. advertisement_events tablosunu alan ve sipariş kalemi takibine aç
ALTER TABLE public.advertisement_events ALTER COLUMN campaign_id DROP NOT NULL;

ALTER TABLE public.advertisement_events
  ADD COLUMN IF NOT EXISTS order_id BIGINT REFERENCES public.ad_orders(id) ON DELETE CASCADE,
  ADD COLUMN IF NOT EXISTS order_item_id BIGINT REFERENCES public.ad_order_items(id) ON DELETE CASCADE,
  ADD COLUMN IF NOT EXISTS area_key TEXT;

CREATE INDEX IF NOT EXISTS idx_ad_events_order ON public.advertisement_events(order_id, event_type);
CREATE INDEX IF NOT EXISTS idx_ad_events_order_item ON public.advertisement_events(order_item_id, event_type);
CREATE INDEX IF NOT EXISTS idx_ad_events_area ON public.advertisement_events(area_key, event_type, created_at);

-- 6. RLS ve Yetkiler
ALTER TABLE public.ad_order_items ENABLE ROW LEVEL SECURITY;

GRANT ALL PRIVILEGES ON TABLE public.ad_order_items TO service_role;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO service_role;
REVOKE ALL ON TABLE public.ad_order_items FROM anon, authenticated;

NOTIFY pgrst, 'reload schema';
