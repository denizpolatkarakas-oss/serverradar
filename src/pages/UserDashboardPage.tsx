import {
  Ban,
  Clock,
  Edit3,
  LogOut,
  Megaphone,
  Monitor,
  PlusCircle,
  Server,
  Shield,
  ShoppingBag,
  Smartphone,
  User,
} from 'lucide-react';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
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
  Category,
  EntityId,
  PaymentRecord,
  ServerSubmission,
  UserAdOrder,
  UserProfile,
} from '../types/index.ts';

type UserTab = 'submissions' | 'submit' | 'campaigns' | 'profile';

export function UserDashboardPage() {
  const { user, loading: authLoading, logout, updateLocalUser } = useAuth();
  const { search, navigate, setSeoMeta } = useRouter();
  const initialTab = (new URLSearchParams(search).get('tab') as UserTab) || 'submissions';

  const [tab, setTab] = useState<UserTab>(initialTab);

  useEffect(() => {
    const nextTab = new URLSearchParams(search).get('tab');
    if (
      nextTab === 'submissions' ||
      nextTab === 'submit' ||
      nextTab === 'campaigns' ||
      nextTab === 'profile'
    ) {
      setTab(nextTab);
    }
  }, [search]);
  const [submissions, setSubmissions] = useState<ServerSubmission[]>([]);
  const [adOrders, setAdOrders] = useState<UserAdOrder[]>([]);
  const [campaigns, setCampaigns] = useState<AdvertisingCampaign[]>([]);
  const [payments, setPayments] = useState<PaymentRecord[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [loading, setLoading] = useState(true);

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
    setSeoMeta('Kullanıcı Paneli – ServerRadar', 'Sunucu başvurularınızı ve profilinizi yönetin.');
  }, [setSeoMeta]);

  useEffect(() => {
    if (!authLoading && !user) {
      navigate('/giris');
    } else if (user) {
      setProfName(user.full_name);
      setProfDiscord(user.discord_tag || '');
    }
  }, [authLoading, user, navigate]);

  const loadDashboardData = useCallback(async () => {
    if (!user) return;
    setLoading(true);
    try {
      const [subRes, orderRes, campRes, catRes] = await Promise.all([
        apiRequest<{ submissions: ServerSubmission[] }>('/api/user/submissions'),
        apiRequest<{ orders: UserAdOrder[] }>('/api/user/ad-orders', { cache: 'no-store' }),
        apiRequest<{ campaigns: AdvertisingCampaign[]; payments: PaymentRecord[] }>(
          '/api/user/campaigns'
        ),
        apiRequest<{ categories: Category[] }>('/api/categories'),
      ]);
      setSubmissions(subRes.submissions);
      setAdOrders(orderRes.orders || []);
      setCampaigns(campRes.campaigns);
      setPayments(campRes.payments);
      setCategories(catRes.categories);
      if (catRes.categories.length > 0) {
        setSrvType((prev) => prev || catRes.categories[0].name);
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
            { id: 'campaigns', label: 'Reklam Siparişlerim', icon: Megaphone },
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
                      </div>
                      <p className="text-xs text-[#A8A298] line-clamp-1">{sub.short_description}</p>
                      <div className="flex flex-wrap items-center gap-3 text-xs">
                        <span>Durum: {approvalBadge(sub.approval_status)}</span>
                        <span className="text-[#7D786F] tabular-nums">
                          Açılış: {formatDateTr(sub.opening_date)}
                        </span>
                      </div>
                      {sub.admin_note && (
                        <p className="text-xs text-[#D1CCC2] pt-1">
                          Yönetici Notu: {sub.admin_note}
                        </p>
                      )}
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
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

        {/* Tab 3: My Ad Orders & Legacy Advertising Campaigns */}
        {tab === 'campaigns' && (
          <div className="space-y-8">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="font-display text-xl font-bold text-[#F5F2EB]">
                  Reklam Siparişlerim
                </h2>
                <p className="text-xs text-[#9A958C] mt-0.5">
                  Satın aldığınız reklam alanlarının ödeme, rezervasyon ve 7 günlük yayın durumlarını buradan takip edin.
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
                      Günlük (7 Gün)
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
                      const remainingMs = endsMs !== null ? endsMs - Date.now() : null;
                      const remainingLabel =
                        remainingMs !== null && remainingMs > 0
                          ? `${Math.floor(remainingMs / 86400000)} gün ${Math.floor(
                              (remainingMs % 86400000) / 3600000
                            )} saat kaldı`
                          : null;

                      const orderStatusBadge =
                        order.order_status === 'active'
                          ? { text: 'Yayında (7 Gün)', cls: 'bg-emerald-500/15 text-emerald-300' }
                          : order.order_status === 'awaiting_approval'
                            ? { text: 'Ödeme Onaylandı · Yayın Onayı Bekliyor', cls: 'bg-amber-500/15 text-amber-300' }
                            : order.order_status === 'pending_payment'
                              ? { text: 'Ödeme Bekleniyor', cls: 'bg-[#D4AF37]/15 text-[#E8C966]' }
                              : order.order_status === 'paused'
                                ? { text: 'Duraklatıldı', cls: 'bg-amber-500/15 text-amber-300' }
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
                                    {formatTL(order.price_tl)} · {order.duration_days} Gün Sabit Yayın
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
                                  İletişim: <span className="text-[#D1CCC2]">{order.contact_name}</span> ({order.contact_info})
                                </div>
                                <div>
                                  Oluşturulma: <span className="font-mono-tabular text-[#D1CCC2]">{formatDateTimeTr(order.created_at)}</span>
                                </div>
                              </div>

                              {order.order_status === 'active' && order.starts_at && order.ends_at && (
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
                            ? 'Süresi Doldu (7 Gün)'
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
                                {camp.package_name} · {formatTL(camp.price_tl ?? pay?.amount_tl ?? 0)} · 7 Gün Sabit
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
