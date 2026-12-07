import { SEO_COLLECTION_PAGES } from '../shared/seo.ts';
import { parseTimestampUtcMs } from '../shared/timezone.ts';
import type { SitemapServerEntry } from './store-types.ts';

export const CANONICAL_ORIGIN = 'https://serverbul.com';

export const ROBOTS_TXT_CONTENT = [
  'User-agent: *',
  'Allow: /',
  'Disallow: /api/',
  'Disallow: /admin',
  'Disallow: /panel',
  'Disallow: /giris',
  'Disallow: /kayit',
  'Disallow: /sifre-sifirla',
  '',
  `Sitemap: ${CANONICAL_ORIGIN}/sitemap.xml`,
  '',
].join('\n');

interface SitemapStaticRoute {
  path: string;
  changefreq: 'always' | 'hourly' | 'daily' | 'weekly' | 'monthly' | 'yearly' | 'never';
  priority: string;
}

const PUBLIC_STATIC_ROUTES: SitemapStaticRoute[] = [
  { path: '/', changefreq: 'daily', priority: '1.0' },
  { path: '/sunucular', changefreq: 'daily', priority: '0.9' },
  ...SEO_COLLECTION_PAGES.map((page) => ({
    path: page.path,
    changefreq: 'daily' as const,
    priority: '0.85',
  })),
  { path: '/reklam', changefreq: 'weekly', priority: '0.7' },
  { path: '/hakkimizda', changefreq: 'monthly', priority: '0.5' },
  { path: '/iletisim', changefreq: 'monthly', priority: '0.5' },
  { path: '/gizlilik', changefreq: 'yearly', priority: '0.3' },
  { path: '/kullanim-kosullari', changefreq: 'yearly', priority: '0.3' },
];

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function formatW3cLastMod(server: SitemapServerEntry): string | null {
  const candidates = [server.published_at, server.listing_starts_at, server.created_at];
  for (const raw of candidates) {
    if (!raw) continue;
    const ms = parseTimestampUtcMs(raw);
    if (ms !== null && Number.isFinite(ms)) {
      return new Date(ms).toISOString();
    }
  }
  return null;
}

function renderUrlEntry(opts: {
  loc: string;
  lastmod?: string | null;
  changefreq?: string;
  priority?: string;
}): string {
  const lines = ['  <url>', `    <loc>${escapeXml(opts.loc)}</loc>`];
  if (opts.lastmod) {
    lines.push(`    <lastmod>${escapeXml(opts.lastmod)}</lastmod>`);
  }
  if (opts.changefreq) {
    lines.push(`    <changefreq>${escapeXml(opts.changefreq)}</changefreq>`);
  }
  if (opts.priority) {
    lines.push(`    <priority>${escapeXml(opts.priority)}</priority>`);
  }
  lines.push('  </url>');
  return lines.join('\n');
}

export function buildSitemapXml(servers: SitemapServerEntry[]): string {
  const seenLocs = new Set<string>();
  const urlBlocks: string[] = [];

  for (const route of PUBLIC_STATIC_ROUTES) {
    const loc = `${CANONICAL_ORIGIN}${route.path}`;
    if (seenLocs.has(loc)) continue;
    seenLocs.add(loc);
    urlBlocks.push(
      renderUrlEntry({
        loc,
        changefreq: route.changefreq,
        priority: route.priority,
      })
    );
  }

  for (const server of servers) {
    const cleanSlug = String(server.slug || '')
      .trim()
      .replace(/^\/+|\/+$/g, '');
    if (!cleanSlug || cleanSlug.includes('/')) continue;

    const loc = `${CANONICAL_ORIGIN}/sunucular/${encodeURIComponent(cleanSlug)}`;
    if (seenLocs.has(loc)) continue;
    seenLocs.add(loc);

    urlBlocks.push(
      renderUrlEntry({
        loc,
        lastmod: formatW3cLastMod(server),
        changefreq: 'daily',
        priority: '0.8',
      })
    );
  }

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    ...urlBlocks,
    '</urlset>',
    '',
  ].join('\n');
}
