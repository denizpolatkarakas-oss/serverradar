import { Mail, Send } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import { useRouter } from '../context/RouterContext.tsx';
import { apiRequest } from '../lib/api.ts';

export function AboutPage() {
  const { setSeoMeta, navigate } = useRouter();

  useEffect(() => {
    setSeoMeta(
      'Hakkımızda – ServerRadar',
      'ServerRadar hakkında bilgi edinin. Türkiye Metin2 private server topluluğu için güvenilir listeleme ve açılış takvimi platformu.'
    );
  }, [setSeoMeta]);

  return (
    <div className="min-h-screen bg-[#08090D] py-14 px-4">
      <div className="max-w-4xl mx-auto space-y-8">
        <div>
          <p className="text-xs font-medium uppercase tracking-widest text-[#E8C966] mb-2">
            Kurumsal
          </p>
          <h1 className="font-display text-3xl sm:text-4xl font-bold text-[#F5F2EB]">
            ServerRadar Hakkında
          </h1>
        </div>

        <div className="rounded-xl bg-[#101218] border border-white/[0.08] p-7 sm:p-10 space-y-5 text-sm sm:text-base text-[#C6C0B5] leading-relaxed">
          <p>
            <strong className="text-[#F5F2EB]">ServerRadar</strong>, Türkiye’deki Metin2 private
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
            <button
              type="button"
              onClick={() => navigate('/sunucular')}
              className="px-5 py-2.5 rounded-lg bg-[#D4AF37] text-[#08090D] text-xs font-semibold cursor-pointer"
            >
              Sunucu Rehberini Keşfet
            </button>
            <button
              type="button"
              onClick={() => navigate('/iletisim')}
              className="px-5 py-2.5 rounded-lg bg-[#161A24] border border-white/[0.1] text-xs font-semibold text-[#F5F2EB] cursor-pointer"
            >
              Bizimle İletişime Geçin
            </button>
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

  useEffect(() => {
    setSeoMeta('İletişim – ServerRadar', 'ServerRadar destek ve reklam ekibi ile iletişime geçin.');
  }, [setSeoMeta]);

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
            Sunucu onayları, reklam iş birlikleri ve teknik destek talepleriniz için bize yazın.
          </p>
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
    setSeoMeta('Gizlilik Politikası – ServerRadar', 'ServerRadar gizlilik ve veri koruma ilkeleri.');
  }, [setSeoMeta]);

  return (
    <div className="min-h-screen bg-[#08090D] py-14 px-4">
      <div className="max-w-4xl mx-auto rounded-xl bg-[#101218] border border-white/[0.08] p-7 sm:p-10 space-y-5 text-sm text-[#C6C0B5] leading-relaxed">
        <h1 className="font-display text-3xl font-bold text-[#F5F2EB]">Gizlilik Politikası</h1>
        <p>
          ServerRadar olarak kullanıcılarımızın hesap güvenliğine ve kişisel verilerinin gizliliğine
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
    setSeoMeta('Kullanım Koşulları – ServerRadar', 'ServerRadar platform kullanım şartları ve kuralları.');
  }, [setSeoMeta]);

  return (
    <div className="min-h-screen bg-[#08090D] py-14 px-4">
      <div className="max-w-4xl mx-auto rounded-xl bg-[#101218] border border-white/[0.08] p-7 sm:p-10 space-y-5 text-sm text-[#C6C0B5] leading-relaxed">
        <h1 className="font-display text-3xl font-bold text-[#F5F2EB]">Kullanım Koşulları</h1>
        <p>
          ServerRadar üzerinde listelenen tüm sunucular bağımsız topluluk projeleridir. Sunucu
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
