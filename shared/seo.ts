import { parseTimestampUtcMs } from './timezone.ts';

export const CANONICAL_ORIGIN = 'https://serverbul.com';
export const DEFAULT_OG_IMAGE = `${CANONICAL_ORIGIN}/src/assets/images/hero_citadel_banner_1796015545194.jpg`;
export const SITE_LOGO_URL = `${CANONICAL_ORIGIN}/favicon.svg`;

const openingDateFormatter = new Intl.DateTimeFormat('tr-TR', {
  timeZone: 'Europe/Istanbul',
  day: 'numeric',
  month: 'long',
  year: 'numeric',
});

export function slugifyTr(input: string): string {
  const map: Record<string, string> = {
    ç: 'c',
    Ç: 'c',
    ğ: 'g',
    Ğ: 'g',
    ı: 'i',
    İ: 'i',
    ö: 'o',
    Ö: 'o',
    ş: 's',
    Ş: 's',
    ü: 'u',
    Ü: 'u',
  };
  return (
    input
      .split('')
      .map((ch) => map[ch] ?? ch)
      .join('')
      .toLowerCase()
      .trim()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 72) || 'sunucu'
  );
}

export function resolveAbsoluteSeoImageUrl(rawUrl?: string | null): string {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed) return DEFAULT_OG_IMAGE;
  if (trimmed.startsWith('/') && !trimmed.startsWith('//') && !trimmed.includes('..')) {
    return `${CANONICAL_ORIGIN}${trimmed}`;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
  } catch {
    // Fall back to default brand image if invalid
  }
  return DEFAULT_OG_IMAGE;
}

export function formatSeoOpeningDate(value?: string | null): string | null {
  if (!value) return null;
  const ms = parseTimestampUtcMs(value);
  if (ms === null || !Number.isFinite(ms)) return null;
  return openingDateFormatter.format(new Date(ms));
}

function toIsoDateOrUndefined(value?: string | null): string | undefined {
  if (!value) return undefined;
  const ms = parseTimestampUtcMs(value);
  if (ms === null || !Number.isFinite(ms)) return undefined;
  return new Date(ms).toISOString();
}

export interface ServerSeoInput {
  name: string;
  slug?: string | null;
  server_type?: string | null;
  level_range?: string | null;
  opening_date?: string | null;
  status?: string | null;
  short_description?: string | null;
  cover_image?: string | null;
  website_url?: string | null;
  published_at?: string | null;
  listing_starts_at?: string | null;
  created_at?: string | null;
}

export interface PageSeoConfig {
  title: string;
  description: string;
  canonicalUrl?: string;
  robots: 'index, follow' | 'noindex, nofollow';
  ogType?: 'website' | 'article';
  imageUrl?: string;
  jsonLd?: Record<string, unknown> | null;
}

export function buildServerSeoMetadata(server: ServerSeoInput): {
  slug: string;
  canonicalUrl: string;
  title: string;
  description: string;
  imageUrl: string;
  openingDateText: string | null;
  jsonLd: Record<string, unknown>;
} {
  const cleanName = String(server.name || '').trim() || 'Metin2 Sunucusu';
  const rawSlug = String(server.slug || '').trim().replace(/^\/+|\/+$/g, '');
  const cleanSlug = rawSlug && !rawSlug.includes('/') ? rawSlug : slugifyTr(cleanName);
  const canonicalUrl = `${CANONICAL_ORIGIN}/sunucular/${encodeURIComponent(cleanSlug)}`;

  const cleanType = String(server.server_type || '').trim();
  const typePhrase = cleanType
    ? /server/i.test(cleanType)
      ? `Metin2 ${cleanType}`
      : `Metin2 ${cleanType} Server`
    : 'Metin2 Private Server';

  const openingDateText = formatSeoOpeningDate(server.opening_date);
  const cleanLevel = String(server.level_range || '').trim();
  const cleanShortDesc = String(server.short_description || '').replace(/\s+/g, ' ').trim();

  const title = openingDateText
    ? `${cleanName} – ${typePhrase} Tanıtımı ve Açılış Tarihi | Server Bul`
    : `${cleanName} – ${typePhrase} Tanıtımı ve Özellikleri | Server Bul`;

  const detailParts: string[] = [];
  if (cleanType) detailParts.push(cleanType);
  if (cleanLevel) detailParts.push(`${cleanLevel} seviye`);
  const bracketSummary = detailParts.length > 0 ? ` (${detailParts.join(', ')})` : '';

  let description = openingDateText
    ? `${cleanName}${bracketSummary} sunucu özellikleri, ${openingDateText} açılış tarihi ve güncel tanıtım bilgilerini Server Bul üzerinden inceleyin.`
    : `${cleanName}${bracketSummary} sunucu özellikleri, oyun sistemi ve güncel tanıtım bilgilerini Server Bul üzerinden inceleyin.`;

  if (description.length > 165 && cleanShortDesc && cleanShortDesc.length >= 40) {
    description = `${cleanName} (${cleanType || 'Metin2'}): ${cleanShortDesc}`.slice(0, 158).trim();
  }

  const imageUrl = resolveAbsoluteSeoImageUrl(server.cover_image);
  const datePublished =
    toIsoDateOrUndefined(server.published_at) ||
    toIsoDateOrUndefined(server.listing_starts_at) ||
    toIsoDateOrUndefined(server.created_at);

  let safeWebsite: string | undefined;
  const rawWeb = String(server.website_url || '').trim();
  if (rawWeb) {
    try {
      const parsed = new URL(rawWeb);
      if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
        safeWebsite = parsed.toString();
      }
    } catch {
      safeWebsite = undefined;
    }
  }

  const aboutEntity: Record<string, unknown> = {
    '@type': 'Thing',
    name: cleanName,
    description: cleanShortDesc || description,
  };
  if (safeWebsite) {
    aboutEntity.sameAs = safeWebsite;
  }

  const webPageEntity: Record<string, unknown> = {
    '@type': 'WebPage',
    '@id': `${canonicalUrl}#webpage`,
    url: canonicalUrl,
    name: title,
    description,
    inLanguage: 'tr',
    isPartOf: {
      '@type': 'WebSite',
      '@id': `${CANONICAL_ORIGIN}/#website`,
      name: 'Server Bul',
      url: CANONICAL_ORIGIN,
    },
    primaryImageOfPage: {
      '@type': 'ImageObject',
      url: imageUrl,
    },
    about: aboutEntity,
  };
  if (datePublished) {
    webPageEntity.datePublished = datePublished;
  }

  const categoryPage = cleanType
    ? SEO_COLLECTION_PAGES.find(
        (p) => p.categoryName && p.categoryName.toLowerCase() === cleanType.toLowerCase()
      )
    : undefined;

  const breadcrumbItems: Array<Record<string, unknown>> = [
    {
      '@type': 'ListItem',
      position: 1,
      name: 'Ana Sayfa',
      item: `${CANONICAL_ORIGIN}/`,
    },
    {
      '@type': 'ListItem',
      position: 2,
      name: 'Sunucular',
      item: `${CANONICAL_ORIGIN}/sunucular`,
    },
  ];
  if (categoryPage) {
    breadcrumbItems.push({
      '@type': 'ListItem',
      position: 3,
      name: categoryPage.breadcrumbLabel,
      item: `${CANONICAL_ORIGIN}${categoryPage.path}`,
    });
    breadcrumbItems.push({
      '@type': 'ListItem',
      position: 4,
      name: cleanName,
      item: canonicalUrl,
    });
  } else {
    breadcrumbItems.push({
      '@type': 'ListItem',
      position: 3,
      name: cleanName,
      item: canonicalUrl,
    });
  }

  const jsonLd: Record<string, unknown> = {
    '@context': 'https://schema.org',
    '@graph': [
      webPageEntity,
      {
        '@type': 'BreadcrumbList',
        itemListElement: breadcrumbItems,
      },
    ],
  };

  return {
    slug: cleanSlug,
    canonicalUrl,
    title,
    description,
    imageUrl,
    openingDateText,
    jsonLd,
  };
}

export function buildHomeJsonLd(): Record<string, unknown> {
  return {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'Organization',
        '@id': `${CANONICAL_ORIGIN}/#organization`,
        name: 'Server Bul',
        alternateName: 'SERVER BUL',
        url: CANONICAL_ORIGIN,
        logo: {
          '@type': 'ImageObject',
          url: SITE_LOGO_URL,
        },
        description:
          'Yeni Dünyalar. Yeni Maceralar. Türkiye Metin2 private server topluluğu için doğrulanmış sunucu rehberi, açılış takvimi ve şeffaf reklam platformu.',
      },
      {
        '@type': 'WebSite',
        '@id': `${CANONICAL_ORIGIN}/#website`,
        url: `${CANONICAL_ORIGIN}/`,
        name: 'Server Bul',
        inLanguage: 'tr',
        publisher: {
          '@id': `${CANONICAL_ORIGIN}/#organization`,
        },
        potentialAction: {
          '@type': 'SearchAction',
          target: {
            '@type': 'EntryPoint',
            urlTemplate: `${CANONICAL_ORIGIN}/sunucular?q={search_term_string}`,
          },
          'query-input': 'required name=search_term_string',
        },
      },
    ],
  };
}

export function buildDirectoryJsonLd(
  servers: Array<{ name: string; slug: string }>
): Record<string, unknown> {
  const itemListElement = servers
    .filter((s) => Boolean(s.slug && s.name))
    .slice(0, 50)
    .map((s, idx) => ({
      '@type': 'ListItem',
      position: idx + 1,
      name: String(s.name).trim(),
      url: `${CANONICAL_ORIGIN}/sunucular/${encodeURIComponent(String(s.slug).trim())}`,
    }));

  return {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'CollectionPage',
        '@id': `${CANONICAL_ORIGIN}/sunucular#webpage`,
        url: `${CANONICAL_ORIGIN}/sunucular`,
        name: 'Sunucu Rehberi – Server Bul Metin2 Private Server Listesi',
        description:
          'Metin2 private serverları türüne, açılış tarihine ve durumuna göre filtreleyin, en yeni ve popüler sunucuları keşfedin.',
        inLanguage: 'tr',
        isPartOf: {
          '@type': 'WebSite',
          '@id': `${CANONICAL_ORIGIN}/#website`,
          name: 'Server Bul',
          url: CANONICAL_ORIGIN,
        },
      },
      {
        '@type': 'ItemList',
        name: 'Güncel Metin2 Private Server Listesi',
        numberOfItems: itemListElement.length,
        itemListElement,
      },
      {
        '@type': 'BreadcrumbList',
        itemListElement: [
          {
            '@type': 'ListItem',
            position: 1,
            name: 'Ana Sayfa',
            item: `${CANONICAL_ORIGIN}/`,
          },
          {
            '@type': 'ListItem',
            position: 2,
            name: 'Sunucular',
            item: `${CANONICAL_ORIGIN}/sunucular`,
          },
        ],
      },
    ],
  };
}

export function buildWebPageJsonLd(opts: {
  path: string;
  title: string;
  description: string;
  breadcrumbLabel: string;
}): Record<string, unknown> {
  const cleanPath = opts.path.startsWith('/') ? opts.path : `/${opts.path}`;
  const canonicalUrl = `${CANONICAL_ORIGIN}${cleanPath}`;
  return {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'WebPage',
        '@id': `${canonicalUrl}#webpage`,
        url: canonicalUrl,
        name: opts.title,
        description: opts.description,
        inLanguage: 'tr',
        isPartOf: {
          '@type': 'WebSite',
          '@id': `${CANONICAL_ORIGIN}/#website`,
          name: 'Server Bul',
          url: CANONICAL_ORIGIN,
        },
      },
      {
        '@type': 'BreadcrumbList',
        itemListElement: [
          {
            '@type': 'ListItem',
            position: 1,
            name: 'Ana Sayfa',
            item: `${CANONICAL_ORIGIN}/`,
          },
          {
            '@type': 'ListItem',
            position: 2,
            name: opts.breadcrumbLabel,
            item: canonicalUrl,
          },
        ],
      },
    ],
  };
}

export interface SeoCollectionFilterConfig {
  type: string;
  status: string;
  dateFilter: string;
  sort: string;
}

export interface SeoFaqItem {
  question: string;
  answer: string;
}

export interface SeoCollectionPageConfig {
  path: string;
  title: string;
  description: string;
  h1: string;
  subtitle: string;
  breadcrumbLabel: string;
  shortNavLabel: string;
  jsonLdListName: string;
  categoryName?: string;
  filter: SeoCollectionFilterConfig;
  introHeading: string;
  introParagraphs: string[];
  faq: SeoFaqItem[];
}

export const SEO_COLLECTION_PAGES: SeoCollectionPageConfig[] = [
  {
    path: '/metin2-pvp-serverler',
    title: 'Metin2 PvP Serverler – Güncel PvP Server Listesi | Server Bul',
    description:
      'Güncel Metin2 PvP serverler listesini inceleyin. Lonca savaşları, turnuvalar ve rekabetçi PvP Metin2 server tanıtımlarını Server Bul üzerinden keşfedin.',
    h1: 'Metin2 PvP Serverler',
    subtitle: 'Rekabetçi lonca savaşları, turnuvalar ve hızlı gelişim sunan güncel Metin2 PvP sunucuları.',
    breadcrumbLabel: 'Metin2 PvP Serverler',
    shortNavLabel: 'PvP Serverler',
    jsonLdListName: 'Güncel Metin2 PvP Serverler Listesi',
    categoryName: 'PvP',
    filter: { type: 'PvP', status: 'all', dateFilter: 'all', sort: 'featured' },
    introHeading: 'Metin2 PvP Serverler Hakkında',
    introParagraphs: [
      'Metin2 PvP serverler kategorisinde; hızlı seviye atlama, dengeli karakter sınıfları, lonca savaşları ve düzenli turnuvalar üzerine kurulu aktif Metin2 PvP sunucuları bir arada listelenir. Uzun süren farm süreçleri yerine doğrudan düello, alan boss mücadelesi ve toplu savaş deneyimi arayan oyuncular için sunucu özellikleri, seviye aralıkları, açılış tarihleri ve oyun oranları şeffaf biçimde sunulur.',
      'Server Bul üzerinde listelenen her Metin2 PvP server kaydı, güncel durumu ve topluluk oylarıyla birlikte takip edilir. Açık olan sunuculara anında katılabilir, yaklaşan açılışlar için geri sayımı inceleyebilir ve resmi web sitesi ile Discord bağlantılarına tek sayfadan ulaşabilirsiniz. Oyun tarzınıza uygun güncel PvP sunucularını karşılaştırarak rekabet dolu arenalarda hemen yerinizi alın.',
    ],
    faq: [
      {
        question: 'Metin2 PvP server ile klasik emek server arasındaki temel fark nedir?',
        answer:
          'PvP odaklı sunucularda karakter gelişimi çok daha hızlıdır; oyuncular saatlerce eşya düşürmek yerine doğrudan düello, lonca savaşı ve turnuva rekabetine hazırlanır.',
      },
      {
        question: 'PvP server seçerken seviye aralığı ve oranlar neden incelenmelidir?',
        answer:
          'Örneğin 55-120 veya 98-99 gibi seviye sınırları, hasar dengesini ve turnuva kurgusunu belirler. Sunucu detay sayfasından seviye aralığını ve EXP/drop oranlarını görerek beklentinize uygun yapıyı seçebilirsiniz.',
      },
      {
        question: 'Lonca turnuvaları olan aktif PvP sunucularını nasıl bulabilirim?',
        answer:
          'Bu sayfadaki sunucu kartlarından "Detayları İncele" bağlantısına tıklayarak sunucunun turnuva, düello ve sistem tanıtımlarını okuyabilir, resmi Discord kanallarına geçebilirsiniz.',
      },
      {
        question: 'Açılmamış bir PvP sunucusunun kesin başlangıç saatini nereden görebilirim?',
        answer:
          'Yaklaşan açılış statüsündeki her sunucunun detay sayfasında gerçek açılış tarihine bağlı canlı geri sayım sayacı bulunur.',
      },
    ],
  },
  {
    path: '/metin2-emek-server',
    title: 'Metin2 Emek Server – Güncel Emek Serverler | Server Bul',
    description:
      'En güncel Metin2 Emek server listesini keşfedin. 1-99 ve 1-105 klasik emek server açılış tarihleri, drop oranları ve detayları Server Bul rehberinde.',
    h1: 'Metin2 Emek Server Listesi',
    subtitle: 'Klasik 1-99 ve 1-105 seviyesinde uzun soluklu, dengeli ticaret ekonomisine sahip emek sunucuları.',
    breadcrumbLabel: 'Metin2 Emek Server',
    shortNavLabel: 'Emek Server',
    jsonLdListName: 'Güncel Metin2 Emek Server Listesi',
    categoryName: 'Emek',
    filter: { type: 'Emek', status: 'all', dateFilter: 'all', sort: 'featured' },
    introHeading: 'Metin2 Emek Server Rehberi',
    introParagraphs: [
      'Metin2 Emek server seçenekleri; klasik 1-99 ve 1-105 seviye aralıklarında, ilerlemenin sabır, planlama ve stratejiyle şekillendiği uzun soluklu oyun yapılarını bir araya getirir. Beceri kitabı düşürme, eşya geliştirme, biyolog görevleri ve dengeli pazar ekonomisi gibi temel dinamikleri koruyan bu sunucularda, gerçek ticaret değeri ve kalıcı topluluk rekabeti ön planda tutulur.',
      'Bu sayfada aktif ve yakında açılacak Metin2 Emek server projelerinin EXP, eşya drop ve yang oranlarını ayrıntılı biçimde karşılaştırabilirsiniz. Her sunucu kartı üzerinden tanıtım detaylarına, kesin açılış takvimine, seviye aralıklarına, resmi web sitesi ve Discord bağlantılarına, ayrıca topluluk oylarına ulaşarak uzun süre keyifle oynayabileceğiniz güvenilir emek sunucularını kolayca seçip hemen oyuna başlayabilirsiniz.',
    ],
    faq: [
      {
        question: '1-99 ve 1-105 Metin2 Emek server yapıları arasında ne fark vardır?',
        answer:
          '1-99 yapılar saf nostalji ve sade eşya dönüşümü sunarken, 1-105 sunucularda beta haritalar, ek zindanlar ve ileri seviye eşya yükseltmeleri daha belirgindir.',
      },
      {
        question: 'Emek serverlerde EXP, drop ve yang oranları nasıl yorumlanmalıdır?',
        answer:
          'Oranların makul seviyede tutulması pazar ekonomisini ve düşen eşyaların değerini korur. Yüksek oranlı sunucularda ilerleme hızlanır ancak ticaret döngüsü daha kısa sürede doygunluğa ulaşabilir.',
      },
      {
        question: 'Uzun ömürlü bir Metin2 Emek server seçerken nelere dikkat etmeliyim?',
        answer:
          'Açık paylaşılan sistem detayları, aktif Discord topluluğu, net açılış tarihi ve oyuncu oyları sunucunun istikrarı hakkında güçlü ipuçları verir.',
      },
      {
        question: 'Daha düşük drop oranlı nostaljik sunucular hangi listede yer alır?',
        answer:
          'Çok daha zorlu gelişim ve düşük oranlı klasik yapı arıyorsanız Zor Emek kategorisini, dengeli tempoyu tercih ediyorsanız Orta Emek listesini inceleyebilirsiniz.',
      },
    ],
  },
  {
    path: '/metin2-farm-server',
    title: 'Metin2 Farm Server – Güncel Farm Serverler | Server Bul',
    description:
      'Metin2 Farm server listesi ile boss, metin taşı ve zindan odaklı güncel sunucuları inceleyin. Açılış tarihleri ve oran bilgileri Server Bul üzerinde.',
    h1: 'Metin2 Farm Server Listesi',
    subtitle: 'Yüksek metin taşı, zindan ve boss odaklı ekipman geliştirme sunucuları.',
    breadcrumbLabel: 'Metin2 Farm Server',
    shortNavLabel: 'Farm Server',
    jsonLdListName: 'Güncel Metin2 Farm Server Listesi',
    categoryName: 'Farm',
    filter: { type: 'Farm', status: 'all', dateFilter: 'all', sort: 'featured' },
    introHeading: 'Metin2 Farm Server Yapısı',
    introParagraphs: [
      'Metin2 Farm server dünyası; metin taşı kesimi, bireysel ve grup zindanları, yüksek hasarlı boss avları ve hızlı ekipman geliştirme döngüsünü seven oyuncular için özel olarak tasarlanmış sunucuları kapsar. Oyunculara kısa sürede verimli kaynak toplama, kostüm, kuşak ve simya sistemlerini geliştirme, tılsım güçlendirme ve aktif pazar ticareti kurma imkânı sunar.',
      'Server Bul Farm sunucu listesinde aktif projelerin yanı sıra açılışı yaklaşan yeni farm sunucularını da güncel tarih sırasıyla görüntüleyebilirsiniz. Sunucu detay sayfalarında drop oranlarını, seviye sınırlarını, başlangıç ekipmanlarını, resmi web sitesi ile Discord bağlantılarını ve topluluk değerlendirmelerini inceleyerek farm odaklı oyun tarzınıza en uygun güncel sunucuya tek tıkla ve güvenle doğrudan geçiş yapabilirsiniz.',
    ],
    faq: [
      {
        question: 'Metin2 Farm serverlerde oyun döngüsü nasıl işler?',
        answer:
          'Oyun akışı yoğun metin taşı kesimi, bireysel veya grup zindanları ve dünya bossları üzerine kuruludur. Elde edilen sandık ve yükseltme malzemeleriyle hasar artışı ve ticaret hızlanır.',
      },
      {
        question: 'Farm sunucularında başlangıç seviyesi genellikle kaçtır?',
        answer:
          'Çoğu Farm server 1-105 veya 55-120 aralığında açılır ve oyuncuya ilk metin haritalarında verimli hasar çıkarabileceği temel başlangıç ekipmanları sağlar.',
      },
      {
        question: 'Tek başına (solo) oynayanlar için Farm server uygun mudur?',
        answer:
          'Evet. Birçok modern Farm server solo zindan girişleri, otomatik av yardımcıları ve hızlı metin yenilenme süreleri sayesinde tekil oyunculara da yüksek ilerleme imkânı tanır.',
      },
      {
        question: 'Farm sunucularının güncel oranlarını karşılaştırabilir miyim?',
        answer:
          'Listelenen her Farm sunucusunun EXP, eşya drop ve yang oranlarını sunucu detay sayfalarından yan yana inceleyebilirsiniz.',
      },
    ],
  },
  {
    path: '/metin2-orta-emek-server',
    title: 'Metin2 Orta Emek Server Listesi ve Açılışlar | Server Bul',
    description:
      'Dengeli gelişim ve rekabet sunan Metin2 Orta Emek server listesini inceleyin. Güncel açılış tarihleri, drop oranları ve tanıtımlar Server Bul ile burada.',
    h1: 'Metin2 Orta Emek Server Listesi',
    subtitle: 'Hem farm keyfini hem de dengeli PvP rekabetini bir araya getiren orta emek sunucuları.',
    breadcrumbLabel: 'Metin2 Orta Emek Server',
    shortNavLabel: 'Orta Emek',
    jsonLdListName: 'Güncel Metin2 Orta Emek Server Listesi',
    categoryName: 'Orta Emek',
    filter: { type: 'Orta Emek', status: 'all', dateFilter: 'all', sort: 'featured' },
    introHeading: 'Metin2 Orta Emek Server Özellikleri',
    introParagraphs: [
      'Metin2 Orta Emek server yapısı; ne çok yavaş ilerleyen zor sistemler ne de her şeye anında ulaşılan hızlı PvP kurguları arasında dengeli ve keyifli bir oyun temposu arayan oyuncular için idealdir. Hem metin ve boss farmı yaparak ekipman güçlendirmeyi hem de kısa sürede lonca savaşlarına, alan mücadelelerine ve bireysel rekabete katılmayı mümkün kılar.',
      'Bu kategori altında Server Bul sisteminde yer alan güncel Orta Emek Metin2 sunucularını, seviye aralıklarını, aktiflik durumlarını ve kesin açılış takvimlerini tek ekranda görebilirsiniz. İlgilendiğiniz sunucunun tanıtım sayfasını açarak oyun sistemlerini, EXP, eşya ve yang oranlarını, resmi web sitesi ile Discord bağlantılarını ve topluluk oylarını detaylıca inceleyip kararınızı kolayca verebilirsiniz.',
    ],
    faq: [
      {
        question: 'Metin2 Orta Emek server kimler için en doğru tercihtir?',
        answer:
          'Günde sınırlı vakti olup hem eşya düşürme ve geliştirme tatminini yaşamak hem de birkaç gün içinde PvP savaşlarına dahil olmak isteyen oyuncular için ideal dengedir.',
      },
      {
        question: 'Orta Emek sunucularda +basma ve beceri kitabı süreci nasıldır?',
        answer:
          'Tamamen sıfırdan zorlu bir süreç yerine, belirli eşyaların NPC veya yüksek oranlı metin sandıklarıyla desteklendiği daha akıcı bir yükseltme kurgusu sunulur.',
      },
      {
        question: 'Orta Emek kategorisindeki aktif ve yaklaşan sunucuları nasıl ayırt ederim?',
        answer:
          'Her sunucu kartında Çevrimiçi (Online) veya Yaklaşan Açılış etiketi açıkça gösterilir; daha ayrıntılı tarih filtresi için Tüm Sunucular rehberini kullanabilirsiniz.',
      },
      {
        question: 'Orta Emek serverlarda lonca rekabeti ne kadar sürede başlar?',
        answer:
          'Seviye ve ekipman erişimi dengeli olduğundan genellikle ilk haftadan itibaren boss bölgeleri ve lonca turnuvaları etrafında aktif rekabet oluşur.',
      },
    ],
  },
  {
    path: '/metin2-zor-emek-server',
    title: 'Metin2 Zor Emek Server – Klasik 1-99 Sunucular | Server Bul',
    description:
      'Nostaljik ve düşük oranlı Metin2 Zor Emek server listesini keşfedin. Gerçek ticaret ekonomisi ve uzun ömürlü zor emek sunucuları Server Bul üzerinde.',
    h1: 'Metin2 Zor Emek Server Listesi',
    subtitle: 'Saf nostalji, düşük drop oranları ve kalıcı ticaret ekonomisi sunan zor emek sunucuları.',
    breadcrumbLabel: 'Metin2 Zor Emek Server',
    shortNavLabel: 'Zor Emek',
    jsonLdListName: 'Güncel Metin2 Zor Emek Server Listesi',
    categoryName: 'Zor Emek',
    filter: { type: 'Zor Emek', status: 'all', dateFilter: 'all', sort: 'featured' },
    introHeading: 'Metin2 Zor Emek Server Deneyimi',
    introParagraphs: [
      'Metin2 Zor Emek server kategorisi; eski nesil klasik Metin2 ruhunu yaşatan, düşük drop oranlarına, sade oyun akışına ve yüksek değer taşıyan eşya ekonomisine sahip sunucuları bir araya getirir. Her seviye atlayışın, her beceri kitabının, biyolog görevinin ve geliştirme taşının gerçek anlam taşıdığı bu yapılarda, kısa süreli sezonlar yerine aylarca süren istikrarlı ilerleyiş hedeflenir.',
      'Server Bul üzerinde listelenen Zor Emek sunucularının açılış tarihlerini, seviye sınırlarını, başlangıç kurallarını, oyun oranlarını, aktif oyuncu ilgisini ve topluluk etkileşimlerini buradan takip edebilirsiniz. Sunucu detaylarına giderek resmi web sitesi ve Discord bağlantılarına ulaşabilir, klasik emek deneyimini uzun soluklu biçimde yaşayacağınız güvenilir ve dengeli sunucuyu hiç vakit kaybetmeden hemen seçebilirsiniz.',
    ],
    faq: [
      {
        question: 'Metin2 Zor Emek server neden klasik 1-99 yapısıyla özdeşleşir?',
        answer:
          'Simya, kuşak veya aşırı yüksek hasar sistemlerinin olmadığı sade 1-99 düzeni, 2008-2010 dönemindeki klasik Metin2 hissiyatını ve eski ticaret kültürünü yaşatır.',
      },
      {
        question: 'Zor Emek sunucularda Yang ve eşya ekonomisi neden daha değerlidir?',
        answer:
          'Düşük drop oranları nedeniyle her +basma malzemesi, Dolunay/KDP gibi temel silahlar ve beceri kitapları pazarda gerçek değerini aylarca korur.',
      },
      {
        question: 'Zor Emek bir sunucuya başlarken nelere dikkat edilmelidir?',
        answer:
          'Offlineshop düzeni, oto-av kısıtlamaları, nesne market dengesi ve başlangıç kuralları uzun vadeli adalet için kritik öneme sahiptir; bu bilgileri sunucu tanıtımlarında kontrol edebilirsiniz.',
      },
      {
        question: 'Güncel açılacak Zor Emek projelerini önceden nasıl takip edebilirim?',
        answer:
          'Bu sayfadaki sunucuların açılış tarihlerine bakabilir veya tüm türlerde yaklaşan tarihleri sırayla görmek için Yeni Açılanlar listesini ziyaret edebilirsiniz.',
      },
    ],
  },
  {
    path: '/yeni-acilan-metin2-serverler',
    title: 'Yeni Açılan Metin2 Serverler – Açılış Takvimi | Server Bul',
    description:
      'Yeni açılan Metin2 serverler ve yaklaşan açılış tarihlerini inceleyin. Bugün ve bu hafta açılan güncel Metin2 PvP sunucuları Server Bul takviminde.',
    h1: 'Yeni Açılan Metin2 Serverler',
    subtitle: 'Gerçek açılış tarihlerine göre sıralanan en yeni ve yakında açılacak Metin2 sunucuları.',
    breadcrumbLabel: 'Yeni Açılan Metin2 Serverler',
    shortNavLabel: 'Yeni Açılanlar',
    jsonLdListName: 'Yeni Açılan ve Açılacak Metin2 Serverler',
    filter: { type: 'Tümü', status: 'all', dateFilter: 'all', sort: 'recently_opened' },
    introHeading: 'Yeni Açılan Metin2 Serverler Takibi',
    introParagraphs: [
      'Yeni açılan Metin2 serverler sayfasında, açılış tarihine göre en güncel ve yakında kapılarını açacak Metin2 private server projeleri yer alır. Yeni bir sunucuya ilk günden başlamak, sıralama rekabetinde geri kalmamak, lonca ekibiyle erken avantaj elde etmek ve sezon başlangıç etkinliklerinden yararlanmak isteyen oyuncular için tüm tarihler gerçek açılış verileriyle dinamik biçimde sıralanır.',
      'Listede hem yakın zamanda açılmış aktif sunucuları hem de geri sayımı devam eden yeni açılışları net tarih sırasıyla görebilirsiniz. Emek, Farm, PvP, Orta Emek ve Zor Emek türlerindeki yeni sunucuların seviye aralığını, resmi web sitesi ile Discord bağlantılarını ve oyun oranlarını inceleyerek açılışa hazır olan dünyalara tam zamanında güvenle katılabilirsiniz.',
    ],
    faq: [
      {
        question: 'Yeni açılan Metin2 serverler bu sayfada hangi kritere göre sıralanır?',
        answer:
          'Liste sunucuların kayıtlı gerçek açılış tarihi (opening_date) alanına göre oluşturulur; en yakın zamanda açılan sunucular ve sıradaki yaklaşan açılışlar güncel tarih sırasıyla gösterilir.',
      },
      {
        question: 'Bir sunucuya açılış gününde başlamanın avantajı nedir?',
        answer:
          'İlk gün giriş yapan oyuncular seviye sıralaması, ilk boss dropları ve açılış etkinliklerinden yararlanarak lonca ve bireysel ekonomide avantaj elde eder.',
      },
      {
        question: 'Yalnızca bu hafta veya gelecek günlerde açılacak sunucuları filtreleyebilir miyim?',
        answer:
          'Evet. Tüm Sunucular sayfasındaki Açılış Tarihi filtresini kullanarak Bu Hafta Açılacaklar, Bu Ay Açılacaklar veya Gelecek Açılışlar seçeneklerini daraltabilirsiniz.',
      },
      {
        question: 'Yeni açılacak sunucuların kayıt ve pack indirme linklerine nereden ulaşılır?',
        answer:
          'İlgilendiğiniz sunucunun kartındaki Web Sitesi bağlantısına veya detay sayfasındaki resmi bağlantılar bölümüne tıklayarak doğrudan sunucu sitesine geçebilirsiniz.',
      },
    ],
  },
  {
    path: '/en-iyi-metin2-serverler',
    title: 'En İyi Metin2 Serverler – Popüler Sıralama | Server Bul',
    description:
      'Oyuncu oyları ve inceleme sayılarına göre en iyi Metin2 serverler listesi. En popüler Metin2 PvP, Emek ve Farm sunucularını Server Bul ile keşfedin.',
    h1: 'En İyi Metin2 Serverler',
    subtitle: 'Topluluk oyları ve sunucu inceleme verilerine göre öne çıkan en popüler Metin2 sunucuları.',
    breadcrumbLabel: 'En İyi Metin2 Serverler',
    shortNavLabel: 'En İyi Serverler',
    jsonLdListName: 'Oy ve İnceleme Sıralamasına Göre En İyi Metin2 Serverler',
    filter: { type: 'Tümü', status: 'all', dateFilter: 'all', sort: 'popular' },
    introHeading: 'En İyi Metin2 Serverler Nasıl Sıralanır?',
    introParagraphs: [
      'En iyi Metin2 serverler sıralaması, Server Bul topluluğunun verdiği gerçek oyuncu oyları ve sunucu detay sayfalarının görüntülenme verileri esas alınarak dinamik şekilde oluşturulur. Aktif oyuncu ilgisi yüksek olan, düzenli etkinlik ve lonca turnuvası sunan, topluluk tarafından en çok tercih edilen güncel Metin2 PvP, Emek ve Farm sunucuları bu listede üst sıralarda yer alır.',
      'Sıralamayı incelerken her sunucunun toplam oy sayısını, detay görüntülenmesini, açılış tarihini, seviye aralığını, drop oranlarını ve oyun yapısını kolayca karşılaştırabilirsiniz. Güvenilir ve kalabalık bir oyuncu kitlesine sahip uzun ömürlü bir sunucu arıyorsanız, topluluk etkileşimiyle öne çıkan bu güncel listeyi inceleyerek beğendiğiniz sunuculara doğrudan oy da verip destek olabilirsiniz.',
    ],
    faq: [
      {
        question: 'En iyi Metin2 serverler sıralaması nasıl belirleniyor?',
        answer:
          'Sıralama tamamen platformdaki gerçek topluluk oyları ve sunucu detay sayfası inceleme sayıları esas alınarak otomatik biçimde güncellenir; sahte veya manuel şişirme uygulanmaz.',
      },
      {
        question: 'Beğendiğim bir Metin2 sunucusuna nasıl oy verebilirim?',
        answer:
          'Sunucu kartından ilgili sunucunun detay sayfasını açıp üst bölümdeki "Oy Ver" butonunu kullanarak sunucuya oy katkısı sağlayabilirsiniz.',
      },
      {
        question: 'Sadece oy sayısına bakarak sunucu seçmek doğru mudur?',
        answer:
          'Oy sayısı topluluk ilgisini gösterir ancak kendi oyun tarzınızla uyum için sunucunun türünü (Emek, Farm, PvP), seviye aralığını ve açılış tarihini de birlikte değerlendirmeniz önerilir.',
      },
      {
        question: 'En popüler sunucuları yalnızca kendi sevdiğim kategoriye göre görebilir miyim?',
        answer:
          'Evet. Tüm Sunucular sayfasından sunucu türünü seçip Sıralama seçeneğini "Popülerlik" olarak ayarlayarak kategori bazlı en popüler listeyi elde edebilirsiniz.',
      },
    ],
  },
];

export const SEO_COLLECTION_PAGE_BY_PATH: Record<string, SeoCollectionPageConfig> = Object.fromEntries(
  SEO_COLLECTION_PAGES.map((page) => [page.path, page])
);

export const SEO_COLLECTION_PATH_BY_CATEGORY_NAME: Record<string, string> = Object.fromEntries(
  SEO_COLLECTION_PAGES.filter((page) => Boolean(page.categoryName)).map((page) => [
    page.categoryName!,
    page.path,
  ])
);

export const SEO_COLLECTION_PAGE_BY_CATEGORY_NAME: Record<string, SeoCollectionPageConfig> =
  Object.fromEntries(
    SEO_COLLECTION_PAGES.filter((page) => Boolean(page.categoryName)).map((page) => [
      page.categoryName!.toLowerCase(),
      page,
    ])
  );

export function getServerCategorySeoLink(
  serverType?: string | null
): { path: string; label: string } | null {
  const key = String(serverType || '').trim().toLowerCase();
  if (!key) return null;
  const page = SEO_COLLECTION_PAGE_BY_CATEGORY_NAME[key];
  if (!page) return null;
  return { path: page.path, label: page.breadcrumbLabel };
}

export function getSeoCollectionPageByPath(pathname: string): SeoCollectionPageConfig | null {
  const clean = pathname === '' ? '/' : pathname.length > 1 ? pathname.replace(/\/+$/, '') : pathname;
  return SEO_COLLECTION_PAGE_BY_PATH[clean] ?? null;
}

export function buildSeoCollectionJsonLd(
  page: SeoCollectionPageConfig,
  servers: Array<{ name: string; slug: string }>
): Record<string, unknown> {
  const canonicalUrl = `${CANONICAL_ORIGIN}${page.path}`;
  const itemListElement = servers
    .filter((s) => Boolean(s.slug && s.name))
    .slice(0, 50)
    .map((s, idx) => ({
      '@type': 'ListItem',
      position: idx + 1,
      name: String(s.name).trim(),
      url: `${CANONICAL_ORIGIN}/sunucular/${encodeURIComponent(String(s.slug).trim())}`,
    }));

  return {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'CollectionPage',
        '@id': `${canonicalUrl}#webpage`,
        url: canonicalUrl,
        name: page.title,
        description: page.description,
        inLanguage: 'tr',
        isPartOf: {
          '@type': 'WebSite',
          '@id': `${CANONICAL_ORIGIN}/#website`,
          name: 'Server Bul',
          url: CANONICAL_ORIGIN,
        },
      },
      {
        '@type': 'ItemList',
        name: page.jsonLdListName,
        numberOfItems: itemListElement.length,
        itemListElement,
      },
      {
        '@type': 'BreadcrumbList',
        itemListElement: [
          {
            '@type': 'ListItem',
            position: 1,
            name: 'Ana Sayfa',
            item: `${CANONICAL_ORIGIN}/`,
          },
          {
            '@type': 'ListItem',
            position: 2,
            name: 'Sunucular',
            item: `${CANONICAL_ORIGIN}/sunucular`,
          },
          {
            '@type': 'ListItem',
            position: 3,
            name: page.breadcrumbLabel,
            item: canonicalUrl,
          },
        ],
      },
    ],
  };
}
