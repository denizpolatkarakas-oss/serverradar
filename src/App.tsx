import { Footer } from './components/Footer.tsx';
import { Navbar } from './components/Navbar.tsx';
import { AuthProvider } from './context/AuthContext.tsx';
import { RouterProvider, useRouter } from './context/RouterContext.tsx';
import { AdminDashboardPage } from './pages/AdminDashboardPage.tsx';
import { AdvertisingPage } from './pages/AdvertisingPage.tsx';
import { LoginPage, PasswordResetPage, RegisterPage } from './pages/AuthPages.tsx';
import { DirectoryPage } from './pages/DirectoryPage.tsx';
import { HomePage } from './pages/HomePage.tsx';
import { ServerDetailPage } from './pages/ServerDetailPage.tsx';
import { AboutPage, ContactPage, PrivacyPage, TermsPage } from './pages/StaticPages.tsx';
import { UserDashboardPage } from './pages/UserDashboardPage.tsx';

function AppRoutes() {
  const { pathname } = useRouter();

  const renderPage = () => {
    if (pathname === '/' || pathname === '') {
      return <HomePage />;
    }
    if (pathname === '/sunucular') {
      return <DirectoryPage />;
    }
    if (pathname.startsWith('/sunucular/')) {
      const slug = decodeURIComponent(pathname.slice('/sunucular/'.length)).replace(/\/+$/, '');
      if (slug) {
        return <ServerDetailPage slug={slug} />;
      }
      return <DirectoryPage />;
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
    return <HomePage />;
  };

  const isAdminRoute = pathname === '/admin';

  return (
    <div className="min-h-screen flex flex-col bg-[#08090D] text-[#E8E6E1]">
      <Navbar />
      <div className="flex-1">{renderPage()}</div>
      {!isAdminRoute && <Footer />}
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
