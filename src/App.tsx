import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { getSeoCollectionPageByPath } from '../shared/seo.ts';
import {
  AboveFooterAd,
  AdPopupModal,
  DesktopSideRailAd,
  TopPlacementBanner,
} from './components/AdPlacements.tsx';
import { Footer } from './components/Footer.tsx';
import { LiveSupportWidget } from './components/LiveSupportWidget.tsx';
import { Navbar } from './components/Navbar.tsx';
import { resolveUnifiedPlacements } from './config/adSlots.ts';
import { AuthProvider } from './context/AuthContext.tsx';
import { RouterProvider, useRouter } from './context/RouterContext.tsx';
import { apiRequest } from './lib/api.ts';
import { getInitialSsrPlacements, markSsrPlacementsConsumed } from './lib/ssrBootstrap.ts';
import { HomePage } from './pages/HomePage.tsx';
import type { AdPlacement } from './types/index.ts';

const AdminDashboardPage = lazy(() =>
  import('./pages/AdminDashboardPage.tsx').then((m) => ({ default: m.AdminDashboardPage }))
);
const AdvertisingPage = lazy(() =>
  import('./pages/AdvertisingPage.tsx').then((m) => ({ default: m.AdvertisingPage }))
);
const LoginPage = lazy(() =>
  import('./pages/AuthPages.tsx').then((m) => ({ default: m.LoginPage }))
);
const RegisterPage = lazy(() =>
  import('./pages/AuthPages.tsx').then((m) => ({ default: m.RegisterPage }))
);
const PasswordResetPage = lazy(() =>
  import('./pages/AuthPages.tsx').then((m) => ({ default: m.PasswordResetPage }))
);
const DirectoryPage = lazy(() =>
  import('./pages/DirectoryPage.tsx').then((m) => ({ default: m.DirectoryPage }))
);
const SeoCollectionPage = lazy(() =>
  import('./pages/SeoCollectionPage.tsx').then((m) => ({ default: m.SeoCollectionPage }))
);
const ServerDetailPage = lazy(() =>
  import('./pages/ServerDetailPage.tsx').then((m) => ({ default: m.ServerDetailPage }))
);
const AboutPage = lazy(() =>
  import('./pages/StaticPages.tsx').then((m) => ({ default: m.AboutPage }))
);
const ContactPage = lazy(() =>
  import('./pages/StaticPages.tsx').then((m) => ({ default: m.ContactPage }))
);
const PrivacyPage = lazy(() =>
  import('./pages/StaticPages.tsx').then((m) => ({ default: m.PrivacyPage }))
);
const TermsPage = lazy(() =>
  import('./pages/StaticPages.tsx').then((m) => ({ default: m.TermsPage }))
);
const UserDashboardPage = lazy(() =>
  import('./pages/UserDashboardPage.tsx').then((m) => ({ default: m.UserDashboardPage }))
);

function RouteFallback() {
  return (
    <div className="min-h-[60vh] bg-[#08090D] flex items-center justify-center px-4">
      <div className="w-8 h-8 rounded-full border-2 border-[#D4AF37]/30 border-t-[#D4AF37] animate-spin" />
    </div>
  );
}

function AppRoutes() {
  const { pathname } = useRouter();
  const normalizedPathname =
    pathname === '' ? '/' : pathname.length > 1 ? pathname.replace(/\/+$/, '') : pathname;

  const initialSsrPlacements = getInitialSsrPlacements(normalizedPathname);
  const [placements, setPlacements] = useState<AdPlacement[]>(() => initialSsrPlacements ?? []);
  const ssrInitialPathRef = useRef<string | null>(
    initialSsrPlacements ? normalizedPathname : null
  );

  const isAdminRoute = normalizedPathname === '/admin';
  const isAuthRoute =
    normalizedPathname === '/giris' ||
    normalizedPathname === '/kayit' ||
    normalizedPathname === '/sifre-sifirla';
  const showPublicAds = !isAdminRoute && !isAuthRoute;

  const refreshPlacements = useCallback(() => {
    if (!showPublicAds) return;
    apiRequest<{ placements: AdPlacement[] }>('/api/ads/placements?device=all', {
      cache: 'no-store',
    })
      .then((res) => setPlacements(res.placements || []))
      .catch(() => {});
  }, [showPublicAds]);

  useEffect(() => {
    if (ssrInitialPathRef.current && ssrInitialPathRef.current === normalizedPathname) {
      ssrInitialPathRef.current = null;
      markSsrPlacementsConsumed();
      return;
    }
    refreshPlacements();
  }, [refreshPlacements, normalizedPathname]);

  useEffect(() => {
    if (!showPublicAds) return;
    const onUpdated = () => refreshPlacements();
    const onFocus = () => refreshPlacements();
    window.addEventListener('serverradar:placements-updated', onUpdated);
    window.addEventListener('focus', onFocus);
    return () => {
      window.removeEventListener('serverradar:placements-updated', onUpdated);
      window.removeEventListener('focus', onFocus);
    };
  }, [showPublicAds, refreshPlacements]);

  const unified = useMemo(() => resolveUnifiedPlacements(placements), [placements]);
  const legacyMobileInline = useMemo(
    () => placements.find((p) => p.slot_key === 'mobile_inline'),
    [placements]
  );

  const seoCollectionPage = getSeoCollectionPageByPath(normalizedPathname);

  const renderPage = () => {
    if (normalizedPathname === '/') {
      return (
        <HomePage
          mobileInlinePlacement={legacyMobileInline}
          leftPlacement={unified.mobileSides.left}
          rightPlacement={unified.mobileSides.right}
          leftAds={unified.leftSidebars}
          rightAds={unified.rightSidebars}
          sliderPlacements={unified.centerAds}
          inListAds={unified.inListAds}
        />
      );
    }
    if (normalizedPathname === '/sunucular') {
      return (
        <DirectoryPage
          mobileInlinePlacement={legacyMobileInline}
          leftPlacement={unified.mobileSides.left}
          rightPlacement={unified.mobileSides.right}
          leftAds={unified.leftSidebars}
          rightAds={unified.rightSidebars}
          inListAds={unified.inListAds}
        />
      );
    }
    if (seoCollectionPage) {
      return (
        <SeoCollectionPage
          page={seoCollectionPage}
          mobileInlinePlacement={legacyMobileInline}
          leftPlacement={unified.mobileSides.left}
          rightPlacement={unified.mobileSides.right}
          leftAds={unified.leftSidebars}
          rightAds={unified.rightSidebars}
          inListAds={unified.inListAds}
        />
      );
    }
    if (normalizedPathname.startsWith('/sunucular/')) {
      const slug = decodeURIComponent(normalizedPathname.slice('/sunucular/'.length)).replace(
        /\/+$/,
        ''
      );
      if (slug) {
        return <ServerDetailPage slug={slug} />;
      }
      return (
        <DirectoryPage
          mobileInlinePlacement={legacyMobileInline}
          leftPlacement={unified.mobileSides.left}
          rightPlacement={unified.mobileSides.right}
          leftAds={unified.leftSidebars}
          rightAds={unified.rightSidebars}
          inListAds={unified.inListAds}
        />
      );
    }
    if (pathname === '/reklam') {
      return <AdvertisingPage />;
    }
    if (pathname === '/giris') {
      return <LoginPage />;
    }
    if (pathname === '/kayit') {
      return <RegisterPage />;
    }
    if (pathname === '/sifre-sifirla') {
      return <PasswordResetPage />;
    }
    if (pathname === '/panel') {
      return <UserDashboardPage />;
    }
    if (pathname === '/admin') {
      return <AdminDashboardPage />;
    }
    if (pathname === '/hakkimizda') {
      return <AboutPage />;
    }
    if (pathname === '/iletisim') {
      return <ContactPage />;
    }
    if (pathname === '/gizlilik') {
      return <PrivacyPage />;
    }
    if (pathname === '/kullanim-kosullari') {
      return <TermsPage />;
    }
    return (
      <HomePage
        mobileInlinePlacement={legacyMobileInline}
        leftPlacement={unified.mobileSides.left}
        rightPlacement={unified.mobileSides.right}
        leftAds={unified.leftSidebars}
        rightAds={unified.rightSidebars}
        sliderPlacements={unified.centerAds}
        inListAds={unified.inListAds}
      />
    );
  };

  return (
    <div className="min-h-screen flex flex-col bg-[#08090D] text-[#E8E6E1] overflow-x-clip">
      <Navbar />

      {showPublicAds ? (
        <div className="flex-1 w-full max-w-[1720px] mx-auto flex justify-center gap-3 xl:gap-4 2xl:gap-6 lg:px-3 xl:px-4 2xl:px-6">
          <DesktopSideRailAd placement={unified.left} ads={unified.leftSidebars} side="left" />
          <div className="flex-1 min-w-0">
            <TopPlacementBanner
              desktopPlacement={unified.topDesktop}
              mobilePlacement={unified.topMobile}
              ads={unified.topBanners}
            />
            <Suspense fallback={<RouteFallback />}>{renderPage()}</Suspense>
          </div>
          <DesktopSideRailAd placement={unified.right} ads={unified.rightSidebars} side="right" />
        </div>
      ) : (
        <div className="flex-1">
          <Suspense fallback={<RouteFallback />}>{renderPage()}</Suspense>
        </div>
      )}

      {showPublicAds && <AboveFooterAd ads={unified.aboveFooterAds} />}
      {!isAdminRoute && <Footer />}
      {!isAdminRoute && <LiveSupportWidget />}
      {showPublicAds && (
        <AdPopupModal
          desktopPlacement={unified.popupDesktop}
          mobilePlacement={unified.popupMobile}
          ads={unified.entryPopups}
        />
      )}
    </div>
  );
}

export default function App() {
  return (
    <AuthProvider>
      <RouterProvider>
        <AppRoutes />
      </RouterProvider>
    </AuthProvider>
  );
}
