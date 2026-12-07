import { ArrowUpRight, Check, Copy, Mail, Send } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import { buildWebPageJsonLd, CANONICAL_ORIGIN, DEFAULT_OG_IMAGE } from '../../shared/seo.ts';
import { AppLink } from '../components/AppLink.tsx';
import { useRouter } from '../context/RouterContext.tsx';
import { apiRequest } from '../lib/api.ts';

function WhatsAppIcon({ className = 'w-5 h-5' }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="currentColor"
      aria-hidden="true"
      className={className}
    >
      <path d="M12.04 2C6.58 2 2.13 6.45 2.13 11.91c0 1.75.46 3.45 1.32 4.95L2.05 22l5.25-1.38c1.45.79 3.08 1.21 4.74 1.21 5.46 0 9.91-4.45 9.91-9.91C21.95 6.45 17.5 2 12.04 2zm5.79 14.12c-.24.68-1.41 1.3-1.95 1.38-.5.07-1.13.1-1.82-.11-.42-.13-.96-.31-1.65-.61-2.9-1.25-4.79-4.18-4.93-4.37-.14-.19-1.18-1.57-1.18-2.99 0-1.42.75-2.12 1.01-2.41.26-.29.58-.36.77-.36.19 0 .39 0 .56.01.18.01.42-.07.66.5.24.58.82 2 .89 2.14.07.15.12.32.02.51-.1.19-.15.31-.29.48-.14.17-.31.38-.44.51-.14.15-.3.31-.13.6.17.29.76 1.25 1.63 2.02 1.12 1 2.07 1.31 2.36 1.46.29.14.46.12.63-.07.17-.2.72-.84.91-1.13.19-.29.39-.24.65-.14.26.1 1.69.8 1.98.94.29.15.48.22.55.34.07.12.07.7-.17 1.38z" />
    </svg>
  );
}

function DiscordIcon({ className = 'w-5 h-5' }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="currentColor"
      aria-hidden="true"
      className={className}
    >
      <path d="M19.27 5.33C17.94 4.71 16.5 4.26 15 4a.09.09 0 0 0-.07.03c-.18.33-.39.76-.53 1.09a16.09 16.09 0 0 0-4.8 0c-.14-.34-.35-.76-.54-1.09-.01-.02-.04-.03-.07-.03-1.5.26-2.93.71-4.27 1.33-.01 0-.02.01-.03.02-2.72 4.07-3.47 8.03-3.1 11.95 0 .02.01.04.03.05 1.8 1.32 3.53 2.12 5.24 2.65.03.01.06 0 .07-.02.4-.55.76-1.13 1.07-1.74.02-.04 0-.08-.04-.09-.57-.22-1.11-.48-1.64-.78-.04-.02-.04-.08-.01-.11.11-.08.22-.17.33-.25.02-.02.05-.02.07-.01 3.44 1.57 7.15 1.57 10.55 0 .02-.01.05-.01.07.01.11.09.22.17.33.26.04.03.04.09-.01.11-.52.31-1.07.56-1.64.78-.04.01-.05.06-.04.09.32.61.68 1.19 1.07 1.74.03.01.06.02.09.01 1.72-.53 3.45-1.33 5.25-2.65.02-.01.03-.03.03-.05.44-4.53-.73-8.46-3.1-11.95-.01-.01-.02-.02-.04-.02zM8.52 14.91c-1.03 0-1.89-.95-1.89-2.12s.84-2.12 1.89-2.12c1.06 0 1.9.96 1.89 2.12 0 1.17-.84 2.12-1.89 2.12zm6.97 0c-1.03 0-1.89-.95-1.89-2.12s.84-2.12 1.89-2.12c1.06 0 1.9.96 1.89 2.12 0 1.17-.83 2.12-1.89 2.12z" />
    </svg>
  );
}

export function AboutPage() {
  const { setSeoMeta } = useRouter();

  useEffect(() => {
    const title = 'Hakkımızda – Server Bul';
    const description =
      'Server Bul hakkında bilgi edinin. Türkiye Metin2 private server topluluğu için güvenilir listeleme ve açılış takvimi platformu.';
    setSeoMeta(title, description, {
      canonicalUrl: `${CANONICAL_ORIGIN}/hakkimizda`,
      robots: 'index, follow',
      ogType: 'website',
      imageUrl: DEFAULT_OG_IMAGE,
      jsonLd: buildWebPageJsonLd({
        path: '/hakkimizda',
        title,
        description,
        breadcrumbLabel: 'Hakkımızda',
      }),
    });
  }, [setSeoMeta]);

  return (
    <div className="min-h-screen bg-[#08090D] py-14 px-4">
      <div className="max-w-4xl mx-auto space-y-8">
        <div>
          <p className="text-xs font-medium uppercase tracking-widest text-[#E8C966] mb-2">
            Kurumsal
          </p>
          <h1 className="font-display text-3xl sm:text-4xl font-bold text-[#F5F2EB]">
            Server Bul Hakkında
          </h1>
        </div>

        <div className="rounded-xl bg-[#101218] border border-white/[0.08] p-7 sm:p-10 space-y-5 text-sm sm:text-base text-[#C6C0B5] leading-relaxed">
          <p>
            <strong className="text-[#F5F2EB]">Server Bul</strong>, Türkiye’deki Metin2 private
            server oyuncularını ve proje yöneticilerini şeffaf, düzenli ve doğrulanmış bir rehber
            çatısı altında buluşturmak amacıyla geliştirilmiştir.
          </p>
          <p>
            Platformumuzda listelenen tüm yeni sunucular yayınlanmadan önce içerik, bağlantı
            güvenliği ve kategori tutarlılığı açısından yönetici onayından geçirilir. Açılış
            takvimimiz sayesinde oyuncular yaklaşan Emek, Farm, PvP, Orta Emek ve Zor Emek
            projelerini geri sayım sayaçlarıyla takip edebilir.
          </p>
          <p>
            Sunucu sahipleri için sunduğumuz sponsorluk ve vitrin paketleri, yapay rakamlar yerine
            gerçek sayfa görüntülemeleri, afiş gösterimleri ve tıklama oranları (CTR) üzerinden
            raporlanır.
          </p>

          <div className="pt-4 flex flex-wrap gap-3">
            <AppLink
              to="/sunucular"
              className="inline-flex items-center justify-center px-5 py-2.5 rounded-lg bg-[#D4AF37] text-[#08090D] text-xs font-semibold hover:bg-[#E8C966] transition-colors cursor-pointer"
            >
              Sunucu Rehberini Keşfet
            </AppLink>
            <AppLink
              to="/iletisim"
              className="inline-flex items-center justify-center px-5 py-2.5 rounded-lg bg-[#161A24] border border-white/[0.1] text-xs font-semibold text-[#F5F2EB] hover:border-[#D4AF37]/50 transition-colors cursor-pointer"
            >
              Bizimle İletişime Geçin
            </AppLink>
          </div>
        </div>
      </div>
    </div>
  );
}

export function ContactPage() {
  const { setSeoMeta } = useRouter();
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [subject, setSubject] = useState('Genel İletişim');
  const [message, setMessage] = useState('');
  const [sending, setSending] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [copiedDiscord, setCopiedDiscord] = useState(false);

  useEffect(() => {
    const title = 'İletişim – Server Bul';
    const description = 'Server Bul destek ve reklam ekibi ile iletişime geçin.';
    setSeoMeta(title, description, {
      canonicalUrl: `${CANONICAL_ORIGIN}/iletisim`,
      robots: 'index, follow',
      ogType: 'website',
      imageUrl: DEFAULT_OG_IMAGE,
      jsonLd: buildWebPageJsonLd({
        path: '/iletisim',
        title,
        description,
        breadcrumbLabel: 'İletişim',
      }),
    });
  }, [setSeoMeta]);

  const handleCopyDiscord = async () => {
    const discordUsername = 'Denoxeno';
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(discordUsername);
      } else {
        const el = document.createElement('textarea');
        el.value = discordUsername;
        el.setAttribute('readonly', '');
        el.style.position = 'absolute';
        el.style.left = '-9999px';
        document.body.appendChild(el);
        el.select();
        document.execCommand('copy');
        document.body.removeChild(el);
      }
      setCopiedDiscord(true);
      setTimeout(() => setCopiedDiscord(false), 2000);
    } catch {
      setCopiedDiscord(false);
    }
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setSending(true);
    setFeedback(null);
    try {
      const res = await apiRequest<{ message: string }>('/api/contact', {
        method: 'POST',
        body: JSON.stringify({ name, email, subject, message }),
      });
      setFeedback({ type: 'ok', text: res.message });
      setName('');
      setEmail('');
      setMessage('');
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Mesaj gönderilemedi.',
      });
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#08090D] py-14 px-4">
      <div className="max-w-3xl mx-auto space-y-8">
        <div>
          <div className="flex items-center gap-2 text-xs font-medium text-[#E8C966] mb-2">
            <Mail className="w-4 h-4" />
            <span>Destek ve İş Birliği</span>
          </div>
          <h1 className="font-display text-3xl sm:text-4xl font-bold text-[#F5F2EB]">İletişim</h1>
          <p className="mt-2 text-sm text-[#9A958C]">
            Sunucu onayları, reklam iş birlikleri ve teknik destek talepleriniz için doğrudan
            iletişim kanallarımızdan veya aşağıdaki form üzerinden bize ulaşabilirsiniz.
          </p>
        </div>

        {/* Doğrudan İletişim Kanalları */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <a
            href="https://wa.me/905312436546"
            target="_blank"
            rel="noopener noreferrer"
            aria-label="WhatsApp üzerinden doğrudan sohbet başlat: 0531 243 6546"
            className="group rounded-xl bg-[#101218] border border-white/[0.08] hover:border-emerald-500/45 p-5 flex items-center justify-between gap-4 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#D4AF37]"
          >
            <div className="flex items-center gap-3.5 min-w-0">
              <div className="w-11 h-11 rounded-xl bg-emerald-500/12 border border-emerald-500/30 flex items-center justify-center text-emerald-400 shrink-0">
                <WhatsAppIcon className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <div className="text-xs text-[#9A958C]">WhatsApp</div>
                <div className="font-mono-tabular text-base font-semibold text-[#F5F2EB] mt-0.5 truncate">
                  0531 243 6546
                </div>
              </div>
            </div>
            <span className="inline-flex items-center gap-1 px-3 py-2 rounded-lg bg-emerald-500/12 border border-emerald-500/30 text-xs font-semibold text-emerald-300 group-hover:bg-emerald-500 group-hover:text-[#08090D] transition-colors whitespace-nowrap shrink-0">
              <span>Sohbeti Aç</span>
              <ArrowUpRight className="w-3.5 h-3.5" />
            </span>
          </a>

          <div className="rounded-xl bg-[#101218] border border-white/[0.08] p-5 flex items-center justify-between gap-4">
            <div className="flex items-center gap-3.5 min-w-0">
              <div className="w-11 h-11 rounded-xl bg-[#5865F2]/15 border border-[#5865F2]/35 flex items-center justify-center text-[#8C96FF] shrink-0">
                <DiscordIcon className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <div className="text-xs text-[#9A958C]">Discord</div>
                <div className="font-mono-tabular text-base font-semibold text-[#F5F2EB] mt-0.5 truncate">
                  Denoxeno
                </div>
              </div>
            </div>
            <button
              type="button"
              onClick={handleCopyDiscord}
              aria-label="Discord kullanıcı adı Denoxeno kopyala"
              className={`min-h-[40px] inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#D4AF37] ${
                copiedDiscord
                  ? 'bg-[#D4AF37] border-[#D4AF37] text-[#08090D]'
                  : 'bg-[#161A24] border-white/[0.12] text-[#E8E6E1] hover:border-[#D4AF37]/60 hover:text-[#E8C966]'
              }`}
            >
              {copiedDiscord ? (
                <>
                  <Check className="w-3.5 h-3.5" />
                  <span>Kopyalandı</span>
                </>
              ) : (
                <>
                  <Copy className="w-3.5 h-3.5" />
                  <span>Kopyala</span>
                </>
              )}
            </button>
          </div>
        </div>

        <div className="rounded-xl bg-[#101218] border border-white/[0.08] p-6 sm:p-8">
          {feedback && (
            <div
              className={`mb-5 rounded-lg px-4 py-3 text-sm border ${
                feedback.type === 'ok'
                  ? 'bg-emerald-950/30 border-emerald-500/30 text-emerald-300'
                  : 'bg-rose-950/30 border-rose-500/30 text-rose-300'
              }`}
            >
              {feedback.text}
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium text-[#D1CCC2] mb-1.5">
                  Adınız Soyadınız *
                </label>
                <input
                  type="text"
                  required
                  minLength={2}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="w-full rounded-lg bg-[#08090D] border border-white/[0.1] px-3.5 py-2.5 text-sm text-[#F5F2EB]"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#D1CCC2] mb-1.5">
                  E-posta Adresiniz *
                </label>
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="w-full rounded-lg bg-[#08090D] border border-white/[0.1] px-3.5 py-2.5 text-sm text-[#F5F2EB]"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-[#D1CCC2] mb-1.5">Konu</label>
              <select
                value={subject}
                onChange={(e) => setSubject(e.target.value)}
                className="w-full rounded-lg bg-[#08090D] border border-white/[0.1] px-3.5 py-2.5 text-sm text-[#F5F2EB]"
              >
                <option value="Genel İletişim">Genel İletişim</option>
                <option value="Sunucu Başvurusu">Sunucu Başvurusu</option>
                <option value="Reklam ve Sponsorluk">Reklam ve Sponsorluk</option>
                <option value="Hata Bildirimi">Hata Bildirimi</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-[#D1CCC2] mb-1.5">
                Mesajınız (En az 10 karakter) *
              </label>
              <textarea
                required
                minLength={10}
                rows={5}
                value={message}
                onChange={(e) => setMessage(e.target.value)}
                className="w-full rounded-lg bg-[#08090D] border border-white/[0.1] px-3.5 py-2.5 text-sm text-[#F5F2EB]"
              />
            </div>

            <button
              type="submit"
              disabled={sending}
              className="inline-flex items-center gap-2 px-6 py-2.5 rounded-lg bg-[#D4AF37] text-[#08090D] text-sm font-semibold hover:bg-[#E8C966] cursor-pointer disabled:opacity-50"
            >
              <Send className="w-4 h-4" />
              <span>{sending ? 'Gönderiliyor...' : 'Mesajı Gönder'}</span>
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}

export function PrivacyPage() {
  const { setSeoMeta } = useRouter();
  useEffect(() => {
    const title = 'Gizlilik Politikası – Server Bul';
    const description = 'Server Bul gizlilik ve veri koruma ilkeleri.';
    setSeoMeta(title, description, {
      canonicalUrl: `${CANONICAL_ORIGIN}/gizlilik`,
      robots: 'index, follow',
      ogType: 'website',
      imageUrl: DEFAULT_OG_IMAGE,
      jsonLd: buildWebPageJsonLd({
        path: '/gizlilik',
        title,
        description,
        breadcrumbLabel: 'Gizlilik Politikası',
      }),
    });
  }, [setSeoMeta]);

  return (
    <div className="min-h-screen bg-[#08090D] py-14 px-4">
      <div className="max-w-4xl mx-auto rounded-xl bg-[#101218] border border-white/[0.08] p-7 sm:p-10 space-y-5 text-sm text-[#C6C0B5] leading-relaxed">
        <h1 className="font-display text-3xl font-bold text-[#F5F2EB]">Gizlilik Politikası</h1>
        <p>
          Server Bul olarak kullanıcılarımızın hesap güvenliğine ve kişisel verilerinin gizliliğine
          büyük önem veriyoruz. Kayıt sırasında paylaşılan e-posta adresi, kullanıcı adı ve Discord
          bilgileri yalnızca sunucu başvurularının yönetilmesi ve kullanıcı doğrulaması amacıyla
          işlenir.
        </p>
        <p>
          Ziyaretçi analizleri (sayfa görüntüleme ve reklam etkileşim sayıları) tekil ziyaretçilerin
          kimliğini doğrudan açığa çıkarmayacak şekilde tek yönlü özetlenerek (hash) saklanır ve
          yalnızca platform performans raporlamasında kullanılır.
        </p>
        <p>
          Parolalarınız veritabanında hiçbir zaman düz metin olarak tutulmaz; her kullanıcı için
          benzersiz tuzlama (salt) ve tek yönlü kriptografik özetleme ile korunur.
        </p>
      </div>
    </div>
  );
}

export function TermsPage() {
  const { setSeoMeta } = useRouter();
  useEffect(() => {
    const title = 'Kullanım Koşulları – Server Bul';
    const description = 'Server Bul platform kullanım şartları ve kuralları.';
    setSeoMeta(title, description, {
      canonicalUrl: `${CANONICAL_ORIGIN}/kullanim-kosullari`,
      robots: 'index, follow',
      ogType: 'website',
      imageUrl: DEFAULT_OG_IMAGE,
      jsonLd: buildWebPageJsonLd({
        path: '/kullanim-kosullari',
        title,
        description,
        breadcrumbLabel: 'Kullanım Koşulları',
      }),
    });
  }, [setSeoMeta]);

  return (
    <div className="min-h-screen bg-[#08090D] py-14 px-4">
      <div className="max-w-4xl mx-auto rounded-xl bg-[#101218] border border-white/[0.08] p-7 sm:p-10 space-y-5 text-sm text-[#C6C0B5] leading-relaxed">
        <h1 className="font-display text-3xl font-bold text-[#F5F2EB]">Kullanım Koşulları</h1>
        <p>
          Server Bul üzerinde listelenen tüm sunucular bağımsız topluluk projeleridir. Sunucu
          sahipleri ekledikleri tanıtım içeriklerinin, açılış tarihlerinin ve harici web/Discord
          bağlantılarının doğruluğundan sorumludur.
        </p>
        <p>
          Yanıltıcı bilgi içeren, zararlı bağlantılara yönlendiren veya platform kurallarına aykırı
          olan başvurular yönetici incelemesi sonucunda reddedilebilir veya yayından kaldırılabilir.
        </p>
        <p>
          Reklam ve sponsorluk talepleri, manuel ödeme doğrulaması tamamlandıktan sonra belirtilen
          süre boyunca aktif kalır.
        </p>
      </div>
    </div>
  );
}
