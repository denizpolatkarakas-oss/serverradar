import { useAuth } from '../context/AuthContext.tsx';
import { useRouter } from '../context/RouterContext.tsx';
import { BrandLogo } from './BrandLogo.tsx';

export function Footer() {
  const { navigate } = useRouter();
  const { user } = useAuth();

  return (
    <footer className="bg-[#06070A] border-t border-white/[0.07] text-[#9A958C]">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-14">
        <div className="grid grid-cols-1 md:grid-cols-4 gap-10">
          <div className="md:col-span-2 space-y-3">
            <button
              type="button"
              onClick={() => navigate('/')}
              aria-label="Server Bul Ana Sayfa"
              className="group inline-flex items-center cursor-pointer focus:outline-none"
            >
              <BrandLogo size="sm" />
            </button>
            <p className="text-sm text-[#A8A298] max-w-md leading-relaxed">
              Yeni Dünyalar. Yeni Maceralar. Türkiye Metin2 private server topluluğu için
              doğrulanmış sunucu rehberi, açılış takvimi ve şeffaf reklam platformu.
            </p>
          </div>

          <div>
            <h4 className="text-xs font-semibold uppercase tracking-wider text-[#E8E6E1] mb-4">
              Keşfet
            </h4>
            <ul className="space-y-2.5 text-sm">
              <li>
                <button
                  type="button"
                  onClick={() => navigate('/sunucular')}
                  className="hover:text-[#E8C966] transition-colors cursor-pointer"
                >
                  Tüm Sunucular
                </button>
              </li>
              <li>
                <button
                  type="button"
                  onClick={() => navigate('/sunucular?status=upcoming')}
                  className="hover:text-[#E8C966] transition-colors cursor-pointer"
                >
                  Yaklaşan Açılışlar
                </button>
              </li>
              <li>
                <button
                  type="button"
                  onClick={() => navigate('/reklam')}
                  className="hover:text-[#E8C966] transition-colors cursor-pointer"
                >
                  Reklam Paketleri
                </button>
              </li>
              <li>
                <button
                  type="button"
                  onClick={() => navigate(user ? '/panel?tab=submit' : '/giris')}
                  className="hover:text-[#E8C966] transition-colors cursor-pointer"
                >
                  Sunucu Ekle
                </button>
              </li>
            </ul>
          </div>

          <div>
            <h4 className="text-xs font-semibold uppercase tracking-wider text-[#E8E6E1] mb-4">
              Kurumsal
            </h4>
            <ul className="space-y-2.5 text-sm">
              <li>
                <button
                  type="button"
                  onClick={() => navigate('/hakkimizda')}
                  className="hover:text-[#E8C966] transition-colors cursor-pointer"
                >
                  Hakkımızda
                </button>
              </li>
              <li>
                <button
                  type="button"
                  onClick={() => navigate('/iletisim')}
                  className="hover:text-[#E8C966] transition-colors cursor-pointer"
                >
                  İletişim
                </button>
              </li>
              <li>
                <button
                  type="button"
                  onClick={() => navigate('/gizlilik')}
                  className="hover:text-[#E8C966] transition-colors cursor-pointer"
                >
                  Gizlilik Politikası
                </button>
              </li>
              <li>
                <button
                  type="button"
                  onClick={() => navigate('/kullanim-kosullari')}
                  className="hover:text-[#E8C966] transition-colors cursor-pointer"
                >
                  Kullanım Koşulları
                </button>
              </li>
            </ul>
          </div>
        </div>

        <div className="mt-12 pt-6 border-t border-white/[0.06] flex flex-col sm:flex-row items-center justify-between gap-4 text-xs text-[#7D786F]">
          <p>© {new Date().getFullYear()} Server Bul. Tüm hakları saklıdır.</p>
          <p>Bağımsız Metin2 Private Server Listeleme ve Reklam Platformu</p>
        </div>
      </div>
    </footer>
  );
}
