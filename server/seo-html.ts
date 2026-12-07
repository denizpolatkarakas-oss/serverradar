import {
  buildDirectoryJsonLd,
  buildHomeJsonLd,
  buildSeoCollectionJsonLd,
  buildServerSeoMetadata,
  buildWebPageJsonLd,
  CANONICAL_ORIGIN,
  DEFAULT_OG_IMAGE,
  getSeoCollectionPageByPath,
  getServerCategorySeoLink,
  SEO_COLLECTION_PAGES,
  type PageSeoConfig,
} from '../shared/seo.ts';
import { resolveLocalImageWebpVariants } from '../shared/imageVariants.ts';
import { parseTimestampUtcMs } from '../shared/timezone.ts';
import type { AdPlacementRecord, DataStore } from './store-types.ts';

function escapeHtmlAttr(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function serializeSafeJsonLd(jsonLd: unknown): string {
  return JSON.stringify(jsonLd)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026');
}

export interface PreloadImageMeta {
  href: string;
  imageSrcSet?: string;
  imageSizes?: string;
  type?: string;
}

export interface SsrBootstrapPayload {
  pathname: string;
  placements?: AdPlacementRecord[];
  home?: Record<string, unknown>;
}

export interface ResolvedHtmlSeoResult {
  status: number;
  seo: PageSeoConfig;
  noscriptHtml: string;
  cacheControl: string;
  preloadImage?: PreloadImageMeta | null;
  ssrPayload?: SsrBootstrapPayload | null;
}

function buildPreloadImageMeta(
  rawImageUrl: string | null | undefined,
  imageSizes: string
): PreloadImageMeta | null {
  const trimmed = String(rawImageUrl || '').trim();
  if (!trimmed) return null;
  // Skip SVG data URIs or invalid schemes
  if (trimmed.startsWith('data:')) return null;

  const variants = resolveLocalImageWebpVariants(trimmed);
  if (variants) {
    return {
      href: variants.webp720,
      imageSrcSet: `${variants.webp720} 720w, ${variants.webp1376} 1376w`,
      imageSizes,
      type: 'image/webp',
    };
  }
  return {
    href: trimmed,
    imageSizes,
  };
}

function isUsableSsrPlacement(placement: AdPlacementRecord | null | undefined): boolean {
  if (!placement || !placement.is_active || placement.status !== 'active') return false;
  if (placement.area_is_active === false) return false;
  const nowMs = Date.now();
  const startsAtMs = parseTimestampUtcMs(placement.starts_at);
  if (startsAtMs !== null && startsAtMs > nowMs) return false;
  const endsAtMs = parseTimestampUtcMs(placement.ends_at);
  if (endsAtMs !== null && endsAtMs <= nowMs) return false;

  const imageUrl = String(placement.image_url || placement.campaign_image || '').trim();
  const title = String(
    placement.title ||
      placement.campaign_title ||
      placement.campaign_server_name ||
      placement.order_server_name ||
      ''
  ).trim();
  return Boolean(imageUrl || title);
}

function pickHomeLcpImage(
  placements: AdPlacementRecord[],
  homeData: Record<string, unknown> | null
): PreloadImageMeta | null {
  const usable = placements.filter(isUsableSsrPlacement);

  const centerPlacement = usable.find((p) => {
    const areaKey = String(p.area_key || '');
    const slotKey = String(p.slot_key || '');
    const img = String(p.image_url || p.campaign_image || '').trim();
    if (!img) return false;
    return (
      areaKey === 'center_area' ||
      slotKey === 'center_area' ||
      slotKey === 'home_slider_1' ||
      slotKey === 'home_slider_2' ||
      slotKey === 'home_slider_3' ||
      slotKey === 'home_slider_4' ||
      slotKey === 'home_slider_5'
    );
  });
  if (centerPlacement) {
    const img = String(centerPlacement.image_url || centerPlacement.campaign_image || '').trim();
    const meta = buildPreloadImageMeta(img, '(max-width: 1024px) 100vw, 1180px');
    if (meta) return meta;
  }

  const premiumList = Array.isArray(homeData?.premium)
    ? (homeData?.premium as Array<Record<string, unknown>>)
    : [];
  const firstPremiumCover = String(premiumList[0]?.cover_image || '').trim();
  if (firstPremiumCover) {
    const meta = buildPreloadImageMeta(firstPremiumCover, '(max-width: 768px) 100vw, 300px');
    if (meta) return meta;
  }

  const topBannerPlacement = usable.find((p) => {
    const areaKey = String(p.area_key || '');
    const slotKey = String(p.slot_key || '');
    const img = String(p.image_url || p.campaign_image || '').trim();
    if (!img) return false;
    return areaKey === 'top_banner' || slotKey === 'desktop_top' || slotKey === 'mobile_top';
  });
  if (topBannerPlacement) {
    const img = String(topBannerPlacement.image_url || topBannerPlacement.campaign_image || '').trim();
    const meta = buildPreloadImageMeta(img, '(max-width: 1024px) 100vw, 1180px');
    if (meta) return meta;
  }

  const bannersList = Array.isArray(homeData?.banners)
    ? (homeData?.banners as Array<Record<string, unknown>>)
    : [];
  const firstBannerImg = String(bannersList[0]?.image_url || '').trim();
  if (firstBannerImg) {
    return buildPreloadImageMeta(firstBannerImg, '(max-width: 1024px) 100vw, 1180px');
  }

  return null;
}

const STATIC_PUBLIC_PAGE_META: Record<
  string,
  { title: string; description: string; breadcrumb: string }
> = {
  '/reklam': {
    title: 'Reklam Ver – Server Bul Reklam Paketleri ve Alanları',
    description:
      'Server Bul üzerinde 5 reklam ürününü (Yan + Üst Paket, Giriş Popup, Orta Alan, Liste İçi, Footer Üstü) sabit 7 günlük yayın süresiyle satın alın.',
    breadcrumb: 'Reklam Ver',
  },
  '/hakkimizda': {
    title: 'Hakkımızda – Server Bul',
    description:
      'Server Bul hakkında bilgi edinin. Türkiye Metin2 private server topluluğu için güvenilir listeleme ve açılış takvimi platformu.',
    breadcrumb: 'Hakkımızda',
  },
  '/iletisim': {
    title: 'İletişim – Server Bul',
    description: 'Server Bul destek ve reklam ekibi ile iletişime geçin.',
    breadcrumb: 'İletişim',
  },
  '/gizlilik': {
    title: 'Gizlilik Politikası – Server Bul',
    description: 'Server Bul gizlilik ve veri koruma ilkeleri.',
    breadcrumb: 'Gizlilik Politikası',
  },
  '/kullanim-kosullari': {
    title: 'Kullanım Koşulları – Server Bul',
    description: 'Server Bul platform kullanım şartları ve kuralları.',
    breadcrumb: 'Kullanım Koşulları',
  },
};

const PRIVATE_NOINDEX_META: Record<string, { title: string; description: string }> = {
  '/giris': {
    title: 'Giriş Yap – Server Bul',
    description: 'Server Bul hesabınıza giriş yapın.',
  },
  '/kayit': {
    title: 'Kayıt Ol – Server Bul',
    description: 'Server Bul üzerinde ücretsiz hesap oluşturun.',
  },
  '/sifre-sifirla': {
    title: 'Şifre Sıfırlama – Server Bul',
    description: 'Server Bul hesap şifrenizi yenileyin.',
  },
  '/panel': {
    title: 'Kullanıcı Paneli – Server Bul',
    description: 'Sunucu başvurularınızı ve profilinizi yönetin.',
  },
  '/admin': {
    title: 'Yönetici Paneli – Server Bul',
    description: 'Server Bul platform yönetim ve analitik merkezi.',
  },
};

export async function resolveRouteSeoForHtml(
  pathname: string,
  store: DataStore | null
): Promise<ResolvedHtmlSeoResult> {
  const cleanPath = pathname === '' ? '/' : pathname.length > 1 ? pathname.replace(/\/+$/, '') : pathname;

  // 1. Private / Auth / Panel / Admin pages -> strictly noindex, nofollow
  if (PRIVATE_NOINDEX_META[cleanPath]) {
    const meta = PRIVATE_NOINDEX_META[cleanPath];
    return {
      status: 200,
      seo: {
        title: meta.title,
        description: meta.description,
        robots: 'noindex, nofollow',
        ogType: 'website',
        imageUrl: DEFAULT_OG_IMAGE,
        jsonLd: null,
      },
      noscriptHtml: '',
      cacheControl: 'no-store',
    };
  }

  // 2. Server Detail Page: /sunucular/:slug
  if (cleanPath.startsWith('/sunucular/')) {
    const rawSlug = cleanPath.slice('/sunucular/'.length);
    let decodedSlug = rawSlug;
    try {
      decodedSlug = decodeURIComponent(rawSlug);
    } catch {
      decodedSlug = rawSlug;
    }
    const slug = decodedSlug.trim();

    if (slug && !slug.includes('/') && store) {
      try {
        const [detail, placements] = await Promise.all([
          store.getServerBySlug(slug),
          store.listPublicPlacements('all').catch(() => []),
        ]);
        if (detail?.server) {
          const srv = detail.server;
          const serverName = String(srv.name || '').trim();
          const serverType = String(srv.server_type || '').trim();
          const levelRange = String(srv.level_range || '').trim();
          const shortDesc = String(srv.short_description || '').trim();
          const fullDesc = String(srv.description || '').trim();
          const seoMeta = buildServerSeoMetadata({
            name: serverName,
            slug: String(srv.slug || slug),
            server_type: serverType,
            level_range: levelRange,
            opening_date: srv.opening_date ? String(srv.opening_date) : null,
            status: srv.status ? String(srv.status) : null,
            short_description: shortDesc,
            cover_image: srv.cover_image ? String(srv.cover_image) : null,
            website_url: srv.website_url ? String(srv.website_url) : null,
            published_at: srv.published_at ? String(srv.published_at) : null,
            listing_starts_at: srv.listing_starts_at ? String(srv.listing_starts_at) : null,
            created_at: srv.created_at ? String(srv.created_at) : null,
          });

          const categorySeoLink = getServerCategorySeoLink(serverType);
          const navLinksHtml = categorySeoLink
            ? `<a href="${categorySeoLink.path}">${escapeHtmlAttr(categorySeoLink.label)}</a> · <a href="/sunucular">Tüm Metin2 Sunucuları</a>`
            : `<a href="/sunucular">Tüm Metin2 Sunucuları</a>`;
          const noscriptHtml = `<noscript id="sb-noscript-seo"><main><h1>${escapeHtmlAttr(serverName)}</h1><p>${escapeHtmlAttr(shortDesc || seoMeta.description)}</p><ul><li>Kategori: ${escapeHtmlAttr(serverType)}</li><li>Seviye Aralığı: ${escapeHtmlAttr(levelRange)}</li>${seoMeta.openingDateText ? `<li>Açılış Tarihi: ${escapeHtmlAttr(seoMeta.openingDateText)}</li>` : ''}</ul><p>${escapeHtmlAttr(fullDesc.slice(0, 600))}</p><p>${navLinksHtml}</p></main></noscript>`;

          return {
            status: 200,
            seo: {
              title: seoMeta.title,
              description: seoMeta.description,
              canonicalUrl: seoMeta.canonicalUrl,
              robots: 'index, follow',
              ogType: 'website',
              imageUrl: seoMeta.imageUrl,
              jsonLd: seoMeta.jsonLd,
            },
            noscriptHtml,
            cacheControl: 'public, max-age=60, s-maxage=180',
            preloadImage: buildPreloadImageMeta(
              srv.cover_image ? String(srv.cover_image) : null,
              '100vw'
            ),
            ssrPayload: {
              pathname: cleanPath,
              placements,
            },
          };
        }
      } catch (err) {
        console.error('Edge SEO sunucu verisi alınamadı:', err instanceof Error ? err.message : String(err));
      }
    }

    // Server not found or expired -> genuine HTTP 404 + noindex so Googlebot avoids soft-404s
    return {
      status: 404,
      seo: {
        title: 'Sunucu Bulunamadı – Server Bul',
        description: 'Aradığınız Metin2 private server kaydı bulunamadı veya yayın süresi sona erdi.',
        robots: 'noindex, nofollow',
        ogType: 'website',
        imageUrl: DEFAULT_OG_IMAGE,
        jsonLd: null,
      },
      noscriptHtml:
        '<noscript id="sb-noscript-seo"><main><h1>Sunucu Bulunamadı</h1><p><a href="/sunucular">Metin2 Sunucu Rehberine Dön</a></p></main></noscript>',
      cacheControl: 'no-store',
    };
  }

  // 3. Server Directory Page: /sunucular
  if (cleanPath === '/sunucular') {
    let listedServers: Array<{ name: string; slug: string }> = [];
    let placements: AdPlacementRecord[] = [];
    if (store) {
      const [serversResult, placementsResult] = await Promise.all([
        store
          .listServers({
            q: '',
            type: 'Tümü',
            status: 'all',
            dateFilter: 'all',
            sort: 'featured',
            page: 1,
            limit: 24,
          })
          .catch(() => null),
        store.listPublicPlacements('all').catch(() => []),
      ]);
      if (serversResult?.servers) {
        listedServers = serversResult.servers.map((s) => ({
          name: String(s.name || ''),
          slug: String(s.slug || ''),
        }));
      }
      placements = placementsResult;
    }

    const title = 'Sunucu Rehberi – Server Bul Metin2 Private Server Listesi';
    const description =
      'Metin2 private serverları türüne, açılış tarihine ve durumuna göre filtreleyin, en yeni ve popüler sunucuları keşfedin.';
    const listLinks = listedServers
      .filter((s) => s.slug && s.name)
      .map(
        (s) =>
          `<li><a href="/sunucular/${encodeURIComponent(s.slug)}">${escapeHtmlAttr(s.name)}</a></li>`
      )
      .join('');
    const categoryNavLinks = SEO_COLLECTION_PAGES.map(
      (p) => `<a href="${p.path}">${escapeHtmlAttr(p.breadcrumbLabel)}</a>`
    ).join(' · ');
    const noscriptHtml = `<noscript id="sb-noscript-seo"><main><h1>Metin2 Sunucu Rehberi</h1><p>${escapeHtmlAttr(description)}</p><nav>${categoryNavLinks}</nav>${listLinks ? `<ul>${listLinks}</ul>` : ''}</main></noscript>`;

    return {
      status: 200,
      seo: {
        title,
        description,
        canonicalUrl: `${CANONICAL_ORIGIN}/sunucular`,
        robots: 'index, follow',
        ogType: 'website',
        imageUrl: DEFAULT_OG_IMAGE,
        jsonLd: buildDirectoryJsonLd(listedServers),
      },
      noscriptHtml,
      cacheControl: 'public, max-age=60, s-maxage=180',
      ssrPayload: store ? { pathname: cleanPath, placements } : null,
    };
  }

  // 3b. Clean-URL SEO Category & Special Collection Pages
  const collectionPage = getSeoCollectionPageByPath(cleanPath);
  if (collectionPage) {
    let listedServers: Array<{ name: string; slug: string }> = [];
    let placements: AdPlacementRecord[] = [];
    if (store) {
      const [serversResult, placementsResult] = await Promise.all([
        store
          .listServers({
            q: '',
            type: collectionPage.filter.type,
            status: collectionPage.filter.status,
            dateFilter: collectionPage.filter.dateFilter,
            sort: collectionPage.filter.sort,
            page: 1,
            limit: 24,
          })
          .catch(() => null),
        store.listPublicPlacements('all').catch(() => []),
      ]);
      if (serversResult?.servers) {
        listedServers = serversResult.servers.map((s) => ({
          name: String(s.name || ''),
          slug: String(s.slug || ''),
        }));
      }
      placements = placementsResult;
    }

    const categoryNavLinks = [
      '<a href="/sunucular">Tüm Sunucular</a>',
      ...SEO_COLLECTION_PAGES.map(
        (p) => `<a href="${p.path}">${escapeHtmlAttr(p.breadcrumbLabel)}</a>`
      ),
    ].join(' · ');

    const listLinks = listedServers
      .filter((s) => s.slug && s.name)
      .map(
        (s) =>
          `<li><a href="/sunucular/${encodeURIComponent(s.slug)}">${escapeHtmlAttr(s.name)}</a></li>`
      )
      .join('');

    const paragraphsHtml = collectionPage.introParagraphs
      .map((p) => `<p>${escapeHtmlAttr(p)}</p>`)
      .join('');

    const faqHtml =
      collectionPage.faq.length > 0
        ? `<section><h2>Sıkça Sorulan Sorular</h2>${collectionPage.faq
            .map(
              (item) =>
                `<div><h3>${escapeHtmlAttr(item.question)}</h3><p>${escapeHtmlAttr(item.answer)}</p></div>`
            )
            .join('')}</section>`
        : '';

    const noscriptHtml = `<noscript id="sb-noscript-seo"><main><h1>${escapeHtmlAttr(collectionPage.h1)}</h1><p>${escapeHtmlAttr(collectionPage.subtitle)}</p>${paragraphsHtml}<nav>${categoryNavLinks}</nav>${listLinks ? `<ul>${listLinks}</ul>` : ''}${faqHtml}</main></noscript>`;

    return {
      status: 200,
      seo: {
        title: collectionPage.title,
        description: collectionPage.description,
        canonicalUrl: `${CANONICAL_ORIGIN}${collectionPage.path}`,
        robots: 'index, follow',
        ogType: 'website',
        imageUrl: DEFAULT_OG_IMAGE,
        jsonLd: buildSeoCollectionJsonLd(collectionPage, listedServers),
      },
      noscriptHtml,
      cacheControl: 'public, max-age=60, s-maxage=180',
      ssrPayload: store ? { pathname: cleanPath, placements } : null,
    };
  }

  // 4. Static Public Pages (/reklam, /hakkimizda, /iletisim, /gizlilik, /kullanim-kosullari)
  if (STATIC_PUBLIC_PAGE_META[cleanPath]) {
    const pageMeta = STATIC_PUBLIC_PAGE_META[cleanPath];
    const placements = store ? await store.listPublicPlacements('all').catch(() => []) : [];
    return {
      status: 200,
      seo: {
        title: pageMeta.title,
        description: pageMeta.description,
        canonicalUrl: `${CANONICAL_ORIGIN}${cleanPath}`,
        robots: 'index, follow',
        ogType: 'website',
        imageUrl: DEFAULT_OG_IMAGE,
        jsonLd: buildWebPageJsonLd({
          path: cleanPath,
          title: pageMeta.title,
          description: pageMeta.description,
          breadcrumbLabel: pageMeta.breadcrumb,
        }),
      },
      noscriptHtml: `<noscript id="sb-noscript-seo"><main><h1>${escapeHtmlAttr(pageMeta.breadcrumb)}</h1><p>${escapeHtmlAttr(pageMeta.description)}</p></main></noscript>`,
      cacheControl: 'public, max-age=60, s-maxage=300',
      ssrPayload: store ? { pathname: cleanPath, placements } : null,
    };
  }

  // 5. Home Page (/) and fallback
  if (cleanPath === '/') {
    let serverLinksHtml = '';
    let homeData: Record<string, unknown> | null = null;
    let placements: AdPlacementRecord[] = [];

    if (store) {
      const [sitemapServers, homeRes, placementsRes] = await Promise.all([
        store.listPublicSitemapServers().catch(() => []),
        store.getHomeData().catch(() => null),
        store.listPublicPlacements('all').catch(() => []),
      ]);
      serverLinksHtml = sitemapServers
        .slice(0, 30)
        .map(
          (s) =>
            `<li><a href="/sunucular/${encodeURIComponent(s.slug)}">${escapeHtmlAttr(s.slug)}</a></li>`
        )
        .join('');
      homeData = homeRes;
      placements = placementsRes;
    }

    const title = 'Server Bul – Metin2 Private Server Listesi ve Açılış Takvimi';
    const description =
      'Yeni Dünyalar. Yeni Maceralar. Güncel Metin2 private server listesi, yaklaşan açılışlar, Emek, Farm, PvP sunucu rehberi ve reklam çözümleri.';

    const homeNavLinks = [
      '<a href="/sunucular">Tüm Sunucular</a>',
      ...SEO_COLLECTION_PAGES.map(
        (p) => `<a href="${p.path}">${escapeHtmlAttr(p.breadcrumbLabel)}</a>`
      ),
      '<a href="/reklam">Reklam Ver</a>',
    ].join(' · ');

    const preloadImage = pickHomeLcpImage(placements, homeData);

    return {
      status: 200,
      seo: {
        title,
        description,
        canonicalUrl: `${CANONICAL_ORIGIN}/`,
        robots: 'index, follow',
        ogType: 'website',
        imageUrl: DEFAULT_OG_IMAGE,
        jsonLd: buildHomeJsonLd(),
      },
      noscriptHtml: `<noscript id="sb-noscript-seo"><main><h1>Güncel Metin2 Private Server Listesi ve Açılış Takvimi</h1><p>${escapeHtmlAttr(description)}</p><nav>${homeNavLinks}</nav>${serverLinksHtml ? `<ul>${serverLinksHtml}</ul>` : ''}</main></noscript>`,
      cacheControl: 'public, max-age=60, s-maxage=180',
      preloadImage,
      ssrPayload:
        store && (homeData || placements.length > 0)
          ? {
              pathname: '/',
              placements,
              ...(homeData ? { home: homeData } : {}),
            }
          : null,
    };
  }

  // Unknown route -> noindex so stray invalid URLs aren't indexed as duplicate home pages
  return {
    status: 404,
    seo: {
      title: 'Sayfa Bulunamadı – Server Bul',
      description: 'Aradığınız sayfa Server Bul üzerinde bulunamadı.',
      robots: 'noindex, nofollow',
      ogType: 'website',
      imageUrl: DEFAULT_OG_IMAGE,
      jsonLd: null,
    },
    noscriptHtml:
      '<noscript id="sb-noscript-seo"><main><h1>Sayfa Bulunamadı</h1><p><a href="/">Ana Sayfaya Dön</a></p></main></noscript>',
    cacheControl: 'no-store',
  };
}

export function injectSeoIntoHtml(rawHtml: string, resolved: ResolvedHtmlSeoResult): string {
  const { seo, noscriptHtml, preloadImage, ssrPayload } = resolved;

  const escapedTitle = escapeHtmlAttr(seo.title);
  const escapedDesc = escapeHtmlAttr(seo.description);
  const escapedImage = escapeHtmlAttr(seo.imageUrl || DEFAULT_OG_IMAGE);
  const escapedRobots = escapeHtmlAttr(seo.robots);
  const ogUrl = seo.canonicalUrl ? escapeHtmlAttr(seo.canonicalUrl) : '';

  // Remove static/previous SEO tags, LCP preload links, and previous SSR bootstrap script cleanly
  let html = rawHtml
    .replace(/<title>[\s\S]*?<\/title>/gi, '')
    .replace(/<meta\b[^>]*name=["']description["'][^>]*>/gi, '')
    .replace(/<meta\b[^>]*name=["']robots["'][^>]*>/gi, '')
    .replace(/<link\b[^>]*rel=["']canonical["'][^>]*>/gi, '')
    .replace(/<link\b[^>]*data-sb-lcp=["']true["'][^>]*>/gi, '')
    .replace(/<meta\b[^>]*property=["']og:[^"']+["'][^>]*>/gi, '')
    .replace(/<meta\b[^>]*name=["']twitter:[^"']+["'][^>]*>/gi, '')
    .replace(/<script\b[^>]*type=["']application\/ld\+json["'][^>]*>[\s\S]*?<\/script>/gi, '')
    .replace(/<script\b[^>]*id=["']sb-ssr-data["'][^>]*>[\s\S]*?<\/script>/gi, '');

  const headLines = [
    `<title>${escapedTitle}</title>`,
    `<meta name="description" content="${escapedDesc}" />`,
    `<meta name="robots" content="${escapedRobots}" />`,
  ];

  if (preloadImage?.href) {
    const srcSetAttr = preloadImage.imageSrcSet
      ? ` imagesrcset="${escapeHtmlAttr(preloadImage.imageSrcSet)}"`
      : '';
    const sizesAttr = preloadImage.imageSizes
      ? ` imagesizes="${escapeHtmlAttr(preloadImage.imageSizes)}"`
      : '';
    const typeAttr = preloadImage.type ? ` type="${escapeHtmlAttr(preloadImage.type)}"` : '';
    headLines.push(
      `<link rel="preload" as="image" href="${escapeHtmlAttr(preloadImage.href)}"${srcSetAttr}${sizesAttr}${typeAttr} fetchpriority="high" data-sb-lcp="true" />`
    );
  }

  if (seo.canonicalUrl) {
    headLines.push(`<link rel="canonical" href="${escapeHtmlAttr(seo.canonicalUrl)}" />`);
  }

  headLines.push(
    `<meta property="og:type" content="${seo.ogType || 'website'}" />`,
    `<meta property="og:locale" content="tr_TR" />`,
    `<meta property="og:site_name" content="Server Bul" />`,
    ...(ogUrl ? [`<meta property="og:url" content="${ogUrl}" />`] : []),
    `<meta property="og:title" content="${escapedTitle}" />`,
    `<meta property="og:description" content="${escapedDesc}" />`,
    `<meta property="og:image" content="${escapedImage}" />`,
    `<meta property="og:image:alt" content="${escapedTitle}" />`,
    `<meta name="twitter:card" content="summary_large_image" />`,
    `<meta name="twitter:title" content="${escapedTitle}" />`,
    `<meta name="twitter:description" content="${escapedDesc}" />`,
    `<meta name="twitter:image" content="${escapedImage}" />`,
    `<meta name="twitter:image:alt" content="${escapedTitle}" />`
  );

  if (seo.jsonLd) {
    headLines.push(
      `<script id="sb-jsonld" type="application/ld+json">${serializeSafeJsonLd(seo.jsonLd)}</script>`
    );
  }

  const headBlock = `    ${headLines.join('\n    ')}\n  </head>`;
  html = html.replace(/<\/head>/i, headBlock);

  if (noscriptHtml) {
    html = html.replace(/<noscript id="sb-noscript-seo">[\s\S]*?<\/noscript>/i, '');
    html = html.replace(/<div id="root"><\/div>/i, `<div id="root"></div>\n    ${noscriptHtml}`);
  }

  if (ssrPayload) {
    const ssrScriptTag = `<script id="sb-ssr-data" type="application/json">${serializeSafeJsonLd(ssrPayload)}</script>`;
    if (/(<script\b[^>]*type=["']module["'])/i.test(html)) {
      html = html.replace(/(<script\b[^>]*type=["']module["'])/i, `${ssrScriptTag}\n    $1`);
    } else {
      html = html.replace(/<\/body>/i, `    ${ssrScriptTag}\n  </body>`);
    }
  }

  return html;
}
