import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import {
  buildSeoCollectionJsonLd,
  CANONICAL_ORIGIN,
  DEFAULT_OG_IMAGE,
  SEO_COLLECTION_PAGES,
  type SeoCollectionPageConfig,
} from '../../shared/seo.ts';
import { InListAd, MobileInlineAd } from '../components/AdPlacements.tsx';
import { AppLink } from '../components/AppLink.tsx';
import { ServerCard } from '../components/ServerCard.tsx';
import { hasUsablePlacement } from '../config/adSlots.ts';
import { useRouter } from '../context/RouterContext.tsx';
import { apiRequest } from '../lib/api.ts';
import type { AdPlacement, ServerItem } from '../types/index.ts';

interface CollectionResponse {
  servers: ServerItem[];
  pagination: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
}

export function SeoCollectionPage({
  page,
  mobileInlinePlacement,
  leftPlacement,
  rightPlacement,
  leftAds,
  rightAds,
  inListAds,
}: {
  page: SeoCollectionPageConfig;
  mobileInlinePlacement?: AdPlacement;
  leftPlacement?: AdPlacement;
  rightPlacement?: AdPlacement;
  leftAds?: AdPlacement[];
  rightAds?: AdPlacement[];
  inListAds?: AdPlacement[];
}) {
  const { search, setSeoMeta } = useRouter();
  const params = new URLSearchParams(search);
  const currentPage = Math.max(1, Number(params.get('page') || 1) || 1);

  const [servers, setServers] = useState<ServerItem[]>([]);
  const [pagination, setPagination] = useState({ page: 1, limit: 9, total: 0, totalPages: 1 });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setSeoMeta(page.title, page.description, {
      canonicalUrl: `${CANONICAL_ORIGIN}${page.path}`,
      robots: 'index, follow',
      ogType: 'website',
      imageUrl: DEFAULT_OG_IMAGE,
      jsonLd: buildSeoCollectionJsonLd(
        page,
        servers.map((s) => ({ name: s.name, slug: s.slug }))
      ),
    });
  }, [setSeoMeta, page, servers]);

  const fetchServers = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams({
        q: '',
        type: page.filter.type,
        status: page.filter.status,
        dateFilter: page.filter.dateFilter,
        sort: page.filter.sort,
        page: String(currentPage),
        limit: '9',
      });
      const res = await apiRequest<CollectionResponse>(`/api/servers?${qs.toString()}`, {
        cache: 'no-store',
      });
      setServers(res.servers);
      setPagination(res.pagination);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sunucular yüklenirken hata oluştu.');
    } finally {
      setLoading(false);
    }
  }, [page.filter, currentPage]);

  useEffect(() => {
    fetchServers();
  }, [fetchServers]);

  const buildPageHref = (targetPage: number): string => {
    if (targetPage <= 1) return page.path;
    return `${page.path}?page=${targetPage}`;
  };

  const usableInListAds = (inListAds ?? []).filter(hasUsablePlacement);

  return (
    <div className="min-h-screen bg-[#08090D] py-10 sm:py-14">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        {/* Breadcrumb */}
        <nav aria-label="Breadcrumb" className="mb-5 flex flex-wrap items-center gap-2 text-xs text-[#9A958C]">
          <AppLink to="/" className="hover:text-[#E8C966] transition-colors">
            Ana Sayfa
          </AppLink>
          <span aria-hidden="true">/</span>
          <AppLink to="/sunucular" className="hover:text-[#E8C966] transition-colors">
            Sunucular
          </AppLink>
          <span aria-hidden="true">/</span>
          <span className="text-[#E8E6E1] font-medium">{page.breadcrumbLabel}</span>
        </nav>

        {/* Page Heading */}
        <div className="mb-6">
          <h1 className="font-display text-3xl sm:text-4xl font-bold text-[#F5F2EB]">
            {page.h1}
          </h1>
          <p className="mt-2 text-sm sm:text-base text-[#9A958C] max-w-3xl">
            {page.subtitle}
          </p>
        </div>

        {/* Clean Category & Special Lists Bar */}
        <nav
          aria-label="Metin2 Sunucu Listeleri"
          className="mb-8 flex flex-wrap items-center gap-2 rounded-xl bg-[#101218] border border-white/[0.08] p-3"
        >
          <AppLink
            to="/sunucular"
            className="px-3.5 py-2 rounded-lg text-xs font-medium bg-[#08090D] border border-white/[0.08] text-[#D1CCC2] hover:border-[#D4AF37]/50 hover:text-[#F5F2EB] transition-colors"
          >
            Tüm Sunucular
          </AppLink>
          {SEO_COLLECTION_PAGES.map((item) => {
            const isActive = item.path === page.path;
            return (
              <AppLink
                key={item.path}
                to={item.path}
                aria-current={isActive ? 'page' : undefined}
                className={`px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors ${
                  isActive
                    ? 'bg-[#D4AF37] text-[#08090D]'
                    : 'bg-[#08090D] border border-white/[0.08] text-[#D1CCC2] hover:border-[#D4AF37]/50 hover:text-[#F5F2EB]'
                }`}
              >
                {item.shortNavLabel}
              </AppLink>
            );
          })}
        </nav>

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
              Bu Kategoride Henüz Aktif Sunucu Bulunmuyor
            </h2>
            <p className="text-sm text-[#9A958C] max-w-md mx-auto">
              {page.breadcrumbLabel} listesinde şu anda aktif sunucu kaydı bulunmuyor. Tüm güncel
              Metin2 private serverları görmek için sunucu rehberini inceleyebilirsiniz.
            </p>
            <div className="pt-1">
              <AppLink
                to="/sunucular"
                className="inline-flex items-center justify-center px-5 py-2.5 rounded-lg bg-[#D4AF37] text-[#08090D] text-xs font-semibold hover:bg-[#E8C966] transition-colors"
              >
                Tüm Sunucuları İncele
              </AppLink>
            </div>
          </div>
        ) : (
          <>
            {usableInListAds.length === 0 ? (
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
                {servers.map((srv, idx) => (
                  <ServerCard key={srv.id} server={srv} eagerCover={idx === 0} />
                ))}
              </div>
            ) : servers.length >= 4 ? (
              <>
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
                  {servers.slice(0, 3).map((srv, idx) => (
                    <ServerCard key={srv.id} server={srv} eagerCover={idx === 0} />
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
                  {servers.map((srv, idx) => (
                    <ServerCard key={srv.id} server={srv} eagerCover={idx === 0} />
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
                    to={buildPageHref(pagination.page - 1)}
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
                    to={buildPageHref(p)}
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
                    to={buildPageHref(pagination.page + 1)}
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

        {/* Editorial SEO Guide Section */}
        <section
          aria-label={page.introHeading}
          className="mt-12 rounded-xl bg-[#101218] border border-white/[0.08] p-6 sm:p-8 space-y-4"
        >
          <h2 className="font-display text-xl sm:text-2xl font-bold text-[#F5F2EB]">
            {page.introHeading}
          </h2>
          <div className="space-y-3 text-sm sm:text-[15px] text-[#B8B2A6] leading-relaxed">
            {page.introParagraphs.map((paragraph, idx) => (
              <p key={idx}>{paragraph}</p>
            ))}
          </div>
        </section>

        {/* Visible Unique FAQ Section */}
        {page.faq.length > 0 && (
          <section
            aria-label="Sıkça Sorulan Sorular"
            className="mt-8 rounded-xl bg-[#101218] border border-white/[0.08] p-6 sm:p-8 space-y-6"
          >
            <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
              <div>
                <h2 className="font-display text-xl sm:text-2xl font-bold text-[#F5F2EB]">
                  Sıkça Sorulan Sorular
                </h2>
                <p className="mt-1 text-xs sm:text-sm text-[#9A958C]">
                  {page.breadcrumbLabel} hakkında oyuncuların en çok merak ettiği konular.
                </p>
              </div>
              <AppLink
                to="/sunucular"
                className="text-xs sm:text-sm font-medium text-[#E8C966] hover:text-[#F4E3A1] transition-colors whitespace-nowrap shrink-0"
              >
                Detaylı Sunucu Filtrelerini Aç
              </AppLink>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {page.faq.map((item, idx) => (
                <article
                  key={idx}
                  className="rounded-lg bg-[#0B0D13] border border-white/[0.07] p-5 space-y-2"
                >
                  <h3 className="font-display text-sm sm:text-base font-bold text-[#F5F2EB] leading-snug">
                    {item.question}
                  </h3>
                  <p className="text-xs sm:text-sm text-[#A8A298] leading-relaxed">
                    {item.answer}
                  </p>
                </article>
              ))}
            </div>
          </section>
        )}
      </div>
    </div>
  );
}
