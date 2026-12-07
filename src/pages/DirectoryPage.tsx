import { ChevronLeft, ChevronRight, RotateCcw, Search } from 'lucide-react';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  buildDirectoryJsonLd,
  CANONICAL_ORIGIN,
  DEFAULT_OG_IMAGE,
  SEO_COLLECTION_PAGES,
} from '../../shared/seo.ts';
import { InListAd, MobileInlineAd } from '../components/AdPlacements.tsx';
import { AppLink } from '../components/AppLink.tsx';
import { ServerCard } from '../components/ServerCard.tsx';
import { hasUsablePlacement } from '../config/adSlots.ts';
import { useRouter } from '../context/RouterContext.tsx';
import { apiRequest } from '../lib/api.ts';
import type { AdPlacement, Category, ServerItem } from '../types/index.ts';

interface DirectoryResponse {
  servers: ServerItem[];
  pagination: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
}

export function DirectoryPage({
  mobileInlinePlacement,
  leftPlacement,
  rightPlacement,
  leftAds,
  rightAds,
  inListAds,
}: {
  mobileInlinePlacement?: AdPlacement;
  leftPlacement?: AdPlacement;
  rightPlacement?: AdPlacement;
  leftAds?: AdPlacement[];
  rightAds?: AdPlacement[];
  inListAds?: AdPlacement[];
} = {}) {
  const { search, navigate, setSeoMeta } = useRouter();
  const params = new URLSearchParams(search);

  const [q, setQ] = useState(params.get('q') || '');
  const [type, setType] = useState(params.get('type') || 'Tümü');
  const [status, setStatus] = useState(params.get('status') || 'all');
  const [dateFilter, setDateFilter] = useState(params.get('dateFilter') || 'all');
  const [sort, setSort] = useState(params.get('sort') || 'featured');
  const [page, setPage] = useState(Number(params.get('page') || 1));

  const [categories, setCategories] = useState<Category[]>([]);
  const [servers, setServers] = useState<ServerItem[]>([]);
  const [pagination, setPagination] = useState({ page: 1, limit: 9, total: 0, totalPages: 1 });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setSeoMeta(
      'Sunucu Rehberi – Server Bul Metin2 Private Server Listesi',
      'Metin2 private serverları türüne, açılış tarihine ve durumuna göre filtreleyin, en yeni ve popüler sunucuları keşfedin.',
      {
        canonicalUrl: `${CANONICAL_ORIGIN}/sunucular`,
        robots: 'index, follow',
        ogType: 'website',
        imageUrl: DEFAULT_OG_IMAGE,
        jsonLd: buildDirectoryJsonLd(servers.map((s) => ({ name: s.name, slug: s.slug }))),
      }
    );
  }, [setSeoMeta, servers]);

  // Sync state if URL query params change from navbar links
  useEffect(() => {
    const p = new URLSearchParams(search);
    setQ(p.get('q') || '');
    setType(p.get('type') || 'Tümü');
    setStatus(p.get('status') || 'all');
    setDateFilter(p.get('dateFilter') || 'all');
    setSort(p.get('sort') || 'featured');
    setPage(Math.max(1, Number(p.get('page') || 1)));
  }, [search]);

  useEffect(() => {
    apiRequest<{ categories: Category[] }>('/api/categories')
      .then((res) => setCategories(res.categories))
      .catch(() => {});
  }, []);

  const fetchServers = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams({
        q,
        type,
        status,
        dateFilter,
        sort,
        page: String(page),
        limit: '9',
      });
      const res = await apiRequest<DirectoryResponse>(`/api/servers?${qs.toString()}`, {
        cache: 'no-store',
      });
      setServers(res.servers);
      setPagination(res.pagination);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sunucular yüklenirken hata oluştu.');
    } finally {
      setLoading(false);
    }
  }, [q, type, status, dateFilter, sort, page]);

  useEffect(() => {
    fetchServers();
  }, [fetchServers]);

  const buildDirectoryHref = (overrides?: Partial<Record<string, string | number>>): string => {
    const next = {
      q: String(overrides?.q ?? q),
      type: String(overrides?.type ?? type),
      status: String(overrides?.status ?? status),
      dateFilter: String(overrides?.dateFilter ?? dateFilter),
      sort: String(overrides?.sort ?? sort),
      page: String(overrides?.page ?? 1),
    };
    const qs = new URLSearchParams();
    if (next.q) qs.set('q', next.q);
    if (next.type !== 'Tümü') qs.set('type', next.type);
    if (next.status !== 'all') qs.set('status', next.status);
    if (next.dateFilter !== 'all') qs.set('dateFilter', next.dateFilter);
    if (next.sort !== 'featured') qs.set('sort', next.sort);
    if (next.page !== '1') qs.set('page', next.page);
    return qs.toString() ? `/sunucular?${qs.toString()}` : '/sunucular';
  };

  const applyFilters = (overrides?: Partial<Record<string, string | number>>) => {
    navigate(buildDirectoryHref(overrides));
  };

  const handleSearchSubmit = (e: FormEvent) => {
    e.preventDefault();
    applyFilters({ page: 1 });
  };

  const resetFilters = () => {
    setQ('');
    setType('Tümü');
    setStatus('all');
    setDateFilter('all');
    setSort('featured');
    setPage(1);
    navigate('/sunucular');
  };

  const usableInListAds = (inListAds ?? []).filter(hasUsablePlacement);

  return (
    <div className="min-h-screen bg-[#08090D] py-10 sm:py-14">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="mb-6">
          <h1 className="font-display text-3xl sm:text-4xl font-bold text-[#F5F2EB]">
            Metin2 Sunucu Rehberi
          </h1>
          <p className="mt-2 text-sm sm:text-base text-[#9A958C]">
            Sunucu türüne, açılış tarihine ve aktiflik durumuna göre detaylı arama yapın.
          </p>
        </div>

        {/* Clean SEO Category & Special Lists Navigation */}
        <nav
          aria-label="Metin2 Sunucu Kategorileri"
          className="mb-6 flex flex-wrap items-center gap-2 rounded-xl bg-[#101218] border border-white/[0.08] p-3"
        >
          {SEO_COLLECTION_PAGES.map((item) => (
            <AppLink
              key={item.path}
              to={item.path}
              className="px-3 py-1.5 rounded-lg text-xs font-medium bg-[#08090D] border border-white/[0.08] text-[#D1CCC2] hover:border-[#D4AF37]/50 hover:text-[#E8C966] transition-colors"
            >
              {item.shortNavLabel}
            </AppLink>
          ))}
        </nav>

        {/* Filter & Search Bar */}
        <div className="rounded-xl bg-[#101218] border border-white/[0.08] p-4 sm:p-5 mb-8 space-y-4">
          <form onSubmit={handleSearchSubmit} className="flex flex-col sm:flex-row gap-3">
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-[#D4AF37] absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder="Sunucu adı ile ara..."
                aria-label="Sunucu adı ile ara"
                className="w-full pl-10 pr-4 py-2.5 rounded-lg bg-[#08090D] border border-white/[0.1] text-sm text-[#F5F2EB] placeholder-[#7D786F] focus:outline-none focus:border-[#D4AF37]"
              />
            </div>
            <button
              type="submit"
              className="px-6 py-2.5 rounded-lg bg-[#D4AF37] text-[#08090D] text-sm font-semibold hover:bg-[#E8C966] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Ara
            </button>
          </form>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
            <div>
              <label className="block text-[11px] text-[#9A958C] mb-1">Sunucu Türü</label>
              <select
                value={type}
                onChange={(e) => {
                  setType(e.target.value);
                  applyFilters({ type: e.target.value, page: 1 });
                }}
                className="w-full bg-[#08090D] border border-white/[0.1] rounded-lg px-3 py-2 text-sm text-[#E8E6E1] focus:outline-none focus:border-[#D4AF37]"
              >
                <option value="Tümü">Tüm Türler</option>
                {categories.map((c) => (
                  <option key={c.id} value={c.name}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-[11px] text-[#9A958C] mb-1">Sunucu Durumu</label>
              <select
                value={status}
                onChange={(e) => {
                  setStatus(e.target.value);
                  applyFilters({ status: e.target.value, page: 1 });
                }}
                className="w-full bg-[#08090D] border border-white/[0.1] rounded-lg px-3 py-2 text-sm text-[#E8E6E1] focus:outline-none focus:border-[#D4AF37]"
              >
                <option value="all">Tümü</option>
                <option value="online">Çevrimiçi (Online)</option>
                <option value="upcoming">Yaklaşan Açılış</option>
                <option value="closed">Kapalı</option>
              </select>
            </div>

            <div>
              <label className="block text-[11px] text-[#9A958C] mb-1">Açılış Tarihi</label>
              <select
                value={dateFilter}
                onChange={(e) => {
                  setDateFilter(e.target.value);
                  applyFilters({ dateFilter: e.target.value, page: 1 });
                }}
                className="w-full bg-[#08090D] border border-white/[0.1] rounded-lg px-3 py-2 text-sm text-[#E8E6E1] focus:outline-none focus:border-[#D4AF37]"
              >
                <option value="all">Tüm Tarihler</option>
                <option value="this_week">Bu Hafta Açılacaklar</option>
                <option value="this_month">Bu Ay Açılacaklar</option>
                <option value="upcoming_only">Gelecek Açılışlar</option>
                <option value="opened">Açılmış Olanlar</option>
              </select>
            </div>

            <div>
              <label className="block text-[11px] text-[#9A958C] mb-1">Sıralama</label>
              <select
                value={sort}
                onChange={(e) => {
                  setSort(e.target.value);
                  applyFilters({ sort: e.target.value, page: 1 });
                }}
                className="w-full bg-[#08090D] border border-white/[0.1] rounded-lg px-3 py-2 text-sm text-[#E8E6E1] focus:outline-none focus:border-[#D4AF37]"
              >
                <option value="featured">Önerilen (Premium &amp; Öne Çıkan)</option>
                <option value="newest">En Yeniler</option>
                <option value="popular">Popülerlik</option>
                <option value="opening_soon">En Yakın Açılış</option>
              </select>
            </div>

            <div className="flex items-end">
              <button
                type="button"
                onClick={resetFilters}
                className="w-full inline-flex items-center justify-center gap-2 px-3 py-2 rounded-lg bg-[#161A24] border border-white/[0.08] text-xs font-medium text-[#D1CCC2] hover:text-white hover:border-white/20 transition-colors cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Filtreleri Sıfırla</span>
              </button>
            </div>
          </div>
        </div>

        {/* Summary bar */}
        <div className="flex items-center justify-between text-xs text-[#9A958C] mb-5">
          <span className="tabular-nums">
            Toplam <strong className="text-[#E8E6E1]">{pagination.total}</strong> sunucu listeleniyor
          </span>
          <span className="tabular-nums">
            Sayfa {pagination.page} / {pagination.totalPages}
          </span>
        </div>

        {/* States */}
        {error ? (
          <div className="rounded-xl border border-rose-500/30 bg-rose-950/20 p-8 text-center space-y-3">
            <p className="text-sm text-rose-300">{error}</p>
            <button
              type="button"
              onClick={fetchServers}
              className="px-4 py-2 rounded-lg bg-[#D4AF37] text-[#08090D] text-xs font-semibold cursor-pointer"
            >
              Tekrar Dene
            </button>
          </div>
        ) : loading ? (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
            {[1, 2, 3, 4, 5, 6].map((n) => (
              <div
                key={n}
                className="h-[360px] rounded-xl bg-[#101218] border border-white/[0.06] animate-pulse"
              />
            ))}
          </div>
        ) : servers.length === 0 ? (
          <div className="rounded-xl border border-white/[0.08] bg-[#101218] p-12 text-center space-y-4">
            <h2 className="font-display text-xl font-bold text-[#F5F2EB]">
              Eşleşen Sunucu Bulunamadı
            </h2>
            <p className="text-sm text-[#9A958C] max-w-md mx-auto">
              Seçtiğiniz arama veya filtre kriterlerine uygun aktif sunucu bulunamadı. Filtreleri
              temizleyerek tüm listeyi inceleyebilirsiniz.
            </p>
            <button
              type="button"
              onClick={resetFilters}
              className="px-5 py-2.5 rounded-lg bg-[#D4AF37] text-[#08090D] text-xs font-semibold cursor-pointer"
            >
              Tüm Sunucuları Göster
            </button>
          </div>
        ) : (
          <>
            {usableInListAds.length === 0 ? (
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
                {servers.map((srv) => (
                  <ServerCard key={srv.id} server={srv} />
                ))}
              </div>
            ) : servers.length >= 4 ? (
              <>
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
                  {servers.slice(0, 3).map((srv) => (
                    <ServerCard key={srv.id} server={srv} />
                  ))}
                </div>

                <InListAd ads={usableInListAds} initialIndex={0} className="my-6" />

                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
                  {(usableInListAds.length >= 2 && servers.length >= 7
                    ? servers.slice(3, 6)
                    : servers.slice(3)
                  ).map((srv) => (
                    <ServerCard key={srv.id} server={srv} />
                  ))}
                </div>

                {usableInListAds.length >= 2 && servers.length >= 7 && (
                  <>
                    <InListAd ads={usableInListAds} initialIndex={1} className="my-6" />
                    <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
                      {servers.slice(6).map((srv) => (
                        <ServerCard key={srv.id} server={srv} />
                      ))}
                    </div>
                  </>
                )}
              </>
            ) : (
              <>
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
                  {servers.map((srv) => (
                    <ServerCard key={srv.id} server={srv} />
                  ))}
                </div>
                {servers.length >= 2 && (
                  <InListAd ads={usableInListAds} initialIndex={0} className="mt-6" />
                )}
              </>
            )}

            <MobileInlineAd
              placement={mobileInlinePlacement}
              leftPlacement={leftPlacement}
              rightPlacement={rightPlacement}
              leftAds={leftAds}
              rightAds={rightAds}
            />

            {/* Pagination */}
            {pagination.totalPages > 1 && (
              <nav
                aria-label="Sayfalama"
                className="mt-10 flex items-center justify-center gap-2"
              >
                {pagination.page <= 1 ? (
                  <span
                    aria-disabled="true"
                    className="inline-flex items-center gap-1 px-3.5 py-2 rounded-lg bg-[#101218] border border-white/[0.08] text-xs text-[#D1CCC2] opacity-40 cursor-not-allowed"
                  >
                    <ChevronLeft className="w-4 h-4" />
                    <span>Önceki</span>
                  </span>
                ) : (
                  <AppLink
                    to={buildDirectoryHref({ page: pagination.page - 1 })}
                    rel="prev"
                    className="inline-flex items-center gap-1 px-3.5 py-2 rounded-lg bg-[#101218] border border-white/[0.08] text-xs text-[#D1CCC2] hover:border-white/20 cursor-pointer"
                  >
                    <ChevronLeft className="w-4 h-4" />
                    <span>Önceki</span>
                  </AppLink>
                )}

                {Array.from({ length: pagination.totalPages }, (_, idx) => idx + 1).map((p) => (
                  <AppLink
                    key={p}
                    to={buildDirectoryHref({ page: p })}
                    aria-current={p === pagination.page ? 'page' : undefined}
                    className={`inline-flex items-center justify-center w-9 h-9 rounded-lg text-xs font-mono-tabular font-semibold transition-colors cursor-pointer ${
                      p === pagination.page
                        ? 'bg-[#D4AF37] text-[#08090D]'
                        : 'bg-[#101218] border border-white/[0.08] text-[#D1CCC2] hover:border-white/20'
                    }`}
                  >
                    {p}
                  </AppLink>
                ))}

                {pagination.page >= pagination.totalPages ? (
                  <span
                    aria-disabled="true"
                    className="inline-flex items-center gap-1 px-3.5 py-2 rounded-lg bg-[#101218] border border-white/[0.08] text-xs text-[#D1CCC2] opacity-40 cursor-not-allowed"
                  >
                    <span>Sonraki</span>
                    <ChevronRight className="w-4 h-4" />
                  </span>
                ) : (
                  <AppLink
                    to={buildDirectoryHref({ page: pagination.page + 1 })}
                    rel="next"
                    className="inline-flex items-center gap-1 px-3.5 py-2 rounded-lg bg-[#101218] border border-white/[0.08] text-xs text-[#D1CCC2] hover:border-white/20 cursor-pointer"
                  >
                    <span>Sonraki</span>
                    <ChevronRight className="w-4 h-4" />
                  </AppLink>
                )}
              </nav>
            )}
          </>
        )}
      </div>
    </div>
  );
}
