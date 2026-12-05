import {
  Ban,
  Check,
  Clock,
  Copy,
  Crown,
  Edit3,
  ExternalLink,
  LogOut,
  Megaphone,
  Monitor,
  PlusCircle,
  Server,
  Shield,
  ShoppingBag,
  Smartphone,
  Sparkles,
  User,
} from 'lucide-react';
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { ResilientImage } from '../components/ResilientImage.tsx';
import { useAuth } from '../context/AuthContext.tsx';
import { useRouter } from '../context/RouterContext.tsx';
import {
  apiRequest,
  ARTWORK_PRESETS,
  formatDateTimeTr,
  formatDateTr,
  formatTL,
  fromIstanbulDateTimeLocal,
  getStatusLabel,
  parseTimestampUtcMs,
  toIstanbulDateTimeLocal,
} from '../lib/api.ts';
import type {
  AdvertisingCampaign,
  AdvertisingPackage,
  BankSettings,
  Category,
  EntityId,
  PaymentRecord,
  ServerSubmission,
  UserAdOrder,
  UserProfile,
} from '../types/index.ts';

type UserTab = 'submissions' | 'submit' | 'packages' | 'campaigns' | 'profile';

export function UserDashboardPage() {
  const { user, loading: authLoading, logout, updateLocalUser } = useAuth();
  const { search, navigate, setSeoMeta } = useRouter();
  const initialParams = new URLSearchParams(search);
  const initialTabParam = initialParams.get('tab') as UserTab | null;
  const initialTab: UserTab =
    initialTabParam === 'submissions' ||
    initialTabParam === 'submit' ||
    initialTabParam === 'packages' ||
    initialTabParam === 'campaigns' ||
    initialTabParam === 'profile'
      ? initialTabParam
      : 'submissions';

  const [tab, setTab] = useState<UserTab>(initialTab);
  const pkgCheckoutRef = useRef<HTMLFormElement | null>(null);

  useEffect(() => {
    const p = new URLSearchParams(search);
    const nextTab = p.get('tab');
    if (
      nextTab === 'submissions' ||
      nextTab === 'submit' ||
      nextTab === 'packages' ||
      nextTab === 'campaigns' ||
      nextTab === 'profile'
    ) {
      setTab(nextTab);
    }
    const pkgParam = p.get('package');
    if (pkgParam) {
      setSelectedPkgId(pkgParam);
    }
    const srvParam = p.get('server');
    if (srvParam) {
      setSelectedServerId(srvParam);
    }
  }, [search]);
  const [submissions, setSubmissions] = useState<ServerSubmission[]>([]);
  const [serverPackages, setServerPackages] = useState<AdvertisingPackage[]>([]);
  const [bankSettings, setBankSettings] = useState<BankSettings | null>(null);
  const [adOrders, setAdOrders] = useState<UserAdOrder[]>([]);
  const [campaigns, setCampaigns] = useState<AdvertisingCampaign[]>([]);
  const [payments, setPayments] = useState<PaymentRecord[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [loading, setLoading] = useState(true);

  // Server package purchase state
  const [selectedPkgId, setSelectedPkgId] = useState<EntityId | null>(() => initialParams.get('package'));
  const [selectedServerId, setSelectedServerId] = useState<EntityId | null>(() => initialParams.get('server'));
  const [pkgPaymentMethod, setPkgPaymentMethod] = useState<'bank_transfer' | 'eft'>('bank_transfer');
  const [pkgSenderName, setPkgSenderName] = useState(user?.full_name || '');
  const [pkgRefCode, setPkgRefCode] = useState('');
  const [pkgNote, setPkgNote] = useState('');
  const [pkgSubmitting, setPkgSubmitting] = useState(false);
  const [pkgMsg, setPkgMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [copiedIban, setCopiedIban] = useState(false);

  // Submit / Edit server form state
  const [editingId, setEditingId] = useState<EntityId | null>(null);
  const [srvName, setSrvName] = useState('');
  const [srvType, setSrvType] = useState('Orta Emek');
  const [srvLevel, setSrvLevel] = useState('1-105');
  const [srvOpening, setSrvOpening] = useState(() =>
    toIstanbulDateTimeLocal(Date.now() + 7 * 86400000)
  );
  const [srvStatus, setSrvStatus] = useState<'upcoming' | 'online' | 'closed'>('upcoming');
  const [srvExp, setSrvExp] = useState('%200');
  const [srvDrop, setSrvDrop] = useState('%150');
  const [srvYang, setSrvYang] = useState('%200');
  const [srvShort, setSrvShort] = useState('');
  const [srvDesc, setSrvDesc] = useState('');
  const [srvCover, setSrvCover] = useState(ARTWORK_PRESETS[0].url);
  const [srvLogoVariant, setSrvLogoVariant] = useState('dragon');
  const [srvWeb, setSrvWeb] = useState('');
  const [srvDiscord, setSrvDiscord] = useState('');
  const [srvMsg, setSrvMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [savingSrv, setSavingSrv] = useState(false);

  // Profile form state
  const [profName, setProfName] = useState(user?.full_name || '');
  const [profDiscord, setProfDiscord] = useState(user?.discord_tag || '');
  const [curPass, setCurPass] = useState('');
  const [newPass, setNewPass] = useState('');
  const [profMsg, setProfMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Campaign analytics & action state
  const [campMsg, setCampMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [seriesPeriod, setSeriesPeriod] = useState<'daily' | 'weekly'>('daily');

  useEffect(() => {
    setSeoMeta('Kullanıcı Paneli – Server Bul', 'Sunucu başvurularınızı ve profilinizi yönetin.', {
      canonicalUrl: null,
      robots: 'noindex, nofollow',
      jsonLd: null,
    });
  }, [setSeoMeta]);

  useEffect(() => {
    if (!authLoading && !user) {
      navigate('/giris');
    } else if (user) {
      setProfName(user.full_name);
      setProfDiscord(user.discord_tag || '');
      setPkgSenderName((prev) => prev || user.full_name);
    }
  }, [authLoading, user, navigate]);

  const loadDashboardData = useCallback(async () => {
    if (!user) return;
    setLoading(true);
    try {
      const [subRes, orderRes, campRes, catRes, pkgRes, bankRes] = await Promise.all([
        apiRequest<{ submissions: ServerSubmission[] }>('/api/user/submissions', { cache: 'no-store' }),
        apiRequest<{ orders: UserAdOrder[] }>('/api/user/ad-orders', { cache: 'no-store' }),
        apiRequest<{ campaigns: AdvertisingCampaign[]; payments: PaymentRecord[] }>(
          '/api/user/campaigns',
          { cache: 'no-store' }
        ),
        apiRequest<{ categories: Category[] }>('/api/categories'),
        apiRequest<{ packages: AdvertisingPackage[] }>('/api/packages', { cache: 'no-store' }),
        apiRequest<{ settings: BankSettings | null }>('/api/bank-settings').catch(() => ({
          settings: null,
        })),
      ]);
      setSubmissions(subRes.submissions);
      setAdOrders(orderRes.orders || []);
      setCampaigns(campRes.campaigns);
      setPayments(campRes.payments);
      setCategories(catRes.categories);
      setServerPackages(pkgRes.packages || []);
      setBankSettings(bankRes.settings);

      if (catRes.categories.length > 0) {
        setSrvType((prev) => prev || catRes.categories[0].name);
      }
      const firstApproved = (subRes.submissions || []).find(
        (s) => s.approval_status === 'approved' && s.approved_server_id
      );
      if (firstApproved?.approved_server_id) {
        setSelectedServerId((prev) => prev ?? firstApproved.approved_server_id ?? null);
      }
      if ((pkgRes.packages || []).length > 0) {
        setSelectedPkgId((prev) => {
          if (prev && pkgRes.packages.some((p) => String(p.id) === String(prev))) {
            return prev;
          }
          const premiumPkg = pkgRes.packages.find((p) => p.slug === 'premium');
          return (premiumPkg ?? pkgRes.packages[0]).id;
        });
      }
    } catch (err) {
      setSrvMsg({
        type: 'err',
        text: err instanceof Error ? err.message : 'Panel verileri yüklenemedi.',
      });
    } finally {
      setLoading(false);
    }
  }, [user]);

  useEffect(() => {
    loadDashboardData();
  }, [loadDashboardData]);

  if (authLoading) {
    return (
      <div className="min-h-screen bg-[#08090D] py-20 px-4">
        <div className="max-w-4xl mx-auto rounded-xl bg-[#101218] border border-white/[0.08] p-10 text-center text-sm text-[#9A958C]">
          Oturum doğrulanıyor...
        </div>
      </div>
    );
  }

  if (!user) return null;

  const resetServerForm = () => {
    setEditingId(null);
    setSrvName('');
    setSrvType(categories[0]?.name || 'Orta Emek');
    setSrvLevel('1-105');
    setSrvOpening(toIstanbulDateTimeLocal(Date.now() + 7 * 86400000));
    setSrvStatus('upcoming');
    setSrvExp('%200');
    setSrvDrop('%150');
    setSrvYang('%200');
    setSrvShort('');
    setSrvDesc('');
    setSrvCover(ARTWORK_PRESETS[0].url);
    setSrvLogoVariant('dragon');
    setSrvWeb('');
    setSrvDiscord('');
  };

  const startEditSubmission = (sub: ServerSubmission) => {
    setEditingId(sub.id);
    setSrvName(sub.name);
    setSrvType(sub.server_type);
    setSrvLevel(sub.level_range);
    setSrvOpening(toIstanbulDateTimeLocal(sub.opening_date));
    setSrvStatus(sub.status);
    setSrvExp(sub.rates?.exp || '%100');
    setSrvDrop(sub.rates?.drop || '%100');
    setSrvYang(sub.rates?.yang || '%100');
    setSrvShort(sub.short_description);
    setSrvDesc(sub.description);
    setSrvCover(sub.cover_image);
    setSrvLogoVariant(sub.logo_variant || 'dragon');
    setSrvWeb(sub.website_url);
    setSrvDiscord(sub.discord_url);
    setSrvMsg(null);
    setTab('submit');
  };

  const handleServerSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setSrvMsg(null);
    setSavingSrv(true);
    try {
      const payload = {
        name: srvName,
        server_type: srvType,
        level_range: srvLevel,
        opening_date: fromIstanbulDateTimeLocal(srvOpening) || srvOpening,
        status: srvStatus,
        rates: { exp: srvExp, drop: srvDrop, yang: srvYang },
        short_description: srvShort,
        description: srvDesc,
        cover_image: srvCover,
        logo_variant: srvLogoVariant,
        website_url: srvWeb,
        discord_url: srvDiscord,
      };

      if (editingId) {
        await apiRequest(`/api/user/submissions/${editingId}`, {
          method: 'PUT',
          body: JSON.stringify(payload),
        });
        setSrvMsg({ type: 'ok', text: 'Sunucu başvurunuz güncellendi.' });
      } else {
        await apiRequest('/api/user/submissions', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        setSrvMsg({
          type: 'ok',
          text: 'Sunucu başvurunuz alındı! Yönetici onayının ardından herkese açık listede yayınlanacaktır.',
        });
      }
      resetServerForm();
      await loadDashboardData();
      setTab('submissions');
    } catch (err) {
      setSrvMsg({
        type: 'err',
        text: err instanceof Error ? err.message : 'Sunucu kaydedilemedi.',
      });
    } finally {
      setSavingSrv(false);
    }
  };

  const handleProfileSave = async (e: FormEvent) => {
    e.preventDefault();
    setProfMsg(null);
    try {
      const res = await apiRequest<{ user: UserProfile }>('/api/auth/profile', {
        method: 'PATCH',
        body: JSON.stringify({
          full_name: profName,
          discord_tag: profDiscord,
          current_password: curPass || undefined,
          new_password: newPass || undefined,
        }),
      });
      updateLocalUser(res.user);
      setCurPass('');
      setNewPass('');
      setProfMsg({ type: 'ok', text: 'Profil bilgileriniz güncellendi.' });
    } catch (err) {
      setProfMsg({
        type: 'err',
        text: err instanceof Error ? err.message : 'Profil güncellenemedi.',
      });
    }
  };

  const handleCancelCampaign = async (campaignId: EntityId) => {
    setCampMsg(null);
    try {
      const res = await apiRequest<{ message: string }>(`/api/user/campaigns/${campaignId}/cancel`, {
        method: 'PATCH',
      });
      setCampMsg({ type: 'ok', text: res.message });
      await loadDashboardData();
    } catch (err) {
      setCampMsg({
        type: 'err',
        text: err instanceof Error ? err.message : 'Kampanya iptal edilemedi.',
      });
    }
  };

  const handleCancelAdOrder = async (orderId: number) => {
    setCampMsg(null);
    try {
      const res = await apiRequest<{ message: string }>(`/api/user/ad-orders/${orderId}/cancel`, {
        method: 'PATCH',
      });
      setCampMsg({ type: 'ok', text: res.message });
      await loadDashboardData();
    } catch (err) {
      setCampMsg({
        type: 'err',
        text: err instanceof Error ? err.message : 'Reklam siparişi iptal edilemedi.',
      });
    }
  };

  const handlePurchasePackage = async (e: FormEvent) => {
    e.preventDefault();
    if (!selectedPkg) {
      setPkgMsg({ type: 'err', text: 'Lütfen satın almak istediğiniz paketi seçin.' });
      return;
    }
    if (!selectedServerId) {
      setPkgMsg({ type: 'err', text: 'Lütfen paket uygulanacak onaylı sunucunuzu seçin.' });
      return;
    }
    setPkgSubmitting(true);
    setPkgMsg(null);
    try {
      const res = await apiRequest<{ message: string }>('/api/user/campaigns', {
        method: 'POST',
        body: JSON.stringify({
          package_id: selectedPkg.id,
          server_id: Number(selectedServerId),
          payment_method: pkgPaymentMethod,
          sender_name: pkgSenderName.trim(),
          reference_code: pkgRefCode.trim(),
          banner_title: pkgNote.trim() || undefined,
        }),
      });
      setPkgRefCode('');
      setPkgNote('');
      setCampMsg({ type: 'ok', text: res.message });
      await loadDashboardData();
      setTab('campaigns');
    } catch (err) {
      setPkgMsg({
        type: 'err',
        text: err instanceof Error ? err.message : 'Paket siparişi oluşturulamadı.',
      });
    } finally {
      setPkgSubmitting(false);
    }
  };

  const approvedSubmissions = submissions.filter(
    (s) => s.approval_status === 'approved' && s.approved_server_id != null
  );
  const visiblePackages = serverPackages.filter(
    (p) => p.slug === 'one-cikan' || p.slug === 'premium'
  );
  const selectedPkg =
    visiblePackages.find((p) => String(p.id) === String(selectedPkgId)) ||
    visiblePackages[0] ||
    null;

  const approvalBadge = (status: string) => {
    if (status === 'approved') return <span className="text-emerald-400 font-medium">Onaylandı</span>;
    if (status === 'rejected') return <span className="text-rose-400 font-medium">Reddedildi</span>;
    return <span className="text-[#E8C966] font-medium">Yönetici Onayı Bekliyor</span>;
  };

  return (
    <div className="min-h-screen bg-[#08090D] py-10 sm:py-14">
      <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 space-y-8">
        {/* Header */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-6 border-b border-white/[0.08]">
          <div>
            <h1 className="font-display text-2xl sm:text-3xl font-bold text-[#F5F2EB]">
              Hoş Geldiniz, {user.full_name}
            </h1>
            <p className="mt-1 text-sm text-[#9A958C]">
              @{user.username} · {user.email}
            </p>
          </div>
          <div className="flex items-center gap-3">
            {user.role === 'admin' && (
              <button
                type="button"
                onClick={() => navigate('/admin')}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#D4AF37] text-[#08090D] text-xs font-semibold cursor-pointer"
              >
                <Shield className="w-4 h-4" />
                <span>Yönetim Paneli</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                logout();
                navigate('/');
              }}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#12151F] border border-white/[0.1] text-xs font-medium text-[#D1CCC2] hover:text-rose-400 cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>Çıkış Yap</span>
            </button>
          </div>
        </div>

        {/* Navigation Tabs */}
        <div className="flex flex-wrap gap-2">
          {[
            { id: 'submissions', label: 'Sunucularım & Başvurular', icon: Server },
            {
              id: 'submit',
              label: editingId ? 'Sunucuyu Düzenle' : 'Yeni Sunucu Ekle',
              icon: PlusCircle,
            },
            { id: 'packages', label: 'Sunucu Paketleri', icon: Crown },
            { id: 'campaigns', label: 'Paket & Reklam Siparişlerim', icon: Megaphone },
            { id: 'profile', label: 'Profil Ayarları', icon: User },
          ].map((item) => {
            const Icon = item.icon;
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  if (item.id === 'submit' && tab !== 'submit') {
                    resetServerForm();
                  }
                  setTab(item.id as UserTab);
                }}
                className={`inline-flex items-center gap-2 px-4 py-2.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                  active
                    ? 'bg-[#D4AF37] text-[#08090D]'
                    : 'bg-[#101218] border border-white/[0.08] text-[#D1CCC2] hover:border-white/20'
                }`}
              >
                <Icon className="w-4 h-4" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </div>

        {/* Tab 1: My Submissions */}
        {tab === 'submissions' && (
          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="font-display text-xl font-bold text-[#F5F2EB]">
                Sunucu Başvurularınız ({submissions.length})
              </h2>
              <button
                type="button"
                onClick={() => {
                  resetServerForm();
                  setTab('submit');
                }}
                className="px-4 py-2 rounded-lg bg-[#D4AF37] text-[#08090D] text-xs font-semibold cursor-pointer"
              >
                Yeni Sunucu Ekle
              </button>
            </div>

            {srvMsg && (
              <div className="rounded-lg border border-emerald-500/30 bg-emerald-950/30 px-4 py-3 text-sm text-emerald-300">
                {srvMsg.text}
              </div>
            )}

            {loading ? (
              <div className="h-40 rounded-xl bg-[#101218] animate-pulse" />
            ) : submissions.length === 0 ? (
              <div className="rounded-xl bg-[#101218] border border-white/[0.08] p-10 text-center space-y-3">
                <p className="text-sm text-[#9A958C]">
                  Henüz bir sunucu başvurusu oluşturmadınız.
                </p>
                <button
                  type="button"
                  onClick={() => setTab('submit')}
                  className="px-5 py-2.5 rounded-lg bg-[#D4AF37] text-[#08090D] text-xs font-semibold cursor-pointer"
                >
                  İlk Sunucunuzu Ekleyin
                </button>
              </div>
            ) : (
              <div className="space-y-3">
                {submissions.map((sub) => (
                  <div
                    key={sub.id}
                    className="rounded-xl bg-[#101218] border border-white/[0.08] p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
                  >
                    <div className="space-y-1.5">
                      <div className="flex flex-wrap items-center gap-2 text-xs">
                        <span className="font-display text-base font-bold text-[#F5F2EB]">
                          {sub.name}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className="text-[#9A958C]">{sub.server_type}</span>
                        <span aria-hidden="true">·</span>
                        <span className="text-[#9A958C]">{getStatusLabel(sub.status)}</span>
                        {sub.approval_status === 'approved' && sub.approved_server_id && (
                          sub.server_package_tier === 'premium' ? (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#D4AF37] text-[#08090D] font-bold text-[11px]">
                              <Crown className="w-3 h-3" />
                              <span>Premium Paket</span>
                            </span>
                          ) : sub.server_package_tier === 'featured' ? (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-amber-500/20 border border-amber-400/40 text-amber-300 font-semibold text-[11px]">
                              <Sparkles className="w-3 h-3" />
                              <span>Öne Çıkan Paket</span>
                            </span>
                          ) : (
                            <span className="px-2 py-0.5 rounded bg-white/[0.06] text-[#9A958C] text-[11px]">
                              Normal Listeleme
                            </span>
                          )
                        )}
                      </div>
                      <p className="text-xs text-[#A8A298] line-clamp-1">{sub.short_description}</p>
                      <div className="flex flex-wrap items-center gap-3 text-xs">
                        <span>Durum: {approvalBadge(sub.approval_status)}</span>
                        <span className="text-[#7D786F] tabular-nums">
                          Açılış: {formatDateTr(sub.opening_date)}
                        </span>
                        {sub.server_package_ends_at &&
                          (sub.server_package_tier === 'premium' || sub.server_package_tier === 'featured') && (
                            <span className="text-[#E8C966] font-mono-tabular">
                              Paket Bitiş: {formatDateTimeTr(sub.server_package_ends_at)}
                            </span>
                          )}
                      </div>
                      {sub.admin_note && (
                        <p className="text-xs text-[#D1CCC2] pt-1">
                          Yönetici Notu: {sub.admin_note}
                        </p>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      {sub.approval_status === 'approved' && sub.approved_server_id && (
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedServerId(sub.approved_server_id!);
                            setPkgMsg(null);
                            setTab('packages');
                          }}
                          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#D4AF37]/15 border border-[#D4AF37]/40 text-xs font-semibold text-[#E8C966] hover:bg-[#D4AF37] hover:text-[#08090D] transition-colors cursor-pointer"
                        >
                          <Crown className="w-3.5 h-3.5" />
                          <span>
                            {sub.server_package_tier === 'premium' || sub.server_package_tier === 'featured'
                              ? 'Paketi Yükselt / Uzat'
                              : 'Paket Satın Al'}
                          </span>
                        </button>
                      )}
                      {sub.server_slug && (
                        <button
                          type="button"
                          onClick={() => navigate(`/sunucular/${sub.server_slug}`)}
                          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#161A24] border border-white/[0.1] text-xs font-medium text-[#D1CCC2] hover:border-white/30 cursor-pointer"
                        >
                          <ExternalLink className="w-3.5 h-3.5" />
                          <span>Sayfayı Gör</span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => startEditSubmission(sub)}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#161A24] border border-white/[0.1] text-xs font-medium text-[#E8E6E1] hover:border-[#D4AF37] cursor-pointer"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                        <span>Düzenle</span>
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Tab 2: Submit / Edit Server */}
        {tab === 'submit' && (
          <div className="rounded-xl bg-[#101218] border border-white/[0.08] p-6 sm:p-8">
            <h2 className="font-display text-xl font-bold text-[#F5F2EB] mb-1">
              {editingId ? 'Sunucu Başvurusunu Düzenle' : 'Yeni Sunucu Başvurusu Oluştur'}
            </h2>
            <p className="text-xs text-[#9A958C] mb-6">
              Gönderilen tüm yeni sunucular yönetici onayının ardından herkese açık rehberde
              yayınlanır.
            </p>

            {srvMsg && (
              <div
                className={`mb-5 rounded-lg px-4 py-3 text-sm border ${
                  srvMsg.type === 'ok'
                    ? 'bg-emerald-950/30 border-emerald-500/30 text-emerald-300'
                    : 'bg-rose-950/30 border-rose-500/30 text-rose-300'
                }`}
              >
                {srvMsg.text}
              </div>
            )}

            <form onSubmit={handleServerSubmit} className="space-y-5">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <label className="block text-xs font-medium text-[#D1CCC2] mb-1.5">
                    Sunucu Adı *
                  </label>
                  <input
                    type="text"
                    required
                    minLength={3}
                    value={srvName}
                    onChange={(e) => setSrvName(e.target.value)}
                    placeholder="Örn: Ateş Sancağı"
                    className="w-full rounded-lg bg-[#08090D] border border-white/[0.1] px-3.5 py-2.5 text-sm text-[#F5F2EB] focus:outline-none focus:border-[#D4AF37]"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-[#D1CCC2] mb-1.5">
                    Sunucu Türü *
                  </label>
                  <select
                    value={srvType}
                    onChange={(e) => setSrvType(e.target.value)}
                    className="w-full rounded-lg bg-[#08090D] border border-white/[0.1] px-3.5 py-2.5 text-sm text-[#F5F2EB] focus:outline-none focus:border-[#D4AF37]"
                  >
                    {categories.map((c) => (
                      <option key={c.id} value={c.name}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-[#D1CCC2] mb-1.5">
                    Seviye Aralığı *
                  </label>
                  <input
                    type="text"
                    required
                    value={srvLevel}
                    onChange={(e) => setSrvLevel(e.target.value)}
                    placeholder="1-105"
                    className="w-full rounded-lg bg-[#08090D] border border-white/[0.1] px-3.5 py-2.5 text-sm text-[#F5F2EB] focus:outline-none focus:border-[#D4AF37]"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-4 gap-4">
                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-[#D1CCC2] mb-1.5">
                    Açılış Tarihi ve Saati *
                  </label>
                  <input
                    type="datetime-local"
                    required
                    value={srvOpening}
                    onChange={(e) => setSrvOpening(e.target.value)}
                    className="w-full rounded-lg bg-[#08090D] border border-white/[0.1] px-3.5 py-2.5 text-sm text-[#F5F2EB] focus:outline-none focus:border-[#D4AF37]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#D1CCC2] mb-1.5">Durum</label>
                  <select
                    value={srvStatus}
                    onChange={(e) =>
                      setSrvStatus(e.target.value as 'upcoming' | 'online' | 'closed')
                    }
                    className="w-full rounded-lg bg-[#08090D] border border-white/[0.1] px-3.5 py-2.5 text-sm text-[#F5F2EB] focus:outline-none focus:border-[#D4AF37]"
                  >
                    <option value="upcoming">Yaklaşan Açılış</option>
                    <option value="online">Çevrimiçi</option>
                    <option value="closed">Kapalı</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#D1CCC2] mb-1.5">
                    Armanız
                  </label>
                  <select
                    value={srvLogoVariant}
                    onChange={(e) => setSrvLogoVariant(e.target.value)}
                    className="w-full rounded-lg bg-[#08090D] border border-white/[0.1] px-3.5 py-2.5 text-sm text-[#F5F2EB] focus:outline-none focus:border-[#D4AF37]"
                  >
                    <option value="dragon">Ejderha Mührü</option>
                    <option value="blade">Kılıç Arması</option>
                    <option value="citadel">Kale Burcu</option>
                    <option value="shadow">Gölge Rünü</option>
                    <option value="phoenix">Anka Kuşu</option>
                    <option value="crown">İmparatorluk Tacı</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-3 gap-4">
                <div>
                  <label className="block text-xs font-medium text-[#D1CCC2] mb-1.5">EXP Oranı</label>
                  <input
                    type="text"
                    value={srvExp}
                    onChange={(e) => setSrvExp(e.target.value)}
                    className="w-full rounded-lg bg-[#08090D] border border-white/[0.1] px-3 py-2 text-sm text-[#F5F2EB]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#D1CCC2] mb-1.5">Drop Oranı</label>
                  <input
                    type="text"
                    value={srvDrop}
                    onChange={(e) => setSrvDrop(e.target.value)}
                    className="w-full rounded-lg bg-[#08090D] border border-white/[0.1] px-3 py-2 text-sm text-[#F5F2EB]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#D1CCC2] mb-1.5">Yang Oranı</label>
                  <input
                    type="text"
                    value={srvYang}
                    onChange={(e) => setSrvYang(e.target.value)}
                    className="w-full rounded-lg bg-[#08090D] border border-white/[0.1] px-3 py-2 text-sm text-[#F5F2EB]"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-[#D1CCC2] mb-1.5">
                  Kısa Özet (En az 15 karakter) *
                </label>
                <input
                  type="text"
                  required
                  minLength={15}
                  value={srvShort}
                  onChange={(e) => setSrvShort(e.target.value)}
                  placeholder="Kart üzerinde görünecek tek cümlelik tanıtım"
                  className="w-full rounded-lg bg-[#08090D] border border-white/[0.1] px-3.5 py-2.5 text-sm text-[#F5F2EB] focus:outline-none focus:border-[#D4AF37]"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-[#D1CCC2] mb-1.5">
                  Detaylı Sunucu Tanıtımı (En az 30 karakter) *
                </label>
                <textarea
                  required
                  minLength={30}
                  rows={5}
                  value={srvDesc}
                  onChange={(e) => setSrvDesc(e.target.value)}
                  placeholder="Sunucu sistemleri, zindanlar, turnuva ödülleri ve kurallar hakkında kapsamlı bilgi..."
                  className="w-full rounded-lg bg-[#08090D] border border-white/[0.1] px-3.5 py-2.5 text-sm text-[#F5F2EB] focus:outline-none focus:border-[#D4AF37]"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-[#D1CCC2] mb-1.5">
                    Resmi Web Sitesi (https://) *
                  </label>
                  <input
                    type="url"
                    required
                    value={srvWeb}
                    onChange={(e) => setSrvWeb(e.target.value)}
                    placeholder="https://sunucunuz.com"
                    className="w-full rounded-lg bg-[#08090D] border border-white/[0.1] px-3.5 py-2.5 text-sm text-[#F5F2EB] focus:outline-none focus:border-[#D4AF37]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#D1CCC2] mb-1.5">
                    Discord Davet Bağlantısı (https://) *
                  </label>
                  <input
                    type="url"
                    required
                    value={srvDiscord}
                    onChange={(e) => setSrvDiscord(e.target.value)}
                    placeholder="https://discord.gg/davet"
                    className="w-full rounded-lg bg-[#08090D] border border-white/[0.1] px-3.5 py-2.5 text-sm text-[#F5F2EB] focus:outline-none focus:border-[#D4AF37]"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-[#D1CCC2] mb-1.5">
                  Kapak Görseli (Hazır Galeri veya https:// URL)
                </label>
                <div className="flex flex-wrap gap-2 mb-2">
                  {ARTWORK_PRESETS.map((preset) => (
                    <button
                      key={preset.url}
                      type="button"
                      onClick={() => setSrvCover(preset.url)}
                      className={`px-2.5 py-1.5 rounded text-xs border cursor-pointer ${
                        srvCover === preset.url
                          ? 'bg-[#D4AF37]/20 border-[#D4AF37] text-[#E8C966]'
                          : 'bg-[#08090D] border-white/[0.08] text-[#9A958C]'
                      }`}
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>
                <input
                  type="text"
                  value={srvCover}
                  onChange={(e) => setSrvCover(e.target.value)}
                  className="w-full rounded-lg bg-[#08090D] border border-white/[0.1] px-3.5 py-2 text-xs font-mono-tabular text-[#D1CCC2]"
                />
              </div>

              <div className="flex items-center gap-3">
                <button
                  type="submit"
                  disabled={savingSrv}
                  className="px-6 py-2.5 rounded-lg bg-[#D4AF37] text-[#08090D] text-sm font-semibold hover:bg-[#E8C966] cursor-pointer disabled:opacity-50"
                >
                  {savingSrv
                    ? 'Kaydediliyor...'
                    : editingId
                      ? 'Değişiklikleri Kaydet'
                      : 'Onaya Gönder'}
                </button>
                {editingId && (
                  <button
                    type="button"
                    onClick={() => {
                      resetServerForm();
                      setTab('submissions');
                    }}
                    className="px-4 py-2.5 rounded-lg bg-[#161A24] text-xs text-[#D1CCC2] cursor-pointer"
                  >
                    Vazgeç
                  </button>
                )}
              </div>
            </form>
          </div>
        )}

        {/* Tab: Sunucu Paketleri Satın Alma (Öne Çıkan & Premium) */}
        {tab === 'packages' && (
          <div className="space-y-8">
            <div>
              <h2 className="font-display text-2xl font-bold text-[#F5F2EB]">
                Sunucu Listeleme Paketleri
              </h2>
              <p className="text-sm text-[#9A958C] mt-1">
                Sunucunuzu ana sayfa vitrinine ve rehber sıralamasının üstüne taşımak için{' '}
                <strong className="text-[#F5F2EB]">Öne Çıkan</strong> veya{' '}
                <strong className="text-[#E8C966]">Premium</strong> paketlerinden birini seçin.
              </p>
            </div>

            {visiblePackages.length === 0 ? (
              <div className="rounded-xl bg-[#101218] border border-white/[0.08] p-10 text-center text-sm text-[#9A958C]">
                Şu anda satışa açık sunucu paketi bulunmuyor.
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-6 items-stretch">
                {visiblePackages.map((pkg) => {
                  const isPremium = pkg.slug === 'premium';
                  const isSelected = selectedPkg && String(selectedPkg.id) === String(pkg.id);
                  return (
                    <article
                      key={pkg.id}
                      className={`rounded-2xl p-6 sm:p-7 flex flex-col justify-between border transition-all ${
                        isPremium
                          ? isSelected
                            ? 'border-[#D4AF37] bg-gradient-to-b from-[#1A160D] to-[#101218] shadow-[0_12px_36px_rgba(212,175,55,0.16)]'
                            : 'border-[#D4AF37]/50 bg-gradient-to-b from-[#16130C] to-[#101218] hover:border-[#D4AF37]'
                          : isSelected
                            ? 'border-amber-400 bg-[#121621]'
                            : 'border-white/[0.1] bg-[#101218] hover:border-amber-400/50'
                      }`}
                    >
                      <div className="space-y-4">
                        <div className="flex items-center justify-between gap-2">
                          <span
                            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded text-xs font-bold ${
                              isPremium
                                ? 'bg-[#D4AF37] text-[#08090D]'
                                : 'bg-amber-500/15 border border-amber-400/40 text-amber-300'
                            }`}
                          >
                            {isPremium ? <Crown className="w-3.5 h-3.5" /> : <Sparkles className="w-3.5 h-3.5" />}
                            <span>{isPremium ? 'En Üst Seviye Paket' : 'Öncelikli Paket'}</span>
                          </span>
                          <span className="font-mono-tabular text-xs font-semibold text-[#D1CCC2]">
                            {pkg.duration_days} Gün Yayın
                          </span>
                        </div>

                        <div>
                          <h3 className="font-display text-2xl font-bold text-[#F5F2EB]">
                            {pkg.name}
                          </h3>
                          <div
                            className={`font-mono-tabular text-3xl font-bold mt-2 ${
                              isPremium ? 'text-[#F4E3A1]' : 'text-amber-300'
                            }`}
                          >
                            {formatTL(pkg.price_tl)}
                          </div>
                        </div>

                        <p className="text-xs sm:text-sm text-[#A8A298] leading-relaxed">
                          {pkg.description}
                        </p>

                        <ul className="space-y-2 pt-3 border-t border-white/[0.06] text-xs sm:text-sm text-[#D1CCC2]">
                          {(pkg.features || []).map((feat, idx) => (
                            <li key={idx} className="flex items-start gap-2">
                              <Check
                                className={`w-4 h-4 shrink-0 mt-0.5 ${
                                  isPremium ? 'text-[#D4AF37]' : 'text-amber-400'
                                }`}
                              />
                              <span>{feat}</span>
                            </li>
                          ))}
                        </ul>
                      </div>

                      <div className="pt-6 mt-6 border-t border-white/[0.06]">
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedPkgId(pkg.id);
                            setPkgMsg(null);
                            pkgCheckoutRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                          }}
                          className={`w-full py-3 px-4 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
                            isPremium
                              ? 'bg-gradient-to-r from-[#D4AF37] to-[#E8C966] text-[#08090D] hover:brightness-105'
                              : isSelected
                                ? 'bg-amber-400 text-[#08090D]'
                                : 'bg-[#161A24] border border-amber-400/50 text-amber-300 hover:bg-amber-400 hover:text-[#08090D]'
                          }`}
                        >
                          {isSelected ? `Seçili: ${pkg.name}` : 'Satın Al'}
                        </button>
                      </div>
                    </article>
                  );
                })}
              </div>
            )}

            {/* Package Checkout Panel */}
            {visiblePackages.length > 0 && (
              approvedSubmissions.length === 0 ? (
                <div className="rounded-xl bg-[#101218] border border-white/[0.08] p-6 sm:p-8 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div>
                    <h3 className="font-display text-lg font-bold text-[#F5F2EB]">
                      Önce Onaylı Bir Sunucunuz Olmalı
                    </h3>
                    <p className="text-xs sm:text-sm text-[#9A958C] mt-1">
                      Paket satın alabilmek için en az bir onaylanmış sunucu kaydınız bulunmalıdır.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      resetServerForm();
                      setTab('submit');
                    }}
                    className="px-5 py-2.5 rounded-lg bg-[#D4AF37] text-[#08090D] text-xs font-semibold whitespace-nowrap cursor-pointer"
                  >
                    Yeni Sunucu Ekle
                  </button>
                </div>
              ) : selectedPkg && (
                <form
                  ref={pkgCheckoutRef}
                  onSubmit={handlePurchasePackage}
                  className="grid grid-cols-1 lg:grid-cols-3 gap-6 items-start"
                >
                  <div className="lg:col-span-2 rounded-xl bg-[#101218] border border-white/[0.08] p-6 space-y-5">
                    <div>
                      <h3 className="font-display text-xl font-bold text-[#F5F2EB]">
                        Paket Siparişi ve Ödeme Bildirimi
                      </h3>
                      <p className="text-xs text-[#9A958C] mt-1">
                        Ödemeniz yönetici tarafından onaylandığında seçtiğiniz sunucuya{' '}
                        <strong className="text-[#F5F2EB]">{selectedPkg.name}</strong> paketi (
                        {selectedPkg.duration_days} gün) otomatik olarak tanımlanır.
                      </p>
                    </div>

                    {pkgMsg && (
                      <div
                        className={`rounded-lg px-4 py-3 text-sm border ${
                          pkgMsg.type === 'ok'
                            ? 'bg-emerald-950/30 border-emerald-500/30 text-emerald-300'
                            : 'bg-rose-950/30 border-rose-500/30 text-rose-300'
                        }`}
                      >
                        {pkgMsg.text}
                      </div>
                    )}

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <div>
                        <label className="block text-xs font-medium text-[#D1CCC2] mb-1.5">
                          Sunucu Seçin *
                        </label>
                        <select
                          value={selectedServerId ?? ''}
                          onChange={(e) => setSelectedServerId(e.target.value)}
                          required
                          className="w-full rounded-lg bg-[#08090D] border border-white/[0.1] px-3.5 py-2.5 text-sm text-[#F5F2EB] focus:outline-none focus:border-[#D4AF37]"
                        >
                          {approvedSubmissions.map((s) => (
                            <option key={s.id} value={String(s.approved_server_id)}>
                              {s.name} ({s.server_package_tier === 'premium' ? 'Premium' : s.server_package_tier === 'featured' ? 'Öne Çıkan' : 'Normal'})
                            </option>
                          ))}
                        </select>
                      </div>

                      <div>
                        <label className="block text-xs font-medium text-[#D1CCC2] mb-1.5">
                          Seçilen Paket *
                        </label>
                        <select
                          value={String(selectedPkg.id)}
                          onChange={(e) => setSelectedPkgId(e.target.value)}
                          className="w-full rounded-lg bg-[#08090D] border border-white/[0.1] px-3.5 py-2.5 text-sm text-[#F5F2EB] focus:outline-none focus:border-[#D4AF37]"
                        >
                          {visiblePackages.map((p) => (
                            <option key={p.id} value={String(p.id)}>
                              {p.name} — {formatTL(p.price_tl)} ({p.duration_days} Gün)
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <div>
                        <label className="block text-xs font-medium text-[#D1CCC2] mb-1.5">
                          Ödeme Yöntemi
                        </label>
                        <select
                          value={pkgPaymentMethod}
                          onChange={(e) =>
                            setPkgPaymentMethod(e.target.value === 'eft' ? 'eft' : 'bank_transfer')
                          }
                          className="w-full rounded-lg bg-[#08090D] border border-white/[0.1] px-3.5 py-2.5 text-sm text-[#F5F2EB]"
                        >
                          <option value="bank_transfer">Banka Havalesi</option>
                          <option value="eft">FAST / EFT</option>
                        </select>
                      </div>

                      <div>
                        <label className="block text-xs font-medium text-[#D1CCC2] mb-1.5">
                          Ödemeyi Yapan Ad Soyad *
                        </label>
                        <input
                          type="text"
                          required
                          minLength={2}
                          value={pkgSenderName}
                          onChange={(e) => setPkgSenderName(e.target.value)}
                          placeholder="Banka hesabındaki gönderici adı"
                          className="w-full rounded-lg bg-[#08090D] border border-white/[0.1] px-3.5 py-2.5 text-sm text-[#F5F2EB]"
                        />
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <div>
                        <label className="block text-xs font-medium text-[#D1CCC2] mb-1.5">
                          Dekont / Referans Kodu (Opsiyonel)
                        </label>
                        <input
                          type="text"
                          value={pkgRefCode}
                          onChange={(e) => setPkgRefCode(e.target.value)}
                          placeholder="Örn: EFT-202612"
                          className="w-full rounded-lg bg-[#08090D] border border-white/[0.1] px-3.5 py-2.5 text-sm text-[#F5F2EB]"
                        />
                      </div>

                      <div>
                        <label className="block text-xs font-medium text-[#D1CCC2] mb-1.5">
                          Sipariş Başlığı / Notu (Opsiyonel)
                        </label>
                        <input
                          type="text"
                          value={pkgNote}
                          onChange={(e) => setPkgNote(e.target.value)}
                          placeholder="Örn: Sezon Açılışı Paket Talebi"
                          className="w-full rounded-lg bg-[#08090D] border border-white/[0.1] px-3.5 py-2.5 text-sm text-[#F5F2EB]"
                        />
                      </div>
                    </div>

                    <button
                      type="submit"
                      disabled={pkgSubmitting}
                      className="px-6 py-3 rounded-lg bg-[#D4AF37] text-[#08090D] text-sm font-semibold hover:bg-[#E8C966] cursor-pointer disabled:opacity-50"
                    >
                      {pkgSubmitting
                        ? 'Sipariş Oluşturuluyor...'
                        : 'Paket Siparişini Oluştur ve Ödeme Bildirimi Gönder'}
                    </button>
                  </div>

                  <aside className="rounded-xl bg-[#101218] border border-[#D4AF37]/30 p-6 space-y-4">
                    <div className="text-sm font-semibold text-[#E8C966]">Sipariş &amp; Banka Özeti</div>
                    <div className="space-y-2 text-xs pb-3 border-b border-white/[0.06]">
                      <div className="flex justify-between">
                        <span className="text-[#9A958C]">Paket</span>
                        <span className="font-semibold text-[#F5F2EB]">{selectedPkg.name}</span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-[#9A958C]">Yayın Süresi</span>
                        <span className="font-mono-tabular text-[#F5F2EB]">
                          {selectedPkg.duration_days} Gün
                        </span>
                      </div>
                      <div className="flex justify-between items-center pt-1">
                        <span className="text-[#9A958C]">Ödenecek Tutar</span>
                        <span className="font-mono-tabular text-lg font-bold text-[#E8C966]">
                          {formatTL(selectedPkg.price_tl)}
                        </span>
                      </div>
                    </div>

                    {bankSettings?.iban ? (
                      <div className="space-y-2.5 text-xs">
                        <div>
                          <div className="text-[#9A958C]">Banka</div>
                          <div className="font-semibold text-[#F5F2EB]">{bankSettings.bank_name}</div>
                        </div>
                        <div>
                          <div className="text-[#9A958C]">Hesap Sahibi</div>
                          <div className="font-semibold text-[#F5F2EB]">
                            {bankSettings.account_holder}
                          </div>
                        </div>
                        <div className="rounded-lg bg-[#08090D] border border-white/[0.08] p-2.5">
                          <div className="flex items-center justify-between mb-1">
                            <span className="text-[#9A958C]">IBAN</span>
                            <button
                              type="button"
                              onClick={() => {
                                navigator.clipboard?.writeText(bankSettings.iban).catch(() => {});
                                setCopiedIban(true);
                                setTimeout(() => setCopiedIban(false), 2000);
                              }}
                              className="inline-flex items-center gap-1 text-[11px] text-[#E8C966] cursor-pointer"
                            >
                              <Copy className="w-3 h-3" />
                              <span>{copiedIban ? 'Kopyalandı' : 'Kopyala'}</span>
                            </button>
                          </div>
                          <div className="font-mono-tabular font-semibold text-[#F5F2EB] break-all">
                            {bankSettings.iban}
                          </div>
                        </div>
                        {bankSettings.payment_description && (
                          <div className="text-[11px] text-[#E8C966]">
                            Açıklama: {bankSettings.payment_description}
                          </div>
                        )}
                      </div>
                    ) : (
                      <div className="text-xs text-[#9A958C]">
                        Banka bilgisi için canlı destek ile iletişime geçebilirsiniz.
                      </div>
                    )}
                  </aside>
                </form>
              )
            )}
          </div>
        )}

        {/* Tab 3: My Ad Orders & Package Campaigns */}
        {tab === 'campaigns' && (
          <div className="space-y-8">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="font-display text-xl font-bold text-[#F5F2EB]">
                  Paket ve Reklam Siparişlerim
                </h2>
                <p className="text-xs text-[#9A958C] mt-0.5">
                  Satın aldığınız sunucu paketlerinin ve reklam alanlarının ödeme ve yayın durumlarını buradan takip edin.
                </p>
              </div>
              <div className="flex items-center gap-3">
                {campaigns.length > 0 && (
                  <div className="inline-flex rounded-lg bg-[#101218] border border-white/[0.08] p-1">
                    <button
                      type="button"
                      onClick={() => setSeriesPeriod('daily')}
                      className={`px-3 py-1 rounded text-xs font-medium cursor-pointer ${
                        seriesPeriod === 'daily'
                          ? 'bg-[#D4AF37] text-[#08090D]'
                          : 'text-[#9A958C] hover:text-white'
                      }`}
                    >
                      Günlük
                    </button>
                    <button
                      type="button"
                      onClick={() => setSeriesPeriod('weekly')}
                      className={`px-3 py-1 rounded text-xs font-medium cursor-pointer ${
                        seriesPeriod === 'weekly'
                          ? 'bg-[#D4AF37] text-[#08090D]'
                          : 'text-[#9A958C] hover:text-white'
                      }`}
                    >
                      Haftalık
                    </button>
                  </div>
                )}
                <button
                  type="button"
                  onClick={() => navigate('/reklam')}
                  className="px-4 py-2 rounded-lg bg-[#D4AF37] text-[#08090D] text-xs font-semibold cursor-pointer"
                >
                  Yeni Reklam Satın Al
                </button>
              </div>
            </div>

            {campMsg && (
              <div
                className={`rounded-lg px-4 py-3 text-sm border ${
                  campMsg.type === 'ok'
                    ? 'bg-emerald-950/30 border-emerald-500/30 text-emerald-300'
                    : 'bg-rose-950/30 border-rose-500/30 text-rose-300'
                }`}
              >
                {campMsg.text}
              </div>
            )}

            {/* Ad Orders (New Purchase System) */}
            {adOrders.length === 0 && campaigns.length === 0 ? (
              <div className="rounded-xl bg-[#101218] border border-white/[0.08] p-10 text-center space-y-3">
                <ShoppingBag className="w-8 h-8 text-[#D4AF37]/70 mx-auto" />
                <div className="text-sm text-[#9A958C]">
                  Henüz oluşturulmuş bir reklam siparişiniz bulunmuyor.
                </div>
                <button
                  type="button"
                  onClick={() => navigate('/reklam')}
                  className="inline-flex items-center px-4 py-2 rounded-lg bg-[#D4AF37] text-[#08090D] text-xs font-semibold cursor-pointer"
                >
                  Reklam Alanlarını İncele
                </button>
              </div>
            ) : (
              <>
                {adOrders.length > 0 && (
                  <div className="space-y-4">
                    {adOrders.map((order) => {
                      const endsMs = order.ends_at ? parseTimestampUtcMs(order.ends_at) : null;
                      const startsMs = order.starts_at ? parseTimestampUtcMs(order.starts_at) : null;
                      const isScheduledFuture =
                        order.order_status === 'active' && startsMs !== null && startsMs > Date.now();
                      const remainingMs = endsMs !== null ? endsMs - Date.now() : null;
                      const remainingLabel =
                        remainingMs !== null && remainingMs > 0
                          ? `${Math.floor(remainingMs / 86400000)} gün ${Math.floor(
                              (remainingMs % 86400000) / 3600000
                            )} saat kaldı`
                          : null;

                      const orderStatusBadge =
                        order.order_status === 'active'
                          ? {
                              text: isScheduledFuture
                                ? `Onaylandı · Planlanan Başlangıç`
                                : `Yayında (${order.duration_days} Gün)`,
                              cls: 'bg-emerald-500/15 text-emerald-300',
                            }
                          : order.order_status === 'awaiting_approval'
                            ? { text: 'Ödeme Onaylandı · Yayın Onayı Bekliyor', cls: 'bg-amber-500/15 text-amber-300' }
                            : order.order_status === 'pending_payment'
                              ? { text: 'Ödeme Bekleniyor', cls: 'bg-[#D4AF37]/15 text-[#E8C966]' }
                              : order.order_status === 'paused'
                                ? { text: 'Yayından Kaldırıldı', cls: 'bg-amber-500/15 text-amber-300' }
                                : order.order_status === 'rejected'
                                  ? { text: 'Reddedildi', cls: 'bg-rose-500/15 text-rose-300' }
                                  : order.order_status === 'cancelled'
                                    ? { text: 'İptal Edildi', cls: 'bg-zinc-500/20 text-zinc-300' }
                                    : { text: 'Süresi Doldu', cls: 'bg-white/10 text-[#9A958C]' };

                      const paymentStatusBadge =
                        order.payment_status === 'paid'
                          ? { text: 'Ödeme Onaylandı', cls: 'bg-emerald-500/10 text-emerald-300' }
                          : order.payment_status === 'failed'
                            ? { text: 'Ödeme Başarısız', cls: 'bg-rose-500/10 text-rose-300' }
                            : order.payment_status === 'rejected'
                              ? { text: 'Ödeme Reddedildi', cls: 'bg-rose-500/10 text-rose-300' }
                              : order.payment_status === 'cancelled'
                                ? { text: 'İptal Edildi', cls: 'bg-zinc-500/15 text-zinc-300' }
                                : { text: 'Ödeme Doğrulaması Bekliyor', cls: 'bg-amber-500/10 text-amber-300' };

                      const canCancelOrder =
                        order.order_status === 'pending_payment' ||
                        order.order_status === 'awaiting_approval';

                      const orderItems = order.items ?? [];

                      return (
                        <div
                          key={order.id}
                          className="rounded-xl bg-[#101218] border border-white/[0.08] p-5 sm:p-6 space-y-4"
                        >
                          <div className="flex flex-col md:flex-row gap-5">
                            <div className="w-full md:w-56 h-32 rounded-lg overflow-hidden border border-white/[0.08] bg-[#08090D] shrink-0">
                              <ResilientImage
                                src={order.image_url}
                                alt={order.ad_title || order.server_name}
                                fallbackTitle={order.server_name}
                                useBearerAuth
                                className="w-full h-full object-cover"
                              />
                            </div>

                            <div className="flex-1 min-w-0 space-y-2.5">
                              <div className="flex flex-wrap items-start justify-between gap-2">
                                <div>
                                  <div className="flex flex-wrap items-center gap-2">
                                    <span className="font-mono-tabular text-xs font-semibold text-[#E8C966]">
                                      {order.order_code}
                                    </span>
                                    <span className="text-xs text-[#7D786F]">·</span>
                                    <span className="text-xs font-medium text-[#D1CCC2]">
                                      {order.product_name_snapshot}
                                    </span>
                                  </div>
                                  <h3 className="font-display text-lg font-bold text-[#F5F2EB] mt-0.5">
                                    {order.server_name}
                                  </h3>
                                    <p className="font-mono-tabular text-xs text-[#9A958C]">
                                      Toplam: {formatTL(order.price_tl)} · Sabit Yayın Süresi: 7 Gün
                                    </p>
                                  </div>

                                  <div className="flex flex-wrap items-center gap-2 text-xs">
                                    <span className={`px-2.5 py-1 rounded font-semibold ${orderStatusBadge.cls}`}>
                                      {orderStatusBadge.text}
                                    </span>
                                    <span className={`px-2.5 py-1 rounded font-medium ${paymentStatusBadge.cls}`}>
                                      {paymentStatusBadge.text}
                                    </span>
                                  </div>
                                </div>

                                <div className="text-sm font-medium text-[#E8E6E1]">{order.ad_title}</div>
                                {order.ad_description && (
                                  <p className="text-xs text-[#9A958C]">{order.ad_description}</p>
                                )}

                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs text-[#9A958C] pt-1">
                                  <div>
                                    Hedef URL: <span className="text-[#D1CCC2] break-all">{order.target_url}</span>
                                  </div>
                                  <div>
                                    Ödeme: <span className="text-[#D1CCC2]">{order.payment_method === 'eft' ? 'EFT' : 'Banka Havalesi'}</span> · Gönderen: <span className="text-[#D1CCC2]">{order.sender_name}</span>
                                  </div>
                                  <div>
                                    İletişim:{' '}
                                    {order.contact_name ? (
                                      <>
                                        <span className="text-[#D1CCC2]">{order.contact_name}</span> ({order.contact_info})
                                      </>
                                    ) : (
                                      <span className="text-[#D1CCC2]">{order.contact_info}</span>
                                    )}
                                  </div>
                                  <div>
                                    Oluşturulma: <span className="font-mono-tabular text-[#D1CCC2]">{formatDateTimeTr(order.created_at)}</span>
                                  </div>
                                </div>

                                {/* Order-level real-time stats */}
                                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 pt-2">
                                  <div className="rounded-lg bg-[#08090D] border border-white/[0.06] px-3 py-2">
                                    <div className="text-[10px] text-[#9A958C]">Gösterim</div>
                                    <div className="font-mono-tabular text-sm font-bold text-[#F5F2EB]">
                                      {order.impressions ?? 0}
                                    </div>
                                  </div>
                                  <div className="rounded-lg bg-[#08090D] border border-white/[0.06] px-3 py-2">
                                    <div className="text-[10px] text-[#9A958C]">Tıklama</div>
                                    <div className="font-mono-tabular text-sm font-bold text-[#F5F2EB]">
                                      {order.clicks ?? 0}
                                    </div>
                                  </div>
                                  <div className="rounded-lg bg-[#08090D] border border-white/[0.06] px-3 py-2">
                                    <div className="text-[10px] text-[#9A958C]">CTR</div>
                                    <div className="font-mono-tabular text-sm font-bold text-[#E8C966]">
                                      %{order.ctr ?? 0}
                                    </div>
                                  </div>
                                  <div className="rounded-lg bg-[#08090D] border border-white/[0.06] px-3 py-2">
                                    <div className="text-[10px] text-[#9A958C]">Aktif Yayın</div>
                                    <div className="font-mono-tabular text-sm font-bold text-emerald-300">
                                      {order.active_days ?? 0} Gün
                                    </div>
                                  </div>
                                </div>

                                {/* Itemized Ad Areas */}
                                {orderItems.length > 0 && (
                                  <div className="rounded-lg bg-[#08090D] border border-white/[0.06] p-3 space-y-2">
                                    <div className="text-[11px] font-semibold text-[#E8C966]">
                                      Yayınlanan Reklam Alanları ({orderItems.length}) · Sabit 7 Gün
                                    </div>
                                    <div className="space-y-1.5">
                                      {orderItems.map((item) => {
                                        const isWideItem =
                                          item.area_key === 'top_banner' ||
                                          item.area_key === 'left_sidebar' ||
                                          item.area_key === 'right_sidebar';
                                        const durText = `${item.duration_days || 7} Gün (Sabit)`;
                                        return (
                                          <div
                                            key={item.id}
                                            className="flex flex-wrap items-center justify-between gap-2 text-[11px] bg-[#101218] border border-white/[0.05] rounded px-2.5 py-1.5"
                                          >
                                            <div className="min-w-0">
                                              <span className="font-semibold text-[#F5F2EB]">
                                                {item.area_name_snapshot}
                                              </span>
                                              {isWideItem && (
                                                <span className="ml-1.5 px-1.5 py-0.5 rounded bg-[#D4AF37]/15 text-[#E8C966] text-[10px]">
                                                  Yan + Üst Paket
                                                </span>
                                              )}
                                              <span className="text-[#9A958C] ml-1.5">
                                                · {durText}
                                              </span>
                                              {item.starts_at && item.ends_at && (
                                                <div className="font-mono-tabular text-[10px] text-[#9A958C]">
                                                  {formatDateTimeTr(item.starts_at)} –{' '}
                                                  {formatDateTimeTr(item.ends_at)}
                                                </div>
                                              )}
                                            </div>
                                            <div className="flex items-center gap-3 font-mono-tabular text-[11px] shrink-0">
                                              <span className="text-[#D1CCC2]">
                                                {item.impressions ?? 0} göst.
                                              </span>
                                              <span className="text-[#D1CCC2]">
                                                {item.clicks ?? 0} tık
                                              </span>
                                              <span className="text-[#E8C966]">%{item.ctr ?? 0}</span>
                                              <span
                                                className={`px-1.5 py-0.5 rounded text-[10px] font-semibold ${
                                                  item.item_status === 'active'
                                                    ? 'bg-emerald-500/15 text-emerald-300'
                                                    : item.item_status === 'paused'
                                                      ? 'bg-amber-500/15 text-amber-300'
                                                      : item.item_status === 'rejected'
                                                        ? 'bg-rose-500/15 text-rose-300'
                                                        : 'bg-white/10 text-[#9A958C]'
                                                }`}
                                              >
                                                {getStatusLabel(item.item_status)}
                                              </span>
                                            </div>
                                          </div>
                                        );
                                      })}
                                    </div>
                                  </div>
                                )}

                              {order.starts_at && order.ends_at && (
                                <div className="rounded-lg bg-emerald-950/25 border border-emerald-500/25 px-3 py-2 text-xs text-emerald-300 flex flex-wrap items-center justify-between gap-2">
                                  <span className="font-mono-tabular inline-flex items-center gap-1.5">
                                    <Clock className="w-3.5 h-3.5" />
                                    Yayın: {formatDateTimeTr(order.starts_at)} – {formatDateTimeTr(order.ends_at)}
                                  </span>
                                  {remainingLabel && (
                                    <span className="font-mono-tabular font-semibold">{remainingLabel}</span>
                                  )}
                                </div>
                              )}

                              {canCancelOrder && order.reservation_expires_at && (
                                <div className="rounded-lg bg-[#141720] border border-[#D4AF37]/25 px-3 py-2 text-xs text-[#E8C966]">
                                  <span className="font-mono-tabular">
                                    24 Saatlik Alan Rezervasyonu Bitişi: {formatDateTimeTr(order.reservation_expires_at)}
                                  </span>
                                </div>
                              )}

                              {(order.rejection_reason || order.admin_note) && (
                                <div className="rounded-lg bg-rose-950/30 border border-rose-500/25 px-3 py-2 text-xs text-rose-300">
                                  Yönetici Notu / Red Nedeni: {order.rejection_reason || order.admin_note}
                                </div>
                              )}

                              {canCancelOrder && (
                                <div className="pt-1">
                                  <button
                                    type="button"
                                    onClick={() => handleCancelAdOrder(order.id)}
                                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#161A24] border border-white/[0.1] text-xs text-rose-300 hover:border-rose-500/40 cursor-pointer"
                                  >
                                    <Ban className="w-3.5 h-3.5" />
                                    <span>Siparişi İptal Et</span>
                                  </button>
                                </div>
                              )}
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}

                {campaigns.length > 0 && (
                  <div className="space-y-4 pt-4 border-t border-white/[0.08]">
                    <h3 className="font-display text-base font-bold text-[#F5F2EB]">
                      Kampanya Analitiği ve Geçmiş Talepler
                    </h3>
                    <div className="space-y-5">
                      {campaigns.map((camp) => {
                  const pay = payments.find((p) => String(p.campaign_id) === String(camp.id));
                  const imps = camp.impressions ?? 0;
                  const clicks = camp.clicks ?? 0;
                  const ctr = camp.ctr ?? (imps > 0 ? Number(((clicks / imps) * 100).toFixed(2)) : 0);
                  const paymentStatusLabel =
                    pay?.status === 'approved'
                      ? 'Ödeme Onaylandı'
                      : pay?.status === 'rejected'
                        ? 'Ödeme Reddedildi'
                        : pay?.status === 'cancelled'
                          ? 'İptal Edildi'
                          : 'Ödeme Onayı Bekliyor';

                  const campStatusLabel =
                    camp.status === 'active'
                      ? 'Yayında'
                      : camp.status === 'pending_payment'
                        ? 'Onay Bekliyor'
                        : camp.status === 'paused'
                          ? 'Duraklatıldı'
                          : camp.status === 'expired'
                            ? 'Süresi Doldu'
                            : 'Reddedildi';

                  const rejectionMsg =
                    camp.rejection_reason ||
                    camp.image_rejection_reason ||
                    pay?.rejection_reason ||
                    (pay?.status === 'rejected' ? pay.admin_note : null);

                  return (
                    <div
                      key={camp.id}
                      className="rounded-xl bg-[#101218] border border-white/[0.08] p-5 sm:p-6 space-y-5"
                    >
                      <div className="flex flex-col md:flex-row gap-5">
                        <div className="w-full md:w-56 h-32 rounded-lg overflow-hidden border border-white/[0.08] bg-[#08090D] shrink-0">
                          <ResilientImage
                            src={camp.banner_image}
                            alt={camp.banner_title}
                            fallbackTitle={camp.server_name}
                            useBearerAuth
                            className="w-full h-full object-cover"
                          />
                        </div>

                        <div className="flex-1 min-w-0 space-y-2">
                          <div className="flex flex-wrap items-start justify-between gap-2">
                            <div>
                              <h3 className="font-display text-lg font-bold text-[#F5F2EB]">
                                {camp.server_name}
                              </h3>
                              <p className="text-xs text-[#9A958C]">
                                {camp.package_name} · {formatTL(camp.price_tl ?? pay?.amount_tl ?? 0)} · {camp.duration_days ?? 7} Gün
                              </p>
                            </div>

                            <div className="flex flex-wrap items-center gap-2 text-xs">
                              <span
                                className={`px-2.5 py-1 rounded font-semibold ${
                                  camp.status === 'active'
                                    ? 'bg-emerald-500/15 text-emerald-400'
                                    : camp.status === 'rejected'
                                      ? 'bg-rose-500/15 text-rose-400'
                                      : camp.status === 'expired'
                                        ? 'bg-white/10 text-[#9A958C]'
                                        : 'bg-[#D4AF37]/15 text-[#E8C966]'
                                }`}
                              >
                                {campStatusLabel}
                              </span>
                              {pay && (
                                <span
                                  className={`px-2.5 py-1 rounded font-medium ${
                                    pay.status === 'approved'
                                      ? 'bg-emerald-500/10 text-emerald-300'
                                      : pay.status === 'rejected' || pay.status === 'cancelled'
                                        ? 'bg-rose-500/10 text-rose-300'
                                        : 'bg-amber-500/10 text-amber-300'
                                  }`}
                                >
                                  {paymentStatusLabel}
                                </span>
                              )}
                            </div>
                          </div>

                          <div className="text-sm font-medium text-[#E8E6E1]">{camp.banner_title}</div>
                          {camp.banner_subtitle && (
                            <p className="text-xs text-[#9A958C]">{camp.banner_subtitle}</p>
                          )}

                          <div className="flex flex-wrap items-center gap-4 text-xs text-[#9A958C] pt-1">
                            <span>
                              Görsel Durumu:{' '}
                              <strong
                                className={
                                  camp.image_approval_status === 'approved'
                                    ? 'text-emerald-400'
                                    : camp.image_approval_status === 'rejected'
                                      ? 'text-rose-400'
                                      : 'text-[#E8C966]'
                                }
                              >
                                {camp.image_approval_status === 'approved'
                                  ? 'Onaylı'
                                  : camp.image_approval_status === 'rejected'
                                    ? 'Reddedildi'
                                    : 'İnceleniyor'}
                              </strong>
                            </span>
                            {camp.starts_at && camp.ends_at && (
                              <span className="font-mono-tabular">
                                Yayın: {formatDateTimeTr(camp.starts_at)} – {formatDateTimeTr(camp.ends_at)}
                              </span>
                            )}
                          </div>

                          {rejectionMsg && (
                            <div className="rounded-lg bg-rose-950/30 border border-rose-500/25 px-3 py-2 text-xs text-rose-300">
                              Açıklama / Red Nedeni: {rejectionMsg}
                            </div>
                          )}

                          {camp.status === 'pending_payment' && (
                            <div className="pt-1">
                              <button
                                type="button"
                                onClick={() => handleCancelCampaign(camp.id)}
                                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#161A24] border border-white/[0.1] text-xs text-rose-300 hover:border-rose-500/40 cursor-pointer"
                              >
                                <Ban className="w-3.5 h-3.5" />
                                <span>Başvuruyu İptal Et</span>
                              </button>
                            </div>
                          )}
                        </div>
                      </div>

                      {/* Analytics V2 Metrics */}
                      <div className="pt-4 border-t border-white/[0.06] space-y-4">
                        <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
                          <div className="rounded-lg bg-[#08090D] border border-white/[0.06] p-3">
                            <div className="text-[11px] text-[#9A958C]">Toplam Gösterim</div>
                            <div className="font-mono-tabular text-lg font-bold text-[#F5F2EB] mt-0.5">
                              {imps}
                            </div>
                          </div>
                          <div className="rounded-lg bg-[#08090D] border border-white/[0.06] p-3">
                            <div className="text-[11px] text-[#9A958C]">Toplam Tıklama</div>
                            <div className="font-mono-tabular text-lg font-bold text-[#F5F2EB] mt-0.5">
                              {clicks}
                            </div>
                          </div>
                          <div className="rounded-lg bg-[#08090D] border border-white/[0.06] p-3">
                            <div className="text-[11px] text-[#9A958C]">Tıklama Oranı (CTR)</div>
                            <div className="font-mono-tabular text-lg font-bold text-[#E8C966] mt-0.5">
                              %{ctr}
                            </div>
                          </div>
                          <div className="rounded-lg bg-[#08090D] border border-white/[0.06] p-3">
                            <div className="flex items-center gap-1 text-[11px] text-[#9A958C]">
                              <Monitor className="w-3 h-3" />
                              <span>Masaüstü Gösterim</span>
                            </div>
                            <div className="font-mono-tabular text-lg font-bold text-[#D1CCC2] mt-0.5">
                              {camp.desktop_impressions ?? 0}
                            </div>
                          </div>
                          <div className="rounded-lg bg-[#08090D] border border-white/[0.06] p-3">
                            <div className="flex items-center gap-1 text-[11px] text-[#9A958C]">
                              <Smartphone className="w-3 h-3" />
                              <span>Mobil Gösterim</span>
                            </div>
                            <div className="font-mono-tabular text-lg font-bold text-[#D1CCC2] mt-0.5">
                              {camp.mobile_impressions ?? 0}
                            </div>
                          </div>
                        </div>

                        {seriesPeriod === 'daily' && camp.daily_series && camp.daily_series.length > 0 && (
                          <div className="grid grid-cols-7 gap-2">
                            {camp.daily_series.map((day) => (
                              <div
                                key={day.date}
                                className="rounded-lg bg-[#08090D] border border-white/[0.05] p-2 text-center"
                              >
                                <div className="text-[10px] text-[#7D786F]">{day.label}</div>
                                <div className="font-mono-tabular text-xs font-semibold text-[#F5F2EB] mt-1">
                                  {day.impressions} göst.
                                </div>
                                <div className="font-mono-tabular text-[11px] text-[#E8C966]">
                                  {day.clicks} tık
                                </div>
                              </div>
                            ))}
                          </div>
                        )}

                        {seriesPeriod === 'weekly' && (
                          <div className="flex flex-wrap gap-2">
                            {camp.weekly_series && camp.weekly_series.length > 0 ? (
                              camp.weekly_series.map((w) => (
                                <div
                                  key={w.week}
                                  className="rounded-lg bg-[#08090D] border border-white/[0.05] px-3 py-2 text-xs font-mono-tabular"
                                >
                                  <span className="text-[#9A958C]">{w.week}: </span>
                                  <span className="text-[#F5F2EB]">{w.impressions} göst.</span>
                                  <span className="text-[#E8C966]"> · {w.clicks} tık</span>
                                </div>
                              ))
                            ) : (
                              <div className="text-xs text-[#7D786F]">
                                Henüz haftalık gösterim veya tıklama kaydı oluşmadı.
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
                    </div>
                  </div>
                )}
              </>
            )}
          </div>
        )}

        {/* Tab 4: Profile */}
        {tab === 'profile' && (
          <div className="max-w-xl rounded-xl bg-[#101218] border border-white/[0.08] p-6 sm:p-8">
            <h2 className="font-display text-xl font-bold text-[#F5F2EB] mb-5">
              Hesap ve Şifre Ayarları
            </h2>

            {profMsg && (
              <div
                className={`mb-5 rounded-lg px-4 py-3 text-sm border ${
                  profMsg.type === 'ok'
                    ? 'bg-emerald-950/30 border-emerald-500/30 text-emerald-300'
                    : 'bg-rose-950/30 border-rose-500/30 text-rose-300'
                }`}
              >
                {profMsg.text}
              </div>
            )}

            <form onSubmit={handleProfileSave} className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-[#D1CCC2] mb-1.5">Ad Soyad</label>
                <input
                  type="text"
                  required
                  value={profName}
                  onChange={(e) => setProfName(e.target.value)}
                  className="w-full rounded-lg bg-[#08090D] border border-white/[0.1] px-3.5 py-2.5 text-sm text-[#F5F2EB]"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-[#D1CCC2] mb-1.5">
                  Discord Kullanıcı Adı
                </label>
                <input
                  type="text"
                  value={profDiscord}
                  onChange={(e) => setProfDiscord(e.target.value)}
                  className="w-full rounded-lg bg-[#08090D] border border-white/[0.1] px-3.5 py-2.5 text-sm text-[#F5F2EB]"
                />
              </div>

              <div className="pt-4 border-t border-white/[0.06] space-y-3">
                <p className="text-xs text-[#9A958C]">
                  Şifrenizi değiştirmek istemiyorsanız aşağıdaki alanları boş bırakın.
                </p>
                <input
                  type="password"
                  value={curPass}
                  onChange={(e) => setCurPass(e.target.value)}
                  placeholder="Mevcut Şifre"
                  className="w-full rounded-lg bg-[#08090D] border border-white/[0.1] px-3.5 py-2.5 text-sm text-[#F5F2EB]"
                />
                <input
                  type="password"
                  minLength={8}
                  value={newPass}
                  onChange={(e) => setNewPass(e.target.value)}
                  placeholder="Yeni Şifre (en az 8 karakter)"
                  className="w-full rounded-lg bg-[#08090D] border border-white/[0.1] px-3.5 py-2.5 text-sm text-[#F5F2EB]"
                />
              </div>

              <button
                type="submit"
                className="px-6 py-2.5 rounded-lg bg-[#D4AF37] text-[#08090D] text-sm font-semibold hover:bg-[#E8C966] cursor-pointer"
              >
                Bilgileri Güncelle
              </button>
            </form>
          </div>
        )}
      </div>
    </div>
  );
}
