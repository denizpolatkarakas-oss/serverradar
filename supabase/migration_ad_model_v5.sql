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

-- Drop legacy 3-key CHECK constraint if present
ALTER TABLE ad_products DROP CONSTRAINT IF EXISTS ad_products_product_key_check;

-- Backfill missing area_key values on mobile mirrors and slider placements
UPDATE ad_placements SET area_key = 'top_banner' WHERE slot_key = 'mobile_top' AND (area_key IS NULL OR area_key = '');
UPDATE ad_placements SET area_key = 'right_sidebar' WHERE slot_key = 'mobile_inline' AND (area_key IS NULL OR area_key = '');
UPDATE ad_placements SET area_key = 'entry_popup' WHERE slot_key = 'mobile_popup' AND (area_key IS NULL OR area_key = '');
UPDATE ad_placements SET area_key = 'center_area' WHERE slot_key IN ('home_slider_1','home_slider_2','home_slider_3','home_slider_4','home_slider_5') AND (area_key IS NULL OR area_key = '');

-- Upsert all 5 canonical sellable products (fixed 7-day duration)
INSERT INTO ad_products (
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
