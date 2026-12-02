import { useCallback, useEffect, useMemo, useState } from 'react';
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
import { AdminDashboardPage } from './pages/AdminDashboardPage.tsx';
import { AdvertisingPage } from './pages/AdvertisingPage.tsx';
import { LoginPage, PasswordResetPage, RegisterPage } from './pages/AuthPages.tsx';
import { DirectoryPage } from './pages/DirectoryPage.tsx';
import { HomePage } from './pages/HomePage.tsx';
import { ServerDetailPage } from './pages/ServerDetailPage.tsx';
import { AboutPage, ContactPage, PrivacyPage, TermsPage } from './pages/StaticPages.tsx';
import { UserDashboardPage } from './pages/UserDashboardPage.tsx';
import type { AdPlacement } from './types/index.ts';

function AppRoutes() {
  const { pathname } = useRouter();
  const [placements, setPlacements] = useState<AdPlacement[]>([]);

  const isAdminRoute = pathname === '/admin';
  const isAuthRoute =
    pathname === '/giris' || pathname === '/kayit' || pathname === '/sifre-sifirla';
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
    refreshPlacements();
  }, [refreshPlacements, pathname]);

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

  const renderPage = () => {
    if (pathname === '/' || pathname === '') {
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
    if (pathname === '/sunucular') {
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
    if (pathname.startsWith('/sunucular/')) {
      const slug = decodeURIComponent(pathname.slice('/sunucular/'.length)).replace(/\/+$/, '');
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
            {renderPage()}
          </div>
          <DesktopSideRailAd placement={unified.right} ads={unified.rightSidebars} side="right" />
        </div>
      ) : (
        <div className="flex-1">{renderPage()}</div>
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
