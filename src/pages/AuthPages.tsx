import { KeyRound, ShieldCheck } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import { useAuth } from '../context/AuthContext.tsx';
import { useRouter } from '../context/RouterContext.tsx';
import { apiRequest } from '../lib/api.ts';

function getSafeRedirectPath(search: string): string | null {
  const raw = new URLSearchParams(search).get('redirect');
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed.startsWith('/') || trimmed.startsWith('//')) return null;
  return trimmed;
}

export function LoginPage() {
  const { login, bootstrapAdmin, bootstrapStatus, loading: authLoading, refreshBootstrap } = useAuth();
  const { navigate, search, setSeoMeta } = useRouter();
  const autoSetup = new URLSearchParams(search).get('setup') === 'admin';
  const redirectTarget = getSafeRedirectPath(search);

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  // First-run admin setup form state
  const [showAdminSetup, setShowAdminSetup] = useState(autoSetup);
  const [adminEmail, setAdminEmail] = useState('');
  const [adminUsername, setAdminUsername] = useState('');
  const [adminFullName, setAdminFullName] = useState('');
  const [adminPassword, setAdminPassword] = useState('');
  const [adminError, setAdminError] = useState<string | null>(null);
  const [adminSubmitting, setAdminSubmitting] = useState(false);

  useEffect(() => {
    setSeoMeta('Giriş Yap – Server Bul', 'Server Bul hesabınıza giriş yapın.', {
      canonicalUrl: null,
      robots: 'noindex, nofollow',
      jsonLd: null,
    });
    refreshBootstrap();
  }, [setSeoMeta, refreshBootstrap]);

  useEffect(() => {
    if (autoSetup) setShowAdminSetup(true);
  }, [autoSetup]);

  const handleLogin = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const loggedIn = await login(email, password);
      navigate(redirectTarget || (loggedIn.role === 'admin' ? '/admin' : '/panel'));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Giriş yapılamadı.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleBootstrapAdmin = async (e: FormEvent) => {
    e.preventDefault();
    setAdminError(null);
    setAdminSubmitting(true);
    try {
      await bootstrapAdmin({
        email: adminEmail,
        username: adminUsername,
        full_name: adminFullName,
        password: adminPassword,
      });
      navigate('/admin');
    } catch (err) {
      setAdminError(err instanceof Error ? err.message : 'Yönetici hesabı oluşturulamadı.');
    } finally {
      setAdminSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#08090D] py-14 px-4">
      <div className="max-w-md mx-auto space-y-6">
        <div className="rounded-xl bg-[#101218] border border-white/[0.08] p-7 sm:p-8">
          <div className="mb-6">
            <h1 className="font-display text-2xl font-bold text-[#F5F2EB]">Hesaba Giriş Yap</h1>
            <p className="mt-1.5 text-sm text-[#9A958C]">
              Sunucu başvurularınızı ve reklam kampanyalarınızı yönetin.
            </p>
          </div>

          {error && (
            <div className="mb-5 rounded-lg border border-rose-500/30 bg-rose-950/30 px-4 py-3 text-xs text-rose-300">
              {error}
            </div>
          )}

          <form onSubmit={handleLogin} className="space-y-4">
            <div>
              <label className="block text-xs font-medium text-[#D1CCC2] mb-1.5">
                E-posta Adresi
              </label>
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="ornek@alanadi.com"
                className="w-full rounded-lg bg-[#08090D] border border-white/[0.1] px-3.5 py-2.5 text-sm text-[#F5F2EB] placeholder-[#6B665E] focus:outline-none focus:border-[#D4AF37]"
              />
            </div>

            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label className="block text-xs font-medium text-[#D1CCC2]">Şifre</label>
                <button
                  type="button"
                  onClick={() => navigate('/sifre-sifirla')}
                  className="text-xs text-[#E8C966] hover:underline cursor-pointer"
                >
                  Şifremi Unuttum
                </button>
              </div>
              <input
                type="password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••"
                className="w-full rounded-lg bg-[#08090D] border border-white/[0.1] px-3.5 py-2.5 text-sm text-[#F5F2EB] placeholder-[#6B665E] focus:outline-none focus:border-[#D4AF37]"
              />
            </div>

            <button
              type="submit"
              disabled={submitting}
              className="w-full py-2.5 rounded-lg bg-[#D4AF37] text-[#08090D] text-sm font-semibold hover:bg-[#E8C966] transition-colors cursor-pointer disabled:opacity-50"
            >
              {submitting ? 'Giriş Yapılıyor...' : 'Giriş Yap'}
            </button>
          </form>

          <div className="mt-6 pt-5 border-t border-white/[0.06] flex items-center justify-between text-xs text-[#9A958C]">
            <span>Henüz hesabınız yok mu?</span>
            <button
              type="button"
              onClick={() =>
                navigate(
                  redirectTarget
                    ? `/kayit?redirect=${encodeURIComponent(redirectTarget)}`
                    : '/kayit'
                )
              }
              className="font-semibold text-[#E8C966] hover:underline cursor-pointer"
            >
              Kayıt Ol
            </button>
          </div>
        </div>

        {/* First-Run Admin Claim Box (Only visible when no admin exists and no env passcode set) */}
        {!authLoading && bootstrapStatus.needsAdminSetup && !bootstrapStatus.hasAdmin && (
          <div className="rounded-xl bg-[#11141F] border border-[#D4AF37]/40 p-6">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-start gap-2.5">
                <ShieldCheck className="w-5 h-5 text-[#E8C966] shrink-0 mt-0.5" />
                <div>
                  <h2 className="font-display text-sm font-bold text-[#F5F2EB]">
                    İlk Yönetici Kurulumu
                  </h2>
                  <p className="text-xs text-[#A8A298] mt-1">
                    Sistemde henüz yönetici hesabı tanımlanmadı. Tek seferlik ilk yönetici hesabını
                    şimdi oluşturabilirsiniz.{' '}
                    {!bootstrapStatus.supabaseConfigured && (
                      <span className="text-[#9A958C]">
                        (Varsayılan yerel SQLite geliştirme modu etkin.)
                      </span>
                    )}
                  </p>
                </div>
              </div>
              {!showAdminSetup && (
                <button
                  type="button"
                  onClick={() => setShowAdminSetup(true)}
                  className="px-3 py-1.5 rounded-lg bg-[#D4AF37] text-[#08090D] text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer"
                >
                  Kurulumu Başlat
                </button>
              )}
            </div>

            {showAdminSetup && (
              <form onSubmit={handleBootstrapAdmin} className="mt-5 pt-4 border-t border-white/[0.08] space-y-3">
                {adminError && (
                  <div className="rounded-lg border border-rose-500/30 bg-rose-950/30 px-3 py-2 text-xs text-rose-300">
                    {adminError}
                  </div>
                )}
                <input
                  type="text"
                  required
                  value={adminFullName}
                  onChange={(e) => setAdminFullName(e.target.value)}
                  placeholder="Yönetici Ad Soyad"
                  className="w-full rounded-lg bg-[#08090D] border border-white/[0.1] px-3 py-2 text-xs text-[#F5F2EB] focus:outline-none focus:border-[#D4AF37]"
                />
                <input
                  type="text"
                  required
                  value={adminUsername}
                  onChange={(e) => setAdminUsername(e.target.value)}
                  placeholder="Kullanıcı Adı (örn: yonetici)"
                  className="w-full rounded-lg bg-[#08090D] border border-white/[0.1] px-3 py-2 text-xs text-[#F5F2EB] focus:outline-none focus:border-[#D4AF37]"
                />
                <input
                  type="email"
                  required
                  value={adminEmail}
                  onChange={(e) => setAdminEmail(e.target.value)}
                  placeholder="Yönetici E-posta"
                  className="w-full rounded-lg bg-[#08090D] border border-white/[0.1] px-3 py-2 text-xs text-[#F5F2EB] focus:outline-none focus:border-[#D4AF37]"
                />
                <input
                  type="password"
                  required
                  minLength={8}
                  value={adminPassword}
                  onChange={(e) => setAdminPassword(e.target.value)}
                  placeholder="Güçlü Yönetici Şifresi (en az 8 karakter)"
                  className="w-full rounded-lg bg-[#08090D] border border-white/[0.1] px-3 py-2 text-xs text-[#F5F2EB] focus:outline-none focus:border-[#D4AF37]"
                />
                <button
                  type="submit"
                  disabled={adminSubmitting}
                  className="w-full py-2.5 rounded-lg bg-[#D4AF37] text-[#08090D] text-xs font-semibold hover:bg-[#E8C966] transition-colors cursor-pointer"
                >
                  {adminSubmitting ? 'Oluşturuluyor...' : 'İlk Yönetici Hesabını Oluştur'}
                </button>
              </form>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

export function RegisterPage() {
  const { register } = useAuth();
  const { navigate, search, setSeoMeta } = useRouter();
  const redirectTarget = getSafeRedirectPath(search);

  const [fullName, setFullName] = useState('');
  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');
  const [discordTag, setDiscordTag] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    setSeoMeta('Kayıt Ol – Server Bul', 'Server Bul üzerinde ücretsiz hesap oluşturun.', {
      canonicalUrl: null,
      robots: 'noindex, nofollow',
      jsonLd: null,
    });
  }, [setSeoMeta]);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (password !== confirmPassword) {
      setError('Şifreler birbiriyle eşleşmiyor.');
      return;
    }
    setSubmitting(true);
    try {
      await register({
        full_name: fullName,
        username,
        email,
        discord_tag: discordTag || undefined,
        password,
      });
      navigate(redirectTarget || '/panel');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Kayıt tamamlanamadı.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#08090D] py-14 px-4">
      <div className="max-w-md mx-auto rounded-xl bg-[#101218] border border-white/[0.08] p-7 sm:p-8">
        <div className="mb-6">
          <h1 className="font-display text-2xl font-bold text-[#F5F2EB]">Yeni Hesap Oluştur</h1>
          <p className="mt-1.5 text-sm text-[#9A958C]">
            Sunucunuzu listeleyin, reklam talepleri oluşturun ve başvurularınızı takip edin.
          </p>
        </div>

        {error && (
          <div className="mb-5 rounded-lg border border-rose-500/30 bg-rose-950/30 px-4 py-3 text-xs text-rose-300">
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label className="block text-xs font-medium text-[#D1CCC2] mb-1.5">Ad Soyad *</label>
            <input
              type="text"
              required
              minLength={2}
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              placeholder="Adınız Soyadınız"
              className="w-full rounded-lg bg-[#08090D] border border-white/[0.1] px-3.5 py-2.5 text-sm text-[#F5F2EB] focus:outline-none focus:border-[#D4AF37]"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-[#D1CCC2] mb-1.5">
              Kullanıcı Adı *
            </label>
            <input
              type="text"
              required
              minLength={3}
              maxLength={24}
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder="kullanici_adi"
              className="w-full rounded-lg bg-[#08090D] border border-white/[0.1] px-3.5 py-2.5 text-sm text-[#F5F2EB] focus:outline-none focus:border-[#D4AF37]"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-[#D1CCC2] mb-1.5">
              E-posta Adresi *
            </label>
            <input
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="ornek@alanadi.com"
              className="w-full rounded-lg bg-[#08090D] border border-white/[0.1] px-3.5 py-2.5 text-sm text-[#F5F2EB] focus:outline-none focus:border-[#D4AF37]"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-[#D1CCC2] mb-1.5">
              Discord Kullanıcı Adı (Opsiyonel)
            </label>
            <input
              type="text"
              value={discordTag}
              onChange={(e) => setDiscordTag(e.target.value)}
              placeholder="kullanici#0000"
              className="w-full rounded-lg bg-[#08090D] border border-white/[0.1] px-3.5 py-2.5 text-sm text-[#F5F2EB] focus:outline-none focus:border-[#D4AF37]"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-[#D1CCC2] mb-1.5">Şifre *</label>
              <input
                type="password"
                required
                minLength={8}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="En az 8 karakter"
                className="w-full rounded-lg bg-[#08090D] border border-white/[0.1] px-3.5 py-2.5 text-sm text-[#F5F2EB] focus:outline-none focus:border-[#D4AF37]"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#D1CCC2] mb-1.5">
                Şifre Tekrar *
              </label>
              <input
                type="password"
                required
                minLength={8}
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                placeholder="Tekrar giriniz"
                className="w-full rounded-lg bg-[#08090D] border border-white/[0.1] px-3.5 py-2.5 text-sm text-[#F5F2EB] focus:outline-none focus:border-[#D4AF37]"
              />
            </div>
          </div>

          <button
            type="submit"
            disabled={submitting}
            className="w-full py-2.5 rounded-lg bg-[#D4AF37] text-[#08090D] text-sm font-semibold hover:bg-[#E8C966] transition-colors cursor-pointer disabled:opacity-50"
          >
            {submitting ? 'Hesap Oluşturuluyor...' : 'Kayıt Ol'}
          </button>
        </form>

        <div className="mt-6 pt-5 border-t border-white/[0.06] flex items-center justify-between text-xs text-[#9A958C]">
          <span>Zaten üye misiniz?</span>
          <button
            type="button"
            onClick={() =>
              navigate(
                redirectTarget ? `/giris?redirect=${encodeURIComponent(redirectTarget)}` : '/giris'
              )
            }
            className="font-semibold text-[#E8C966] hover:underline cursor-pointer"
          >
            Giriş Yap
          </button>
        </div>
      </div>
    </div>
  );
}

export function PasswordResetPage() {
  const { navigate, setSeoMeta } = useRouter();
  const [step, setStep] = useState<'request' | 'confirm'>('request');
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [previewCode, setPreviewCode] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    setSeoMeta('Şifre Sıfırlama – Server Bul', 'Server Bul hesap şifrenizi yenileyin.', {
      canonicalUrl: null,
      robots: 'noindex, nofollow',
      jsonLd: null,
    });
  }, [setSeoMeta]);

  const handleRequest = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setMessage(null);
    setLoading(true);
    try {
      const res = await apiRequest<{ message: string; localPreviewCode?: string }>(
        '/api/auth/password-reset-request',
        {
          method: 'POST',
          body: JSON.stringify({ email }),
        }
      );
      setMessage(res.message);
      if (res.localPreviewCode) {
        setPreviewCode(res.localPreviewCode);
        setCode(res.localPreviewCode);
      }
      setStep('confirm');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sıfırlama kodu oluşturulamadı.');
    } finally {
      setLoading(false);
    }
  };

  const handleConfirm = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setMessage(null);
    setLoading(true);
    try {
      const res = await apiRequest<{ message: string }>('/api/auth/password-reset-confirm', {
        method: 'POST',
        body: JSON.stringify({ email, code, new_password: newPassword }),
      });
      setMessage(res.message);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Şifre güncellenemedi.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#08090D] py-14 px-4">
      <div className="max-w-md mx-auto rounded-xl bg-[#101218] border border-white/[0.08] p-7 sm:p-8">
        <div className="flex items-center gap-2 text-[#E8C966] mb-2">
          <KeyRound className="w-5 h-5" />
          <span className="text-xs font-semibold uppercase tracking-wider">Hesap Kurtarma</span>
        </div>
        <h1 className="font-display text-2xl font-bold text-[#F5F2EB] mb-2">Şifre Sıfırlama</h1>
        <p className="text-sm text-[#9A958C] mb-6">
          Kayıtlı e-posta adresinize tek kullanımlık sıfırlama kodu oluşturun.
        </p>

        {error && (
          <div className="mb-4 rounded-lg border border-rose-500/30 bg-rose-950/30 px-4 py-3 text-xs text-rose-300">
            {error}
          </div>
        )}
        {message && (
          <div className="mb-4 rounded-lg border border-emerald-500/30 bg-emerald-950/30 px-4 py-3 text-xs text-emerald-300">
            {message}
          </div>
        )}
        {previewCode && (
          <div className="mb-4 rounded-lg border border-[#D4AF37]/40 bg-[#141824] px-4 py-3 text-xs text-[#E8C966]">
            Yerel Geliştirme Önizleme Kodu: <strong className="font-mono-tabular">{previewCode}</strong>
          </div>
        )}

        {step === 'request' ? (
          <form onSubmit={handleRequest} className="space-y-4">
            <div>
              <label className="block text-xs font-medium text-[#D1CCC2] mb-1.5">
                E-posta Adresi
              </label>
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="ornek@alanadi.com"
                className="w-full rounded-lg bg-[#08090D] border border-white/[0.1] px-3.5 py-2.5 text-sm text-[#F5F2EB] focus:outline-none focus:border-[#D4AF37]"
              />
            </div>
            <button
              type="submit"
              disabled={loading}
              className="w-full py-2.5 rounded-lg bg-[#D4AF37] text-[#08090D] text-sm font-semibold hover:bg-[#E8C966] transition-colors cursor-pointer"
            >
              {loading ? 'Gönderiliyor...' : 'Sıfırlama Kodu Oluştur'}
            </button>
          </form>
        ) : (
          <form onSubmit={handleConfirm} className="space-y-4">
            <div>
              <label className="block text-xs font-medium text-[#D1CCC2] mb-1.5">
                Doğrulama Kodu
              </label>
              <input
                type="text"
                required
                value={code}
                onChange={(e) => setCode(e.target.value)}
                className="w-full rounded-lg bg-[#08090D] border border-white/[0.1] px-3.5 py-2.5 text-sm font-mono-tabular text-[#F5F2EB] focus:outline-none focus:border-[#D4AF37]"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#D1CCC2] mb-1.5">
                Yeni Şifre (en az 8 karakter)
              </label>
              <input
                type="password"
                required
                minLength={8}
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                className="w-full rounded-lg bg-[#08090D] border border-white/[0.1] px-3.5 py-2.5 text-sm text-[#F5F2EB] focus:outline-none focus:border-[#D4AF37]"
              />
            </div>
            <button
              type="submit"
              disabled={loading}
              className="w-full py-2.5 rounded-lg bg-[#D4AF37] text-[#08090D] text-sm font-semibold hover:bg-[#E8C966] transition-colors cursor-pointer"
            >
              {loading ? 'Güncelleniyor...' : 'Şifreyi Güncelle'}
            </button>
          </form>
        )}

        <div className="mt-6 pt-5 border-t border-white/[0.06] text-center">
          <button
            type="button"
            onClick={() => navigate('/giris')}
            className="text-xs text-[#E8C966] hover:underline cursor-pointer"
          >
            Giriş Sayfasına Dön
          </button>
        </div>
      </div>
    </div>
  );
}
