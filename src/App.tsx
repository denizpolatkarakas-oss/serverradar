import { useCallback, useEffect, useState } from 'react';
import {
  AdPopupModal,
  DesktopSideRailAd,
  TopPlacementBanner,
} from './components/AdPlacements.tsx';
import { Footer } from './components/Footer.tsx';
import { Navbar } from './components/Navbar.tsx';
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
import type { AdPlacement, AdPlacementSlotKey } from './types/index.ts';

function AppRoutes() {
  const { pathname } = useRouter();
  const [placements, setPlacements] = useState<AdPlacement[]>([]);

  const isAdminRoute = pathname === '/admin';
  const isAuthRoute =
    pathname === '/giris' || pathname === '/kayit' || pathname === '/sifre-sifirla';
  const showPublicAds = !isAdminRoute && !isAuthRoute;

  const refreshPlacements = useCallback(() => {
    if (!showPublicAds) return;
    apiRequest<{ placements: AdPlacement[] }>('/api/ads/placements?device=all')
      .then((res) => setPlacements(res.placements || []))
      .catch(() => {});
  }, [showPublicAds]);

  useEffect(() => {
    refreshPlacements();
  }, [refreshPlacements, pathname]);

  const bySlot = (slot: AdPlacementSlotKey): AdPlacement | undefined =>
    placements.find((p) => p.slot_key === slot);

  const renderPage = () => {
    if (pathname === '/' || pathname === '') {
      return <HomePage mobileInlinePlacement={bySlot('mobile_inline')} />;
    }
    if (pathname === '/sunucular') {
      return <DirectoryPage mobileInlinePlacement={bySlot('mobile_inline')} />;
    }
    if (pathname.startsWith('/sunucular/')) {
      const slug = decodeURIComponent(pathname.slice('/sunucular/'.length)).replace(/\/+$/, '');
      if (slug) {
        return <ServerDetailPage slug={slug} />;
      }
      return <DirectoryPage mobileInlinePlacement={bySlot('mobile_inline')} />;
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
    return <HomePage mobileInlinePlacement={bySlot('mobile_inline')} />;
  };

  return (
    <div className="min-h-screen flex flex-col bg-[#08090D] text-[#E8E6E1]">
      <Navbar />
      {showPublicAds && (
        <TopPlacementBanner
          desktopPlacement={bySlot('desktop_top')}
          mobilePlacement={bySlot('mobile_top')}
        />
      )}

      {showPublicAds ? (
        <div className="flex-1 w-full max-w-[1680px] mx-auto flex justify-center gap-6 2xl:px-6">
          <DesktopSideRailAd placement={bySlot('desktop_left')} side="left" />
          <div className="flex-1 min-w-0">{renderPage()}</div>
          <DesktopSideRailAd placement={bySlot('desktop_right')} side="right" />
        </div>
      ) : (
        <div className="flex-1">{renderPage()}</div>
      )}

      {!isAdminRoute && <Footer />}
      {showPublicAds && (
        <AdPopupModal
          desktopPlacement={bySlot('desktop_popup')}
          mobilePlacement={bySlot('mobile_popup')}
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
