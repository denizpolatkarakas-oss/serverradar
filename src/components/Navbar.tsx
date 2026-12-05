import { Menu, X } from 'lucide-react';
import { useState } from 'react';
import { useAuth } from '../context/AuthContext.tsx';
import { useRouter } from '../context/RouterContext.tsx';
import { BrandLogo } from './BrandLogo.tsx';

export function Navbar() {
  const { pathname, navigate } = useRouter();
  const { user, logout } = useAuth();
  const [mobileOpen, setMobileOpen] = useState(false);

  const navItems = [
    { label: 'Ana Sayfa', href: '/' },
    { label: 'Sunucular', href: '/sunucular' },
    { label: 'Açılış Takvimi', href: '/sunucular?status=upcoming&sort=opening_soon' },
    { label: 'Reklam Ver', href: '/reklam' },
    { label: 'Sunucu Ekle', href: user ? '/panel?tab=submit' : '/giris' },
  ];

  const handleNav = (href: string) => {
    setMobileOpen(false);
    navigate(href);
  };

  return (
    <header className="sticky top-0 z-40 h-16 bg-[#08090D]/90 backdrop-blur-md border-b border-white/[0.08]">
      <div className="max-w-7xl mx-auto h-full px-4 sm:px-6 lg:px-8 flex items-center justify-between gap-8">
        {/* Zone 1: Brand logo + wordmark */}
        <button
          type="button"
          onClick={() => handleNav('/')}
          aria-label="Server Bul Ana Sayfa"
          className="group inline-flex items-center whitespace-nowrap shrink-0 cursor-pointer focus:outline-none"
        >
          <BrandLogo size="md" />
        </button>

        {/* Zone 2: 5 concise single-line nav links */}
        <nav className="hidden lg:flex items-center gap-7 text-sm font-medium text-[#B8B2A6]" aria-label="Ana Menü">
          {navItems.map((item) => {
            const isActive =
              item.href === '/'
                ? pathname === '/'
                : pathname === item.href.split('?')[0] && !item.href.includes('?');
            return (
              <button
                key={item.label}
                type="button"
                onClick={() => handleNav(item.href)}
                className={`relative py-1 whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                  isActive ? 'text-[#F5F2EB]' : 'hover:text-[#F5F2EB]'
                }`}
              >
                {item.label}
                <span
                  className={`absolute left-0 right-0 -bottom-0.5 h-px bg-[#D4AF37] transition-opacity ${
                    isActive ? 'opacity-100' : 'opacity-0'
                  }`}
                />
              </button>
            );
          })}
        </nav>

        {/* Zone 3: 1 primary action */}
        <div className="flex items-center gap-3 shrink-0">
          {!user ? (
            <button
              type="button"
              onClick={() => handleNav('/giris')}
              className="hidden sm:inline-flex items-center justify-center px-5 py-2 rounded-lg bg-[#D4AF37] text-[#08090D] text-xs font-semibold hover:bg-[#E8C966] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Giriş Yap
            </button>
          ) : (
            <button
              type="button"
              onClick={() => handleNav(user.role === 'admin' ? '/admin' : '/panel')}
              className="hidden sm:inline-flex items-center justify-center px-5 py-2 rounded-lg bg-[#D4AF37] text-[#08090D] text-xs font-semibold hover:bg-[#E8C966] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              {user.role === 'admin' ? 'Yönetim Paneli' : 'Hesabım'}
            </button>
          )}

          <button
            type="button"
            onClick={() => setMobileOpen((v) => !v)}
            aria-label={mobileOpen ? 'Menüyü kapat' : 'Menüyü aç'}
            className="lg:hidden p-2 rounded-lg border border-white/[0.08] text-[#D1CCC2] hover:text-white cursor-pointer"
          >
            {mobileOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
          </button>
        </div>
      </div>

      {/* Mobile Drawer */}
      {mobileOpen && (
        <div className="lg:hidden bg-[#0D0F16] border-b border-white/[0.08] px-4 py-4 space-y-2">
          {navItems.map((item) => (
            <button
              key={item.label}
              type="button"
              onClick={() => handleNav(item.href)}
              className="block w-full text-left px-3 py-2.5 rounded-lg text-sm font-medium text-[#D1CCC2] hover:bg-white/[0.04] hover:text-[#E8C966] cursor-pointer"
            >
              {item.label}
            </button>
          ))}

          <div className="pt-2 border-t border-white/[0.06] flex flex-col gap-2">
            {!user ? (
              <button
                type="button"
                onClick={() => handleNav('/giris')}
                className="w-full py-2.5 rounded-lg bg-[#D4AF37] text-[#08090D] text-sm font-semibold cursor-pointer"
              >
                Giriş Yap
              </button>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => handleNav('/panel')}
                  className="w-full py-2.5 rounded-lg bg-[#161A24] text-[#F5F2EB] text-sm font-medium cursor-pointer"
                >
                  Kullanıcı Paneli ({user.username})
                </button>
                {user.role === 'admin' && (
                  <button
                    type="button"
                    onClick={() => handleNav('/admin')}
                    className="w-full py-2.5 rounded-lg bg-[#D4AF37] text-[#08090D] text-sm font-semibold cursor-pointer"
                  >
                    Yönetim Paneli
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    logout();
                    handleNav('/');
                  }}
                  className="w-full py-2 rounded-lg text-xs text-rose-400 hover:bg-rose-500/10 cursor-pointer"
                >
                  Çıkış Yap
                </button>
              </>
            )}
          </div>
        </div>
      )}
    </header>
  );
}
