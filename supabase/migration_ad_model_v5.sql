-- =============================================================================
-- ServerRadar Ad Model V5 Migration
-- - Restructures sellable products to 5 fixed 7-day products backed by 7 physical areas
-- - Drops legacy 3-product CHECK constraint on ad_products
-- - Backfills missing area_key mappings on mobile/slider placements
-- - Non-destructive & idempotent
-- =============================================================================

ALTER TABLE ad_products ADD COLUMN IF NOT EXISTS area_keys JSONB NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE ad_products ADD COLUMN IF NOT EXISTS dimensions_text TEXT NOT NULL DEFAULT '';
ALTER TABLE ad_products ADD COLUMN IF NOT EXISTS supported_ratios TEXT NOT NULL DEFAULT '';
ALTER TABLE ad_products ADD COLUMN IF NOT EXISTS is_for_sale BOOLEAN NOT NULL DEFAULT TRUE;
ALTER TABLE ad_products ADD COLUMN IF NOT EXISTS max_concurrent_ads INTEGER NOT NULL DEFAULT 3;

-- Drop legacy 3-key CHECK constraint if present on ad_products
ALTER TABLE public.ad_products DROP CONSTRAINT IF EXISTS ad_products_product_key_check;

-- Ensure ad_orders supports nullable product_id (for multi-product orders) and all 5 products + multi_space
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

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.ad_orders'::regclass
      AND conname = 'ad_orders_duration_days_positive'
  ) THEN
    ALTER TABLE public.ad_orders
      ADD CONSTRAINT ad_orders_duration_days_positive CHECK (duration_days >= 1);
  END IF;
END $$;

-- Drop single-ad unique reservation lock so concurrent ads up to max_concurrent_ads can be ordered
DROP INDEX IF EXISTS public.idx_ad_slot_reservations_unique_busy;

-- Ensure ad_order_items exists and allows all 7 physical areas (including in_list and above_footer)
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

DO $$
DECLARE
  c RECORD;
BEGIN
  FOR c IN
    SELECT conname
    FROM pg_constraint
    WHERE conrelid = 'public.ad_order_items'::regclass
      AND contype = 'c'
      AND pg_get_constraintdef(oid) LIKE '%area_key%'
  LOOP
    EXECUTE format('ALTER TABLE public.ad_order_items DROP CONSTRAINT IF EXISTS %I', c.conname);
  END LOOP;
  ALTER TABLE public.ad_order_items
    ADD CONSTRAINT ad_order_items_area_key_check
    CHECK (area_key IN ('top_banner','right_sidebar','left_sidebar','entry_popup','center_area','in_list','above_footer'));
END $$;

CREATE INDEX IF NOT EXISTS idx_ad_order_items_order ON public.ad_order_items(order_id);
CREATE INDEX IF NOT EXISTS idx_ad_order_items_area_status ON public.ad_order_items(area_key, approval_status, item_status, starts_at, ends_at);

ALTER TABLE public.ad_order_items ENABLE ROW LEVEL SECURITY;
GRANT ALL PRIVILEGES ON TABLE public.ad_order_items TO service_role;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO service_role;
REVOKE ALL ON TABLE public.ad_order_items FROM anon, authenticated;

-- Ensure canonical placement rows exist for center_area, in_list, above_footer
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

-- Backfill missing area_key values on mobile mirrors and slider placements
UPDATE public.ad_placements SET area_key = 'top_banner' WHERE slot_key = 'mobile_top' AND (area_key IS NULL OR area_key = '');
UPDATE public.ad_placements SET area_key = 'right_sidebar' WHERE slot_key = 'mobile_inline' AND (area_key IS NULL OR area_key = '');
UPDATE public.ad_placements SET area_key = 'entry_popup' WHERE slot_key = 'mobile_popup' AND (area_key IS NULL OR area_key = '');
UPDATE public.ad_placements SET area_key = 'center_area' WHERE slot_key IN ('home_slider_1','home_slider_2','home_slider_3','home_slider_4','home_slider_5') AND (area_key IS NULL OR area_key = '');

-- Upsert all 5 canonical sellable products (fixed 7-day duration)
INSERT INTO public.ad_products (
  product_key, name, description, price_tl, duration_days,
  area_keys, slot_keys, dimensions_text, supported_ratios,
  is_active, is_for_sale, max_concurrent_ads, sort_order
) VALUES
  (
    'wide_package',
    'Yan + Üst Reklam Paketi',
    'Üst Banner, Sol Sidebar ve Sağ Sidebar alanlarını tek paket halinde sunan tam kapsamlı 7 günlük vitrin paketi. Üç alan birlikte yayınlanır.',
    3500,
    7,
    '["top_banner","left_sidebar","right_sidebar"]'::jsonb,
    '["desktop_top","mobile_top","desktop_left","desktop_right","mobile_inline"]'::jsonb,
    'Üst: 1200×180 px · Sol/Sağ: 240×680 px',
    'Üst 21:4 · Yanlar 1:3 / 9:16',
    TRUE,
    TRUE,
    3,
    1
  ),
  (
    'popup_ad',
    'Giriş Popup Reklamı',
    'Kullanıcı siteye girdiğinde merkezde açılan yüksek dönüşümlü görsel popup reklam alanı.',
    1500,
    7,
    '["entry_popup"]'::jsonb,
    '["desktop_popup","mobile_popup"]'::jsonb,
    '1280×720 px',
    '16:9 · 4:3 Büyük Görsel',
    TRUE,
    TRUE,
    2,
    2
  ),
  (
    'slider_ad',
    'Orta Alan Reklamı',
    'Ana sayfanın orta bölümünde sunucu vitrinlerinin arasında yer alan geniş ve dönüşümlü afiş alanı.',
    2000,
    7,
    '["center_area"]'::jsonb,
    '["center_area","home_slider_1","home_slider_2","home_slider_3","home_slider_4","home_slider_5"]'::jsonb,
    '1280×540 px',
    '16:9 · 21:9 Geniş Afiş',
    TRUE,
    TRUE,
    5,
    3
  ),
  (
    'in_list',
    'Liste İçi Reklam',
    'Sunucu listelerinin arasında kart düzeniyle uyumlu yatay reklam alanı.',
    1000,
    7,
    '["in_list"]'::jsonb,
    '["in_list"]'::jsonb,
    '1200×220 px',
    '5:1 · 16:3 Yatay Liste Kartı',
    TRUE,
    TRUE,
    3,
    4
  ),
  (
    'above_footer',
    'Footer Üstü Reklam',
    'Sayfanın en altındaki footer bölümünün hemen üzerinde yer alan tam genişlikte yatay reklam alanı.',
    1100,
    7,
    '["above_footer"]'::jsonb,
    '["above_footer"]'::jsonb,
    '1280×200 px',
    '6:1 · 16:3 Geniş Yatay Banner',
    TRUE,
    TRUE,
    3,
    5
  )
ON CONFLICT (product_key) DO UPDATE SET
  name = CASE
    WHEN ad_products.name IN ('Geniş Reklam Alanı Paketi (Sol + Sağ + Üst)', 'Orta Alan – Ana Sayfa Slider Reklamı')
      THEN EXCLUDED.name
    ELSE ad_products.name
  END,
  area_keys = EXCLUDED.area_keys,
  slot_keys = EXCLUDED.slot_keys,
  dimensions_text = CASE WHEN COALESCE(TRIM(ad_products.dimensions_text), '') = '' THEN EXCLUDED.dimensions_text ELSE ad_products.dimensions_text END,
  supported_ratios = CASE WHEN COALESCE(TRIM(ad_products.supported_ratios), '') = '' THEN EXCLUDED.supported_ratios ELSE ad_products.supported_ratios END,
  duration_days = 7,
  sort_order = EXCLUDED.sort_order;

NOTIFY pgrst, 'reload schema';
