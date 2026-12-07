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
import type { DataStore } from './store-types.ts';

function escapeHtmlAttr(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function serializeSafeJsonLd(jsonLd: Record<string, unknown>): string {
  return JSON.stringify(jsonLd)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026');
}

export interface ResolvedHtmlSeoResult {
  status: number;
  seo: PageSeoConfig;
  noscriptHtml: string;
  cacheControl: string;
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
        const detail = await store.getServerBySlug(slug);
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
    if (store) {
      try {
        const res = await store.listServers({
          q: '',
          type: 'Tümü',
          status: 'all',
          dateFilter: 'all',
          sort: 'featured',
          page: 1,
          limit: 24,
        });
        listedServers = (res.servers || []).map((s) => ({
          name: String(s.name || ''),
          slug: String(s.slug || ''),
        }));
      } catch {
        listedServers = [];
      }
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
    };
  }

  // 3b. Clean-URL SEO Category & Special Collection Pages
  const collectionPage = getSeoCollectionPageByPath(cleanPath);
  if (collectionPage) {
    let listedServers: Array<{ name: string; slug: string }> = [];
    if (store) {
      try {
        const res = await store.listServers({
          q: '',
          type: collectionPage.filter.type,
          status: collectionPage.filter.status,
          dateFilter: collectionPage.filter.dateFilter,
          sort: collectionPage.filter.sort,
          page: 1,
          limit: 24,
        });
        listedServers = (res.servers || []).map((s) => ({
          name: String(s.name || ''),
          slug: String(s.slug || ''),
        }));
      } catch {
        listedServers = [];
      }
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
    };
  }

  // 4. Static Public Pages (/reklam, /hakkimizda, /iletisim, /gizlilik, /kullanim-kosullari)
  if (STATIC_PUBLIC_PAGE_META[cleanPath]) {
    const pageMeta = STATIC_PUBLIC_PAGE_META[cleanPath];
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
      cacheControl: 'public, max-age=300, s-maxage=600',
    };
  }

  // 5. Home Page (/) and fallback
  if (cleanPath === '/') {
    let serverLinksHtml = '';
    if (store) {
      try {
        const sitemapServers = await store.listPublicSitemapServers();
        serverLinksHtml = sitemapServers
          .slice(0, 30)
          .map(
            (s) =>
              `<li><a href="/sunucular/${encodeURIComponent(s.slug)}">${escapeHtmlAttr(s.slug)}</a></li>`
          )
          .join('');
      } catch {
        serverLinksHtml = '';
      }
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
  const { seo, noscriptHtml } = resolved;

  const escapedTitle = escapeHtmlAttr(seo.title);
  const escapedDesc = escapeHtmlAttr(seo.description);
  const escapedImage = escapeHtmlAttr(seo.imageUrl || DEFAULT_OG_IMAGE);
  const escapedRobots = escapeHtmlAttr(seo.robots);
  const ogUrl = seo.canonicalUrl ? escapeHtmlAttr(seo.canonicalUrl) : '';

  // Remove static/previous SEO tags from <head> cleanly without touching styles, fonts, favicon, or scripts
  let html = rawHtml
    .replace(/<title>[\s\S]*?<\/title>/gi, '')
    .replace(/<meta\b[^>]*name=["']description["'][^>]*>/gi, '')
    .replace(/<meta\b[^>]*name=["']robots["'][^>]*>/gi, '')
    .replace(/<link\b[^>]*rel=["']canonical["'][^>]*>/gi, '')
    .replace(/<meta\b[^>]*property=["']og:[^"']+["'][^>]*>/gi, '')
    .replace(/<meta\b[^>]*name=["']twitter:[^"']+["'][^>]*>/gi, '')
    .replace(/<script\b[^>]*type=["']application\/ld\+json["'][^>]*>[\s\S]*?<\/script>/gi, '');

  const headLines = [
    `<title>${escapedTitle}</title>`,
    `<meta name="description" content="${escapedDesc}" />`,
    `<meta name="robots" content="${escapedRobots}" />`,
  ];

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

  return html;
}
