import {
  canonicalDomainFromUrl,
  decodeHtmlEntities,
  safeFetchExternal,
  sanitizePlainText,
  validateExternalCrawlUrl,
} from './security.ts';
import type { ExtractedCandidateSignal } from './types.ts';

const DIRECTORY_AND_SOCIAL_DOMAINS = new Set([
  'pvpler.net',
  'metin2box.com',
  'metin2pvpservers.org',
  'metin2pvp.com',
  'metin2-pvpserverler.com',
  'm2pvpserverler.com',
  'metin2up.com',
  'turkmmo.com',
  'forum.turkmmo.com',
  'elitepvpers.com',
  'epinsultan.com',
  'metin2gram.com',
  'discord.gg',
  'discord.com',
  'discordapp.com',
  'facebook.com',
  'instagram.com',
  'youtube.com',
  'youtu.be',
  'tiktok.com',
  'x.com',
  'twitter.com',
  'twitch.tv',
  't.me',
  'telegram.me',
  'google.com',
  'duckduckgo.com',
  'bing.com',
  'cloudflare.com',
  'w3.org',
  'schema.org',
  'gameforge.com',
]);

const KNOWN_DIRECTORY_DISCORD_CODES = new Set([
  'metin2box',
  'pvplernet',
  'metin2pvp',
  'metin2up',
  'turkmmo',
]);

const NON_SERVER_TITLES_REGEX =
  /^(ana sayfa|anasayfa|giriş|kayıt|iletişim|hakkımızda|gizlilik|kullanım koşulları|reklam|sunucu ekle|server ekle|tüm sunucular|yaklaşan açılışlar|bugün açılan|bu hafta açılacak|veri & araçlar|wiki|blog|loncalar|sözlük|oy ver|filtreleri temizle|metin2 pvp serverler|metin2 serverler)$/i;

const TR_MONTHS: Record<string, number> = {
  ocak: 1,
  subat: 2,
  şubat: 2,
  mart: 3,
  nisan: 4,
  mayis: 5,
  mayıs: 5,
  haziran: 6,
  temmuz: 7,
  agustos: 8,
  ağustos: 8,
  eylul: 9,
  eylül: 9,
  ekim: 10,
  kasim: 11,
  kasım: 11,
  aralik: 12,
  aralık: 12,
  january: 1,
  february: 2,
  march: 3,
  april: 4,
  may: 5,
  june: 6,
  july: 7,
  august: 8,
  september: 9,
  october: 10,
  november: 11,
  december: 12,
};

export function isMetin2RelatedText(text: string): boolean {
  const lower = text.toLowerCase();
  if (/gta\s*4|valorant|counter-strike|cs2|minecraft|knight online|silkroad/i.test(lower) && !/metin2|mt2/i.test(lower)) {
    return false;
  }
  return /(metin\s*2|\bmt2\b|pvp\s*server|emek\s*server|orta\s*emek|farm\s*server|wslik|ws'lik|oldschool|yohara|simya|lycan|bk düşürmeli|1-99|1-105|1-120|55-120|98-99|104-105)/i.test(
    lower
  );
}

export function extractDiscordInvite(textOrHtml: string): { url: string | null; code: string | null } {
  const matches = [
    ...textOrHtml.matchAll(/https?:\/\/(?:www\.)?(?:discord\.gg|discord\.com\/invite)\/([A-Za-z0-9-]{3,32})/gi),
  ];
  for (const m of matches) {
    const code = m[1];
    if (!code || KNOWN_DIRECTORY_DISCORD_CODES.has(code.toLowerCase())) continue;
    return {
      url: `https://discord.gg/${code}`,
      code: code.toLowerCase(),
    };
  }
  return { url: null, code: null };
}

export function extractOpeningDateAndTime(text: string): {
  opening_date: string | null;
  opening_time: string | null;
  confirmed: boolean;
} {
  let openingDate: string | null = null;
  let openingTime: string | null = null;

  // Prefer date near explicit opening keywords first
  const contextualMatch = text.match(
    /(?:açılış|acilis|opening|launch|start|tarihi|tarihli|tarihinde)[^.!\n]{0,60}?(\d{1,2}[./-]\d{1,2}[./-]202\d|\d{1,2}\s+(?:Ocak|Şubat|Subat|Mart|Nisan|Mayıs|Mayis|Haziran|Temmuz|Ağustos|Agustos|Eylül|Eylul|Ekim|Kasım|Kasim|Aralık|Aralik|January|February|March|April|May|June|July|August|September|October|November|December)\s+202\d|202\d-\d{2}-\d{2})/i
  );

  const rawDateCandidate =
    contextualMatch?.[1] ||
    text.match(/\b(\d{1,2}\s+(?:Ocak|Şubat|Mart|Nisan|Mayıs|Haziran|Temmuz|Ağustos|Eylül|Ekim|Kasım|Aralık)\s+202\d)\b/i)?.[1] ||
    text.match(/\b(\d{1,2}[./-]\d{1,2}[./-]202\d)\b/)?.[1] ||
    text.match(/\b(202\d-\d{2}-\d{2})\b/)?.[1] ||
    null;

  if (rawDateCandidate) {
    const isoMatch = rawDateCandidate.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    const dmyNum = rawDateCandidate.match(/^(\d{1,2})[./-](\d{1,2})[./-](\d{4})$/);
    const dmyWord = rawDateCandidate.match(/^(\d{1,2})\s+([A-Za-zÇĞİÖŞÜçğıöşü]+)\s+(\d{4})$/);

    let y = 0;
    let m = 0;
    let d = 0;

    if (isoMatch) {
      y = Number(isoMatch[1]);
      m = Number(isoMatch[2]);
      d = Number(isoMatch[3]);
    } else if (dmyNum) {
      d = Number(dmyNum[1]);
      m = Number(dmyNum[2]);
      y = Number(dmyNum[3]);
    } else if (dmyWord) {
      d = Number(dmyWord[1]);
      m = TR_MONTHS[dmyWord[2].toLowerCase()] || 0;
      y = Number(dmyWord[3]);
    }

    if (y >= 2024 && y <= 2030 && m >= 1 && m <= 12 && d >= 1 && d <= 31) {
      openingDate = `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    }
  }

  const timeCtx =
    text.match(/(?:saat|açılış|acilis|opening|at)\s*[:.]?\s*([01]?\d|2[0-3]):([0-5]\d)\b/i) ||
    text.match(/\b(1[7-9]|2[0-3]):([03]0)\b/);
  if (timeCtx) {
    openingTime = `${timeCtx[1].padStart(2, '0')}:${timeCtx[2]}`;
  }

  return {
    opening_date: openingDate,
    opening_time: openingTime,
    confirmed: Boolean(openingDate && contextualMatch),
  };
}

export function classifyServerTags(text: string): string[] {
  const lower = text.toLowerCase();
  const tags: string[] = [];

  if (/orta\s*emek/i.test(lower)) tags.push('Orta Emek');
  if (/zor\s*emek|\bhard\s*emek|\bhardcore\b|\b1-99\b.*(?:oldschool|emek|zor)/i.test(lower)) {
    tags.push('Zor');
  }
  if (/\bemek\b|oldschool|bk düşürmeli/i.test(lower) && !tags.includes('Orta Emek')) {
    tags.push('Emek');
  }
  if (/\bfarm\b|55-120|farmlık/i.test(lower)) tags.push('Farm');
  if (/\bpvp\b|wslik|ws'lik|98-99|104-105|düello/i.test(lower)) tags.push('PvP');
  if (/\bpvm\b|boss odaklı/i.test(lower)) tags.push('PvM');
  if (/\bkolay\b|easy|hazır efsun/i.test(lower)) tags.push('Kolay');
  if (/\bglobal\b|international|multilanguage|çok dilli/i.test(lower)) tags.push('Global');

  if (tags.length === 0) tags.push('Diğer');
  return [...new Set(tags)];
}

export function extractMaxLevel(text: string): string | null {
  const range = text.match(/\b(1|55|70|98|104)\s*[-–]\s*(30|55|75|99|105|120|250|300)\b/);
  if (range) return `${range[1]}-${range[2]}`;
  const maxOnly = text.match(/(?:max(?:imum)?|maksimum)\s*(?:seviye|level|lvl)?\s*[:.]?\s*(\d{2,3})\b/i);
  if (maxOnly) return `1-${maxOnly[1]}`;
  return null;
}

export function extractServerFeatures(text: string): string[] {
  const dictionary = [
    ['Çevrimdışı Pazar', /çevrimdışı pazar|offline shop/i],
    ['Ticaret Camı', /ticaret camı/i],
    ['Simya Sistemi', /\bsimya\b|dragon soul/i],
    ['Kuşak Sistemi', /\bkuşak\b|sash/i],
    ['Lycan', /\blycan\b/i],
    ['Otomatik Av', /otomatik av|auto hunt/i],
    ['Biyolog Görevleri', /biyolog/i],
    ['Yohara', /yohara/i],
    ['Zindan Takip', /zindan takip|boss takip/i],
    ['Battle Pass', /battle\s*pass/i],
    ['Multi Dil', /multi\s*lang|çok dilli|global/i],
    ['Lonca Turnuvası', /lonca turnuva/i],
  ] as const;

  const found: string[] = [];
  for (const [label, regex] of dictionary) {
    if (regex.test(text)) found.push(label);
  }
  return found.slice(0, 8);
}

function buildContentFingerprint(input: {
  server_name: string;
  website_url: string | null;
  opening_date: string | null;
  max_level: string | null;
}): string {
  const dom = canonicalDomainFromUrl(input.website_url) || '';
  return [
    input.server_name.toLowerCase().replace(/[^a-z0-9]/g, ''),
    dom,
    input.opening_date || '',
    input.max_level || '',
  ].join('|');
}

function cleanServerNameCandidate(rawTitle: string): string {
  let cleaned = sanitizePlainText(rawTitle, 140);
  // Strip common directory title suffixes
  cleaned = cleaned
    .split(/\s*[|–—]\s*/)[0]
    .replace(/\s+-\s+(?:1-\d+|55-\d+|max\s+\d+|metin2|emek|farm|pvp|orta|global|server|sunucu).*$/i, '')
    .replace(/\s+(?:1-\d{2,3}|55-\d{2,3}|98-99|104-105)\s+(?:orta\s*emek|zor\s*emek|emek|farm|pvp|wslik|kolay|zor|global).*$/i, '')
    .replace(/\s+(?:sunucu profilini incele|serveri incele|tanıtım konusu).*$/i, '')
    .replace(/^[\p{Emoji}\s🔥⚔️🛡️⭐]+/u, '')
    .trim();

  if (cleaned.length > 60) {
    cleaned = cleaned.split(/\s+/).slice(0, 4).join(' ').trim();
  }
  return cleaned;
}

function isLikelyServerName(name: string): boolean {
  if (!name || name.length < 2 || name.length > 55) return false;
  if (NON_SERVER_TITLES_REGEX.test(name)) return false;
  if (/^(https?:|www\.|sayfa \d+|page \d+)/i.test(name)) return false;
  if (/^\d+\s+(?:ocak|şubat|mart|nisan|mayıs|haziran|temmuz|ağustos|eylül|ekim|kasım|aralık)/i.test(name)) {
    return false;
  }
  return /[a-zA-ZçğıöşüÇĞİÖŞÜ]/.test(name);
}

function extractMetaContent(html: string, nameOrProp: string): string | null {
  const escaped = nameOrProp.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const m1 = html.match(
    new RegExp(
      `<meta[^>]+(?:name|property)=["']${escaped}["'][^>]+content=["']([^"']+)["']`,
      'i'
    )
  );
  if (m1?.[1]) return decodeHtmlEntities(m1[1]).trim();
  const m2 = html.match(
    new RegExp(
      `<meta[^>]+content=["']([^"']+)["'][^>]+(?:name|property)=["']${escaped}["']`,
      'i'
    )
  );
  return m2?.[1] ? decodeHtmlEntities(m2[1]).trim() : null;
}

export interface PageParseResult {
  candidates: ExtractedCandidateSignal[];
  detailLinks: string[];
  potentialNewSources: Array<{ url: string; name: string; source_type: 'listing_site' | 'forum' | 'rss' | 'sitemap' }>;
}

export function parseRssOrAtomFeed(xml: string, feedUrl: string): PageParseResult {
  const candidates: ExtractedCandidateSignal[] = [];
  const detailLinks: string[] = [];

  const isAtom = /<feed[\s>]/i.test(xml) && /<entry[\s>]/i.test(xml);
  const blockRegex = isAtom ? /<entry[\s>]([\s\S]*?)<\/entry>/gi : /<item[\s>]([\s\S]*?)<\/item>/gi;

  for (const m of xml.matchAll(blockRegex)) {
    const block = m[1];
    const titleRaw = block.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] || '';
    const linkRaw = isAtom
      ? block.match(/<link[^>]+href=["']([^"']+)["']/i)?.[1] || ''
      : block.match(/<link[^>]*>([\s\S]*?)<\/link>/i)?.[1] || '';
    const descRaw =
      block.match(/<content:encoded[^>]*>([\s\S]*?)<\/content:encoded>/i)?.[1] ||
      block.match(/<description[^>]*>([\s\S]*?)<\/description>/i)?.[1] ||
      block.match(/<summary[^>]*>([\s\S]*?)<\/summary>/i)?.[1] ||
      '';
    const pubDateRaw =
      block.match(/<pubDate[^>]*>([\s\S]*?)<\/pubDate>/i)?.[1] ||
      block.match(/<updated[^>]*>([\s\S]*?)<\/updated>/i)?.[1] ||
      '';

    const title = sanitizePlainText(titleRaw, 180);
    const link = sanitizePlainText(linkRaw, 400);
    const descText = sanitizePlainText(descRaw, 1500);
    const combined = `${title} ${descText} ${pubDateRaw}`;

    if (!isMetin2RelatedText(combined)) continue;

    // Extract outbound official website link if included inside description HTML
    let websiteUrl: string | null = null;
    for (const a of descRaw.matchAll(/href=["'](https?:\/\/[^"']+)["']/gi)) {
      const dom = canonicalDomainFromUrl(a[1]);
      if (dom && !DIRECTORY_AND_SOCIAL_DOMAINS.has(dom)) {
        websiteUrl = a[1];
        break;
      }
    }

    const discord = extractDiscordInvite(descRaw + ' ' + descText);
    const dateInfo = extractOpeningDateAndTime(combined);
    const serverName = cleanServerNameCandidate(title);

    if (link && validateExternalCrawlUrl(link).ok) {
      detailLinks.push(link);
    }

    if (isLikelyServerName(serverName)) {
      const maxLevel = extractMaxLevel(combined);
      const hasRegDl = /\b(kayıt\s*ol|kayit\s*ol|indir|pack\s*indir|client|hemen\s*oyna|açılış|acilis)\b/i.test(
        combined
      );
      candidates.push({
        server_name: serverName,
        observed_title: title || serverName,
        website_url: websiteUrl,
        promotion_url: link || feedUrl,
        discord_url: discord.url,
        opening_date: dateInfo.opening_date,
        opening_time: dateInfo.opening_time,
        opening_date_confirmed: dateInfo.confirmed,
        server_tags: classifyServerTags(combined),
        max_level: maxLevel,
        features: extractServerFeatures(combined),
        description: descText ? descText.slice(0, 600) : null,
        logo_url: null,
        source_url: link || feedUrl,
        has_registration_or_download: hasRegDl,
        content_fingerprint: buildContentFingerprint({
          server_name: serverName,
          website_url: websiteUrl,
          opening_date: dateInfo.opening_date,
          max_level: maxLevel,
        }),
      });
    }

    if (candidates.length >= 25) break;
  }

  return { candidates, detailLinks: detailLinks.slice(0, 12), potentialNewSources: [] };
}

export function parseSitemapXml(xml: string, baseUrl: string): { urls: string[] } {
  const urls: string[] = [];
  for (const m of xml.matchAll(/<loc[^>]*>([\s\S]*?)<\/loc>/gi)) {
    const raw = decodeHtmlEntities(m[1]).trim();
    if (!raw || !validateExternalCrawlUrl(raw).ok) continue;
    if (
      /server|sunucu|mt2|metin2|aralik|kasim|ocak|subat|mart|pvp|emek|farm/i.test(raw) &&
      !/\.(jpg|jpeg|png|webp|gif|svg|css|js|pdf)$/i.test(raw)
    ) {
      urls.push(raw);
    }
    if (urls.length >= 25) break;
  }
  return { urls };
}

export function extractCandidateFromDetailHtml(html: string, pageUrl: string): ExtractedCandidateSignal | null {
  const title =
    extractMetaContent(html, 'og:title') ||
    sanitizePlainText(html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] || '', 180);
  const ogDesc =
    extractMetaContent(html, 'og:description') || extractMetaContent(html, 'description') || '';
  const ogImgRaw = extractMetaContent(html, 'og:image');

  const bodyPlain = sanitizePlainText(
    html
      .replace(/<header[\s\S]*?<\/header>/gi, ' ')
      .replace(/<nav[\s\S]*?<\/nav>/gi, ' ')
      .replace(/<footer[\s\S]*?<\/footer>/gi, ' '),
    5000
  );

  const fullText = `${title} ${ogDesc} ${bodyPlain}`;
  if (!isMetin2RelatedText(fullText)) {
    return null;
  }

  const pageDomain = canonicalDomainFromUrl(pageUrl);
  const serverName = cleanServerNameCandidate(title);
  if (!isLikelyServerName(serverName)) {
    return null;
  }

  // Extract official external website URL (not the directory itself, not social networks)
  let websiteUrl: string | null = null;
  for (const a of html.matchAll(/<a[^>]+href=["'](https?:\/\/[^"']+)["'][^>]*>([\s\S]{0,160}?)<\/a>/gi)) {
    const href = decodeHtmlEntities(a[1]).trim();
    const dom = canonicalDomainFromUrl(href);
    if (!dom || dom === pageDomain || DIRECTORY_AND_SOCIAL_DOMAINS.has(dom)) continue;
    // Check anchor context or domain heuristic
    const anchorText = sanitizePlainText(a[2], 80).toLowerCase();
    const nameToken = serverName.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 6);
    if (
      /site|web|kayıt|kayit|register|indir|oyna|anasayfa|resmi/i.test(anchorText) ||
      (nameToken.length >= 3 && dom.includes(nameToken)) ||
      /mt2|metin2|2\.(com|org|net|gg|io|tr)/i.test(dom)
    ) {
      websiteUrl = href;
      break;
    }
    if (!websiteUrl && !/google|cloudflare|apple|microsoft|yandex/i.test(dom)) {
      websiteUrl = href;
    }
  }

  const discord = extractDiscordInvite(html);
  const dateInfo = extractOpeningDateAndTime(`${title} ${ogDesc} ${bodyPlain.slice(0, 2200)}`);

  let logoUrl: string | null = null;
  if (ogImgRaw) {
    try {
      const resolved = new URL(ogImgRaw, pageUrl).toString();
      if (validateExternalCrawlUrl(resolved).ok && !/og-images\.png$|default-og/i.test(resolved)) {
        logoUrl = resolved;
      }
    } catch {
      // ignore invalid image url
    }
  }

  const desc = ogDesc ? sanitizePlainText(ogDesc, 600) : bodyPlain.slice(0, 400) || null;
  const maxLevel = extractMaxLevel(fullText);
  const hasRegDl = /\b(kayıt\s*ol|kayit\s*ol|oyunu\s*indir|pack\s*indir|full\s*client|hemen\s*oyna|açılış|acilis)\b/i.test(
    fullText
  );

  return {
    server_name: serverName,
    observed_title: title || serverName,
    website_url: websiteUrl,
    promotion_url: pageUrl,
    discord_url: discord.url,
    opening_date: dateInfo.opening_date,
    opening_time: dateInfo.opening_time,
    opening_date_confirmed: dateInfo.confirmed,
    server_tags: classifyServerTags(fullText),
    max_level: maxLevel,
    features: extractServerFeatures(fullText),
    description: desc,
    logo_url: logoUrl,
    source_url: pageUrl,
    has_registration_or_download: hasRegDl,
    content_fingerprint: buildContentFingerprint({
      server_name: serverName,
      website_url: websiteUrl,
      opening_date: dateInfo.opening_date,
      max_level: maxLevel,
    }),
  };
}

export function parseDirectoryIndexHtml(html: string, pageUrl: string): PageParseResult {
  const candidates: ExtractedCandidateSignal[] = [];
  const detailLinks = new Set<string>();
  const potentialSources = new Map<
    string,
    { url: string; name: string; source_type: 'listing_site' | 'forum' | 'rss' | 'sitemap' }
  >();

  let pageOrigin = '';
  let pageDomain: string | null = null;
  try {
    const parsed = new URL(pageUrl);
    pageOrigin = parsed.origin;
    pageDomain = parsed.hostname.toLowerCase().replace(/^www\./, '');
  } catch {
    return { candidates: [], detailLinks: [], potentialNewSources: [] };
  }

  // Detect alternate RSS link on the page
  for (const rss of html.matchAll(
    /<link[^>]+type=["']application\/(?:rss|atom)\+xml["'][^>]+href=["']([^"']+)["']/gi
  )) {
    try {
      const resolved = new URL(decodeHtmlEntities(rss[1]), pageOrigin).toString();
      if (validateExternalCrawlUrl(resolved).ok) {
        potentialSources.set(resolved, {
          url: resolved,
          name: `${pageDomain || 'Metin2'} RSS Akışı`,
          source_type: 'rss',
        });
      }
    } catch {
      // ignore
    }
  }

  // Strip nav/header/footer noise when hunting server detail links
  const cleanedBody = html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<nav[\s\S]*?<\/nav>/gi, ' ')
    .replace(/<footer[\s\S]*?<\/footer>/gi, ' ');

  for (const a of cleanedBody.matchAll(/<a[^>]+href=["']([^"']+)["'][^>]*>([\s\S]{0,600}?)<\/a>/gi)) {
    const rawHref = decodeHtmlEntities(a[1]).trim();
    if (!rawHref || /^(#|javascript:|mailto:|tel:)/i.test(rawHref)) continue;

    let resolvedUrl: string;
    try {
      resolvedUrl = new URL(rawHref, pageUrl).toString();
    } catch {
      continue;
    }

    const valid = validateExternalCrawlUrl(resolvedUrl);
    if (!valid.ok) continue;

    const targetDom = valid.url.hostname.toLowerCase().replace(/^www\./, '');
    const anchorText = sanitizePlainText(a[2], 200);
    const pathLower = valid.url.pathname.toLowerCase();

    // Same-domain detail page / weekly opening list detection
    if (targetDom === pageDomain) {
      const isSkipPath =
        /\/(giris|kayit|register|login|iletisim|hakkimizda|gizlilik|reklam|sunucu-ekle|blog|wiki|sozluk|wallpaper|icon|oy-ver|api\/)/i.test(
          pathLower
        );
      if (isSkipPath) continue;

      const looksLikeServerDetail =
        /\/(?:server|sunucular|sunucu|konu|threads?|ilan)\/[a-z0-9çğıöşü._-]+/i.test(pathLower) ||
        /\/metin2-serverler\/\d+-[a-z]+-202\d/i.test(pathLower);

      if (looksLikeServerDetail && valid.url.pathname !== new URL(pageUrl).pathname) {
        detailLinks.add(resolvedUrl);
      }
      continue;
    }

    // External Metin2 server homepage or potential new Metin2 listing directory
    if (!DIRECTORY_AND_SOCIAL_DOMAINS.has(targetDom)) {
      if (
        /metin2|pvpserver|serverler|pvpler/i.test(targetDom) &&
        /liste|tanitim|tanıtım|rehber|serverler|forum/i.test(`${targetDom} ${anchorText}`) &&
        !/register|kayit|panel|oyna/i.test(pathLower)
      ) {
        potentialSources.set(valid.url.origin, {
          url: valid.url.origin,
          name: targetDom,
          source_type: /forum/i.test(targetDom + anchorText) ? 'forum' : 'listing_site',
        });
      } else if (
        anchorText.length >= 3 &&
        anchorText.length <= 120 &&
        !/^(https?:\/\/|instagram|facebook|youtube|discord)/i.test(anchorText) &&
        isMetin2RelatedText(`${anchorText} ${targetDom}`)
      ) {
        const sName = cleanServerNameCandidate(anchorText);
        if (isLikelyServerName(sName)) {
          const d = extractOpeningDateAndTime(anchorText);
          const maxLevel = extractMaxLevel(anchorText);
          candidates.push({
            server_name: sName,
            observed_title: anchorText,
            website_url: resolvedUrl,
            promotion_url: pageUrl,
            discord_url: null,
            opening_date: d.opening_date,
            opening_time: d.opening_time,
            opening_date_confirmed: d.confirmed,
            server_tags: classifyServerTags(anchorText),
            max_level: maxLevel,
            features: extractServerFeatures(anchorText),
            description: null,
            logo_url: null,
            source_url: pageUrl,
            has_registration_or_download: /\b(kayıt|indir|oyna|açılış)\b/i.test(anchorText),
            content_fingerprint: buildContentFingerprint({
              server_name: sName,
              website_url: resolvedUrl,
              opening_date: d.opening_date,
              max_level: maxLevel,
            }),
          });
        }
      }
    }
  }

  // If this page itself looks like a single server detail page (not just a directory index), extract it too
  if (detailLinks.size === 0) {
    const single = extractCandidateFromDetailHtml(html, pageUrl);
    if (single) candidates.push(single);
  }

  return {
    candidates: candidates.slice(0, 20),
    detailLinks: [...detailLinks].slice(0, 15),
    potentialNewSources: [...potentialSources.values()].slice(0, 5),
  };
}

export async function verifyWebsiteReachability(
  websiteUrl: string | null,
  timeoutMs = 3500,
  onSubrequest?: () => boolean
): Promise<boolean> {
  if (!websiteUrl) return false;
  const check = validateExternalCrawlUrl(websiteUrl);
  if (!check.ok) return false;
  const headRes = await safeFetchExternal(check.url.toString(), {
    method: 'HEAD',
    timeoutMs,
    onSubrequest,
  });
  if (headRes.ok) return true;
  if (headRes.status === 405 || headRes.status === 501) {
    const getRes = await safeFetchExternal(check.url.toString(), {
      method: 'GET',
      timeoutMs,
      onSubrequest,
    });
    return getRes.ok;
  }
  return false;
}

export function computeConfidenceScore(input: {
  sourceReliability: number;
  websiteUrl: string | null;
  websiteReachable: boolean;
  promotionUrl: string | null;
  openingDateConfirmed: boolean;
  hasOpeningDate: boolean;
  discordUrl: string | null;
  sourceCount: number;
  conflictsCount: number;
}): {
  score: number;
  verificationStatus: 'unverified' | 'partial' | 'verified' | 'conflicted';
} {
  let score = 0;

  // 1. Source reliability (0-25 pts)
  score += Math.round(Math.min(Math.max(input.sourceReliability, 0), 100) * 0.25);

  // 2. Website reachability (up to 20 pts)
  if (input.websiteUrl && input.websiteReachable) {
    score += 20;
  } else if (input.websiteUrl) {
    score += 8;
  }

  // 3. Dedicated promotion page (10 pts)
  if (input.promotionUrl) {
    score += 10;
  }

  // 4. Opening date confirmation (15 pts confirmed, 7 pts extracted date)
  if (input.openingDateConfirmed) {
    score += 15;
  } else if (input.hasOpeningDate) {
    score += 7;
  }

  // 5. Discord & consistency (up to 15 pts)
  if (input.discordUrl) {
    score += 10;
    if (input.websiteUrl) score += 5;
  }

  // 6. Multi-source independent corroboration (up to 15 pts)
  if (input.sourceCount > 1) {
    score += Math.min((input.sourceCount - 1) * 10, 15);
  }

  // 7. Penalty for unresolved conflicting data
  if (input.conflictsCount > 0) {
    score -= Math.min(input.conflictsCount * 10, 20);
  }

  const bounded = Math.max(0, Math.min(100, score));

  let verificationStatus: 'unverified' | 'partial' | 'verified' | 'conflicted' = 'unverified';
  if (input.conflictsCount > 0) {
    verificationStatus = 'conflicted';
  } else if (bounded >= 65 && input.websiteReachable && (input.hasOpeningDate || input.discordUrl)) {
    verificationStatus = 'verified';
  } else if (bounded >= 40) {
    verificationStatus = 'partial';
  }

  return { score: bounded, verificationStatus };
}

export function computeMissingFields(input: {
  website_url: string | null;
  discord_url: string | null;
  opening_date: string | null;
  max_level: string | null;
  description: string | null;
  logo_url: string | null;
}): string[] {
  const missing: string[] = [];
  if (!input.website_url) missing.push('Web Sitesi');
  if (!input.discord_url) missing.push('Discord');
  if (!input.opening_date) missing.push('Açılış Tarihi');
  if (!input.max_level) missing.push('Maksimum Seviye');
  if (!input.description) missing.push('Açıklama');
  if (!input.logo_url) missing.push('Logo / Görsel');
  return missing;
}

export function extractDuckDuckGoDiscoveryLinks(html: string): Array<{ url: string; title: string; snippet: string }> {
  const results: Array<{ url: string; title: string; snippet: string }> = [];
  for (const m of html.matchAll(
    /<a[^>]+class=["'][^"']*result__a[^"']*["'][^>]+href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi
  )) {
    let target = decodeHtmlEntities(m[1]).trim();
    if (target.includes('uddg=')) {
      try {
        const u = new URL(target.startsWith('//') ? `https:${target}` : target);
        const uddg = u.searchParams.get('uddg');
        if (uddg) target = uddg;
      } catch {
        // ignore
      }
    }
    const title = sanitizePlainText(m[2], 140);
    if (validateExternalCrawlUrl(target).ok && isMetin2RelatedText(`${title} ${target}`)) {
      results.push({ url: target, title, snippet: title });
    }
    if (results.length >= 10) break;
  }
  return results;
}
