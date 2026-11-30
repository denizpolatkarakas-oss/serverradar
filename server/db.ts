import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const DATA_DIR = path.resolve(process.cwd(), 'data');
if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

const DB_PATH = path.join(DATA_DIR, 'serverradar.db');
export const db = new DatabaseSync(DB_PATH);

db.exec('PRAGMA foreign_keys = ON;');
db.exec('PRAGMA journal_mode = WAL;');

export function initializeDatabase(): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      email TEXT NOT NULL UNIQUE,
      username TEXT NOT NULL UNIQUE,
      full_name TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('user', 'admin')),
      discord_tag TEXT,
      status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended')),
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS categories (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL UNIQUE,
      slug TEXT NOT NULL UNIQUE,
      description TEXT NOT NULL DEFAULT '',
      sort_order INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS servers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      owner_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      category_id INTEGER REFERENCES categories(id) ON DELETE SET NULL,
      name TEXT NOT NULL,
      slug TEXT NOT NULL UNIQUE,
      short_description TEXT NOT NULL,
      description TEXT NOT NULL,
      server_type TEXT NOT NULL,
      level_range TEXT NOT NULL DEFAULT '1-105',
      rates TEXT NOT NULL DEFAULT '{"exp":"%100","drop":"%100","yang":"%100"}',
      opening_date TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'upcoming' CHECK (status IN ('online', 'upcoming', 'closed')),
      is_featured INTEGER NOT NULL DEFAULT 0,
      is_sponsored INTEGER NOT NULL DEFAULT 0,
      cover_image TEXT NOT NULL,
      logo_variant TEXT NOT NULL DEFAULT 'dragon',
      screenshots TEXT NOT NULL DEFAULT '[]',
      website_url TEXT NOT NULL,
      discord_url TEXT NOT NULL,
      social_links TEXT NOT NULL DEFAULT '{}',
      votes INTEGER NOT NULL DEFAULT 0,
      detail_views INTEGER NOT NULL DEFAULT 0,
      is_demo INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS server_submissions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      approved_server_id INTEGER REFERENCES servers(id) ON DELETE SET NULL,
      name TEXT NOT NULL,
      slug TEXT NOT NULL,
      category_id INTEGER REFERENCES categories(id) ON DELETE SET NULL,
      server_type TEXT NOT NULL,
      level_range TEXT NOT NULL DEFAULT '1-105',
      rates TEXT NOT NULL DEFAULT '{"exp":"%100","drop":"%100","yang":"%100"}',
      opening_date TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'upcoming' CHECK (status IN ('online', 'upcoming', 'closed')),
      short_description TEXT NOT NULL,
      description TEXT NOT NULL,
      cover_image TEXT NOT NULL,
      logo_variant TEXT NOT NULL DEFAULT 'dragon',
      screenshots TEXT NOT NULL DEFAULT '[]',
      website_url TEXT NOT NULL,
      discord_url TEXT NOT NULL,
      social_links TEXT NOT NULL DEFAULT '{}',
      approval_status TEXT NOT NULL DEFAULT 'pending' CHECK (approval_status IN ('pending', 'approved', 'rejected')),
      admin_note TEXT,
      reviewed_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
      reviewed_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS advertising_packages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      slug TEXT NOT NULL UNIQUE,
      price_tl REAL NOT NULL,
      duration_days INTEGER NOT NULL DEFAULT 30,
      placement TEXT NOT NULL CHECK (placement IN ('listing_highlight', 'featured_grid', 'premium_spotlight', 'homepage_banner')),
      description TEXT NOT NULL,
      features TEXT NOT NULL DEFAULT '[]',
      is_active INTEGER NOT NULL DEFAULT 1,
      sort_order INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS advertising_campaigns (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      package_id INTEGER NOT NULL REFERENCES advertising_packages(id),
      server_id INTEGER REFERENCES servers(id) ON DELETE SET NULL,
      server_name TEXT NOT NULL,
      placement TEXT NOT NULL,
      banner_title TEXT NOT NULL,
      banner_subtitle TEXT NOT NULL DEFAULT '',
      banner_image TEXT NOT NULL,
      target_url TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending_payment' CHECK (status IN ('pending_payment', 'active', 'paused', 'rejected', 'expired')),
      starts_at TEXT,
      ends_at TEXT,
      is_demo INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS payments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      campaign_id INTEGER NOT NULL REFERENCES advertising_campaigns(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      package_id INTEGER NOT NULL REFERENCES advertising_packages(id),
      amount_tl REAL NOT NULL,
      currency TEXT NOT NULL DEFAULT 'TRY',
      payment_method TEXT NOT NULL DEFAULT 'bank_transfer',
      reference_code TEXT NOT NULL,
      sender_name TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
      admin_note TEXT,
      verified_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
      verified_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS page_views (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      path TEXT NOT NULL,
      page_type TEXT NOT NULL,
      server_id INTEGER REFERENCES servers(id) ON DELETE SET NULL,
      visitor_hash TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS advertisement_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      campaign_id INTEGER NOT NULL REFERENCES advertising_campaigns(id) ON DELETE CASCADE,
      event_type TEXT NOT NULL CHECK (event_type IN ('impression', 'click')),
      visitor_hash TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS announcements (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT NOT NULL,
      summary TEXT NOT NULL,
      category TEXT NOT NULL DEFAULT 'Platform',
      published_at TEXT NOT NULL DEFAULT (datetime('now')),
      is_active INTEGER NOT NULL DEFAULT 1
    );

    CREATE TABLE IF NOT EXISTS password_resets (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      token_hash TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      used INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS contact_messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      email TEXT NOT NULL,
      subject TEXT NOT NULL,
      message TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE INDEX IF NOT EXISTS idx_servers_status ON servers(status);
    CREATE INDEX IF NOT EXISTS idx_servers_type ON servers(server_type);
    CREATE INDEX IF NOT EXISTS idx_page_views_created ON page_views(created_at);
    CREATE INDEX IF NOT EXISTS idx_ad_events_campaign ON advertisement_events(campaign_id, event_type);
  `);

  seedInitialData();
}

function seedInitialData(): void {
  const catCount = (db.prepare('SELECT COUNT(*) as c FROM categories').get() as { c: number }).c;
  if (catCount === 0) {
    const insertCat = db.prepare(
      'INSERT INTO categories (name, slug, description, sort_order) VALUES (?, ?, ?, ?)'
    );
    const categories = [
      ['Emek', 'emek', 'Klasik 1-99 ve 1-105 zorlukta uzun soluklu Metin2 deneyimi.', 1],
      ['Farm', 'farm', 'Yüksek metin ve boss odaklı ekipman geliştirme sunucuları.', 2],
      ['PvP', 'pvp', 'Hızlı gelişim, lonca savaşları ve turnuva odaklı rekabet.', 3],
      ['Orta Emek', 'orta-emek', 'Dengeli drop oranları ile hem farm hem PvP keyfi.', 4],
      ['Zor Emek', 'zor-emek', 'Saf nostalji, düşük oranlar ve gerçek ticaret ekonomisi.', 5],
    ];
    for (const row of categories) {
      insertCat.run(row[0], row[1], row[2], row[3]);
    }
  }

  const pkgCount = (db.prepare('SELECT COUNT(*) as c FROM advertising_packages').get() as { c: number }).c;
  if (pkgCount === 0) {
    const insertPkg = db.prepare(`
      INSERT INTO advertising_packages (name, slug, price_tl, duration_days, placement, description, features, is_active, sort_order)
      VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?)
    `);
    const packages = [
      [
        'Standart',
        'standart',
        250,
        14,
        'listing_highlight',
        'Sunucu rehberinde belirgin çerçeve ve öncelikli listeleme sırası.',
        JSON.stringify(['14 gün liste vurgusu', 'Doğrulanmış sunucu işareti', 'Temel tıklama raporlaması']),
        1,
      ],
      [
        'Öne Çıkan',
        'one-cikan',
        500,
        21,
        'featured_grid',
        'Ana sayfa öne çıkanlar bölümünde görünürlük ve kategori üst sırası.',
        JSON.stringify(['21 gün ana sayfa vitrini', 'Kategori filtrelerinde üst sıra', 'Açılış takvimi vurgusu']),
        2,
      ],
      [
        'Premium',
        'premium',
        1000,
        30,
        'premium_spotlight',
        'Sponsorlu rozet, geniş kart sunumu ve tam ay boyunca maksimum erişim.',
        JSON.stringify(['30 gün sponsorlu vitrin', 'Detay sayfası galeri desteği', 'Haftalık performans özeti']),
        3,
      ],
      [
        'Ana Sayfa Sponsorluğu',
        'ana-sayfa-sponsorlugu',
        1500,
        30,
        'homepage_banner',
        'Ana sayfa özel geniş afiş alanı ve en yüksek tıklama dönüşümü.',
        JSON.stringify(['30 gün geniş afiş alanı', 'En yüksek öncelikli yerleşim', 'Gerçek zamanlı gösterim ve CTR takibi']),
        4,
      ],
    ];
    for (const p of packages) {
      insertPkg.run(p[0], p[1], p[2], p[3], p[4], p[5], p[6], p[7]);
    }
  }

  const srvCount = (db.prepare('SELECT COUNT(*) as c FROM servers').get() as { c: number }).c;
  if (srvCount === 0) {
    const getCatId = (slug: string) =>
      (db.prepare('SELECT id FROM categories WHERE slug = ?').get(slug) as { id: number } | undefined)?.id ?? null;

    const now = Date.now();
    const daysFromNow = (d: number) => new Date(now + d * 86400000).toISOString();
    const daysAgo = (d: number) => new Date(now - d * 86400000).toISOString();

    const insertServer = db.prepare(`
      INSERT INTO servers (
        owner_id, category_id, name, slug, short_description, description, server_type,
        level_range, rates, opening_date, status, is_featured, is_sponsored,
        cover_image, logo_variant, screenshots, website_url, discord_url, social_links,
        votes, detail_views, is_demo
      ) VALUES (NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, 1)
    `);

    const demoServers = [
      {
        catSlug: 'orta-emek',
        name: 'Ejderha Kalesi',
        slug: 'ejderha-kalesi',
        short: '1-105 dengeli orta emek yapısı, yenilenmiş Razadör zindanları ve adil lonca turnuvaları.',
        desc: 'Ejderha Kalesi, klasik Metin2 ruhunu modern zindan mekanikleriyle birleştirir. Otomatik av ve çevrimdışı pazar altyapısı ile hem çalışan oyuncular hem rekabetçi loncalar için dengelenmiş bir ekonomi sunar. Haftalık 50.000 TL ödüllü lonca turnuvaları ve kesintisiz anti-hile koruması aktiftir.',
        type: 'Orta Emek',
        level: '1-105',
        rates: { exp: '%250', drop: '%150', yang: '%200' },
        opening: daysFromNow(4),
        status: 'upcoming',
        featured: 1,
        sponsored: 1,
        cover: '/src/assets/images/server_cover_dragon_1796015545008.jpg',
        logo: 'dragon',
        screens: [
          '/src/assets/images/server_cover_dragon_1796015545008.jpg',
          '/src/assets/images/ad_banner_chronicle_1796015546126.jpg',
        ],
        web: 'https://serverradar.example/ejderha-kalesi',
        discord: 'https://discord.com',
        social: { youtube: 'https://youtube.com', instagram: 'https://instagram.com' },
      },
      {
        catSlug: 'emek',
        name: 'Kızıl Sancak',
        slug: 'kizil-sancak',
        short: '1-99 eski usul emek sunucusu, simyasız ve kuşaksız saf oyun deneyimi.',
        desc: 'Kızıl Sancak, 2008-2010 döneminin saf rekabetini özleyen oyuncular için tasarlandı. Simya, kuşak ve lycan olmadan sadece bilek gücü ve ticaret zekasına dayalı uzun soluklu bir emek dünyası. Dolunay ve KDP düşürmenin heyecanını yeniden yaşayın.',
        type: 'Emek',
        level: '1-99',
        rates: { exp: '%100', drop: '%75', yang: '%100' },
        opening: daysAgo(12),
        status: 'online',
        featured: 1,
        sponsored: 1,
        cover: '/src/assets/images/server_cover_samurai_1796015545615.jpg',
        logo: 'blade',
        screens: [
          '/src/assets/images/server_cover_samurai_1796015545615.jpg',
          '/src/assets/images/hero_citadel_banner_1796015545194.jpg',
        ],
        web: 'https://serverradar.example/kizil-sancak',
        discord: 'https://discord.com',
        social: { youtube: 'https://youtube.com' },
      },
      {
        catSlug: 'farm',
        name: 'Buzul Hisarı',
        slug: 'buzul-hisari',
        short: '55-120 yüksek hasarlı farm yapısı, tek kat boss zindanları ve sınırsız metin haritaları.',
        desc: 'Buzul Hisarı, kesintisiz farm keyfi arayan oyuncular için optimize edilmiş 55-120 sistemine sahiptir. 15 farklı özel boss haritası, otomatik patron takip sistemi ve hızlı biyolog görevleri ile karakterinizi saatler içinde güçlendirebilirsiniz.',
        type: 'Farm',
        level: '55-120',
        rates: { exp: '%500', drop: '%350', yang: '%400' },
        opening: daysAgo(5),
        status: 'online',
        featured: 1,
        sponsored: 0,
        cover: '/src/assets/images/server_cover_ice_fortress_1796015545663.jpg',
        logo: 'citadel',
        screens: [
          '/src/assets/images/server_cover_ice_fortress_1796015545663.jpg',
          '/src/assets/images/server_cover_shadow_valley_1796015546163.jpg',
        ],
        web: 'https://serverradar.example/buzul-hisari',
        discord: 'https://discord.com',
        social: { instagram: 'https://instagram.com' },
      },
      {
        catSlug: 'pvp',
        name: 'Gölge Vadisi',
        slug: 'golge-vadisi',
        short: '98-99 wslik PvP sunucusu, hazır efsunlu başlangıç ve günlük 1v1 düello ligi.',
        desc: 'Gölge Vadisi ile saatlerce kasılma derdine son verin. 98 seviye hazır başlangıç, ücretsiz kostüm seçenekleri, dengelenmiş karakter hasarları ve her akşam düzenlenen 1v1 ve 8v8 arena savaşları ile doğrudan aksiyona katılın.',
        type: 'PvP',
        level: '98-99',
        rates: { exp: '%1000', drop: '%500', yang: '%1000' },
        opening: daysFromNow(9),
        status: 'upcoming',
        featured: 1,
        sponsored: 0,
        cover: '/src/assets/images/server_cover_shadow_valley_1796015546163.jpg',
        logo: 'shadow',
        screens: ['/src/assets/images/server_cover_shadow_valley_1796015546163.jpg'],
        web: 'https://serverradar.example/golge-vadisi',
        discord: 'https://discord.com',
        social: {},
      },
      {
        catSlug: 'zor-emek',
        name: 'Anka Toprakları',
        slug: 'anka-topraklari',
        short: '1-99 hardcore zor emek, BK düşürmeli klasik ekonomi ve gerçek lonca rekabeti.',
        desc: 'Anka Toprakları, her beceri kitabının ve her ruh taşının değer taşıdığı gerçek bir zor emek projesidir. Nesne markette P2W eşyalar bulunmaz; başarı yalnızca ekip çalışması ve sabırla elde edilir.',
        type: 'Zor Emek',
        level: '1-99',
        rates: { exp: '%50', drop: '%50', yang: '%75' },
        opening: daysFromNow(16),
        status: 'upcoming',
        featured: 0,
        sponsored: 0,
        cover: '/src/assets/images/hero_citadel_banner_1796015545194.jpg',
        logo: 'phoenix',
        screens: ['/src/assets/images/hero_citadel_banner_1796015545194.jpg'],
        web: 'https://serverradar.example/anka-topraklari',
        discord: 'https://discord.com',
        social: {},
      },
      {
        catSlug: 'orta-emek',
        name: 'Demir Taht',
        slug: 'demir-taht',
        short: '1-105 kuşaklı ve betalı orta emek sunucusu, sezonluk krallık savaşları.',
        desc: 'Demir Taht, üç krallık arasındaki bölge hakimiyeti savaşlarını merkeze alan yenilikçi bir 1-105 orta emek sunucusudur. Aktif yönetim ekibi ve düzenli etkinlik takvimi ile sezon boyunca canlı kalır.',
        type: 'Orta Emek',
        level: '1-105',
        rates: { exp: '%200', drop: '%175', yang: '%200' },
        opening: daysAgo(22),
        status: 'online',
        featured: 0,
        sponsored: 0,
        cover: '/src/assets/images/ad_banner_chronicle_1796015546126.jpg',
        logo: 'crown',
        screens: ['/src/assets/images/ad_banner_chronicle_1796015546126.jpg'],
        web: 'https://serverradar.example/demir-taht',
        discord: 'https://discord.com',
        social: {},
      },
    ];

    for (const s of demoServers) {
      insertServer.run(
        getCatId(s.catSlug),
        s.name,
        s.slug,
        s.short,
        s.desc,
        s.type,
        s.level,
        JSON.stringify(s.rates),
        s.opening,
        s.status,
        s.featured,
        s.sponsored,
        s.cover,
        s.logo,
        JSON.stringify(s.screens),
        s.web,
        s.discord,
        JSON.stringify(s.social)
      );
    }
  }

  const campCount = (db.prepare('SELECT COUNT(*) as c FROM advertising_campaigns').get() as { c: number }).c;
  if (campCount === 0) {
    const bannerPkg = db
      .prepare("SELECT id FROM advertising_packages WHERE slug = 'ana-sayfa-sponsorlugu'")
      .get() as { id: number } | undefined;
    const dragonSrv = db
      .prepare("SELECT id FROM servers WHERE slug = 'ejderha-kalesi'")
      .get() as { id: number } | undefined;

    if (bannerPkg) {
      db.prepare(`
        INSERT INTO advertising_campaigns (
          user_id, package_id, server_id, server_name, placement, banner_title,
          banner_subtitle, banner_image, target_url, status, starts_at, ends_at, is_demo
        ) VALUES (NULL, ?, ?, ?, 'homepage_banner', ?, ?, ?, ?, 'active', datetime('now'), datetime('now', '+30 days'), 1)
      `).run(
        bannerPkg.id,
        dragonSrv?.id ?? null,
        'Ejderha Kalesi',
        'Ejderha Kalesi – Büyük Sezon Açılışı Yaklaşıyor',
        '1-105 Orta Emek • 50.000 TL Lonca Turnuvası Ödül Havuzu • Kayıtlar Açıldı',
        '/src/assets/images/ad_banner_chronicle_1796015546126.jpg',
        '/sunucular/ejderha-kalesi'
      );
    }
  }

  const annCount = (db.prepare('SELECT COUNT(*) as c FROM announcements').get() as { c: number }).c;
  if (annCount === 0) {
    const insertAnn = db.prepare(
      'INSERT INTO announcements (title, summary, category, is_active) VALUES (?, ?, ?, 1)'
    );
    insertAnn.run(
      'Kış Sezonu Sunucu Başvuruları Açıldı',
      'Yeni açılacak Emek, Farm ve PvP projelerinizi ServerRadar takvimine eklemek için kullanıcı panelinizden başvuru oluşturabilirsiniz.',
      'Duyuru'
    );
    insertAnn.run(
      'Sponsorlu Vitrin ve Ana Sayfa Afiş Paketleri Güncellendi',
      'Güncel reklam paketleri artık gerçek zamanlı gösterim ve tıklama oranı (CTR) raporlaması ile sunulmaktadır.',
      'Reklam'
    );
    insertAnn.run(
      'Doğrulanmış Sunucu İnceleme Kriterleri',
      'Liste kalitesini korumak amacıyla tüm yeni sunucu başvuruları yönetici onay sürecinden geçtikten sonra yayına alınmaktadır.',
      'Kurallar'
    );
  }
}
