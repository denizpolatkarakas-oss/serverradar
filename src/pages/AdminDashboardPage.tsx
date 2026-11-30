import {
  BarChart3,
  CheckCircle2,
  ClipboardCheck,
  Compass,
  CreditCard,
  Database,
  FolderTree,
  LogOut,
  Megaphone,
  Plus,
  Server,
  ShieldAlert,
  Trash2,
  Users,
  XCircle,
} from 'lucide-react';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { AnalyticsCharts } from '../components/AnalyticsCharts.tsx';
import { DiscoveryCenterTab } from '../components/DiscoveryCenterTab.tsx';
import { useAuth } from '../context/AuthContext.tsx';
import { useRouter } from '../context/RouterContext.tsx';
import {
  apiRequest,
  ARTWORK_PRESETS,
  formatDateTimeTr,
  formatDateTr,
  formatTL,
  getStatusLabel,
} from '../lib/api.ts';
import type {
  AdvertisingCampaign,
  AdvertisingPackage,
  AnalyticsOverview,
  Announcement,
  Category,
  EntityId,
  PaymentRecord,
  PlatformStats,
  ServerItem,
  ServerSubmission,
  UserProfile,
} from '../types/index.ts';

type AdminTab =
  | 'analytics'
  | 'discovery'
  | 'submissions'
  | 'servers'
  | 'categories'
  | 'ads'
  | 'payments'
  | 'community';

export function AdminDashboardPage() {
  const { user, loading: authLoading, logout, bootstrapStatus } = useAuth();
  const { navigate, setSeoMeta } = useRouter();
  const [tab, setTab] = useState<AdminTab>('analytics');
  const [loading, setLoading] = useState(true);
  const [actionMsg, setActionMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [discoveryBadgeCount, setDiscoveryBadgeCount] = useState(0);

  const [analytics, setAnalytics] = useState<AnalyticsOverview | null>(null);
  const [stats, setStats] = useState<PlatformStats | null>(null);
  const [submissions, setSubmissions] = useState<ServerSubmission[]>([]);
  const [servers, setServers] = useState<ServerItem[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [packages, setPackages] = useState<AdvertisingPackage[]>([]);
  const [campaigns, setCampaigns] = useState<AdvertisingCampaign[]>([]);
  const [payments, setPayments] = useState<PaymentRecord[]>([]);
  const [users, setUsers] = useState<UserProfile[]>([]);
  const [announcements, setAnnouncements] = useState<Announcement[]>([]);
  const [contactMessages, setContactMessages] = useState<
    Array<{ id: EntityId; name: string; email: string; subject: string; message: string; created_at: string }>
  >([]);

  // Server editor modal state
  const [editingServer, setEditingServer] = useState<Partial<ServerItem> | null>(null);

  // Category form state
  const [catName, setCatName] = useState('');
  const [catDesc, setCatDesc] = useState('');

  // Package price edit state
  const [editingPkg, setEditingPkg] = useState<AdvertisingPackage | null>(null);

  // New Banner form state
  const [bannerPkgId, setBannerPkgId] = useState<EntityId>('');
  const [bannerServerName, setBannerServerName] = useState('');
  const [bannerTitle, setBannerTitle] = useState('');
  const [bannerSubtitle, setBannerSubtitle] = useState('');
  const [bannerImage, setBannerImage] = useState(ARTWORK_PRESETS[5].url);
  const [bannerTargetUrl, setBannerTargetUrl] = useState('/sunucular');

  // Announcement form state
  const [annTitle, setAnnTitle] = useState('');
  const [annCategory, setAnnCategory] = useState('Duyuru');
  const [annSummary, setAnnSummary] = useState('');

  useEffect(() => {
    setSeoMeta('Yönetici Paneli – ServerRadar', 'ServerRadar platform yönetim ve analitik merkezi.');
  }, [setSeoMeta]);

  const loadAllAdminData = useCallback(async () => {
    if (!user || user.role !== 'admin') return;
    setLoading(true);
    try {
      const [
        homeRes,
        analyticsRes,
        subRes,
        srvRes,
        catRes,
        pkgRes,
        cmpRes,
        payRes,
        usrRes,
        annRes,
        msgRes,
      ] = await Promise.all([
        apiRequest<{ stats: PlatformStats }>('/api/home'),
        apiRequest<AnalyticsOverview>('/api/admin/analytics'),
        apiRequest<{ submissions: ServerSubmission[] }>('/api/admin/submissions'),
        apiRequest<{ servers: ServerItem[] }>('/api/admin/servers'),
        apiRequest<{ categories: Category[] }>('/api/categories'),
        apiRequest<{ packages: AdvertisingPackage[] }>('/api/admin/packages'),
        apiRequest<{ campaigns: AdvertisingCampaign[] }>('/api/admin/campaigns'),
        apiRequest<{ payments: PaymentRecord[] }>('/api/admin/payments'),
        apiRequest<{ users: UserProfile[] }>('/api/admin/users'),
        apiRequest<{ announcements: Announcement[] }>('/api/admin/announcements'),
        apiRequest<{
          messages: Array<{
            id: EntityId;
            name: string;
            email: string;
            subject: string;
            message: string;
            created_at: string;
          }>;
        }>('/api/admin/contact-messages'),
      ]);

      setStats(homeRes.stats);
      setAnalytics(analyticsRes);
      setSubmissions(subRes.submissions);
      setServers(srvRes.servers);
      setCategories(catRes.categories);
      setPackages(pkgRes.packages);
      setCampaigns(cmpRes.campaigns);
      setPayments(payRes.payments);
      setUsers(usrRes.users);
      setAnnouncements(annRes.announcements);
      setContactMessages(msgRes.messages);
      if (pkgRes.packages.length > 0) {
        setBannerPkgId(pkgRes.packages[pkgRes.packages.length - 1].id);
      }

      // Load discovery badge count non-blockingly
      apiRequest<{
        schemaReady: boolean;
        stats: { newCount: number; pendingApprovalCount: number; pendingSourcesCount: number } | null;
      }>('/api/admin/discovery/overview')
        .then((d) => {
          if (d.schemaReady && d.stats) {
            setDiscoveryBadgeCount(
              d.stats.newCount + d.stats.pendingApprovalCount + d.stats.pendingSourcesCount
            );
          }
        })
        .catch(() => {
          // ignore if discovery schema is not yet initialized
        });
    } catch (err) {
      setActionMsg({
        type: 'err',
        text: err instanceof Error ? err.message : 'Yönetici verileri yüklenemedi.',
      });
    } finally {
      setLoading(false);
    }
  }, [user]);

  useEffect(() => {
    loadAllAdminData();
  }, [loadAllAdminData]);

  if (authLoading) {
    return (
      <div className="min-h-screen bg-[#08090D] py-20 px-4">
        <div className="max-w-md mx-auto rounded-xl bg-[#101218] border border-white/[0.08] p-8 text-center text-sm text-[#9A958C]">
          Oturum doğrulanıyor...
        </div>
      </div>
    );
  }

  if (!user || user.role !== 'admin') {
    return (
      <div className="min-h-screen bg-[#08090D] py-20 px-4">
        <div className="max-w-md mx-auto rounded-xl bg-[#101218] border border-white/[0.08] p-8 text-center space-y-4">
          <ShieldAlert className="w-10 h-10 text-rose-400 mx-auto" />
          <h1 className="font-display text-2xl font-bold text-[#F5F2EB]">
            {bootstrapStatus.needsAdminSetup ? 'Yönetici Kurulumu Gerekli' : 'Yetkisiz Erişim'}
          </h1>
          <p className="text-sm text-[#9A958C]">
            {bootstrapStatus.needsAdminSetup
              ? 'Yerel SQLite modunda henüz yönetici hesabı oluşturulmadı. İlk yönetici hesabını tek adımda tanımlayabilirsiniz.'
              : 'Bu yönetim paneline yalnızca yetkili yöneticiler erişebilir.'}
          </p>
          <div className="flex flex-wrap justify-center gap-3 pt-2">
            {bootstrapStatus.needsAdminSetup ? (
              <button
                type="button"
                onClick={() => navigate('/giris?setup=admin')}
                className="px-5 py-2.5 rounded-lg bg-[#D4AF37] text-[#08090D] text-xs font-semibold cursor-pointer"
              >
                İlk Yönetici Kurulumunu Başlat
              </button>
            ) : (
              <button
                type="button"
                onClick={() => navigate('/giris')}
                className="px-5 py-2.5 rounded-lg bg-[#D4AF37] text-[#08090D] text-xs font-semibold cursor-pointer"
              >
                Yönetici Girişi
              </button>
            )}
            <button
              type="button"
              onClick={() => navigate('/')}
              className="px-5 py-2.5 rounded-lg bg-[#161A24] text-xs text-[#E8E6E1] cursor-pointer"
            >
              Ana Sayfa
            </button>
          </div>
        </div>
      </div>
    );
  }

  const notify = (type: 'ok' | 'err', text: string) => {
    setActionMsg({ type, text });
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleReviewSubmission = async (id: EntityId, action: 'approve' | 'reject') => {
    try {
      const note =
        action === 'reject'
          ? window.prompt('Reddetme nedeni (opsiyonel):', 'Eksik veya doğrulanamayan bilgi.') ?? ''
          : 'Yönetici tarafından onaylandı.';
      const res = await apiRequest<{ message: string }>(`/api/admin/submissions/${id}/review`, {
        method: 'POST',
        body: JSON.stringify({ action, admin_note: note }),
      });
      notify('ok', res.message);
      await loadAllAdminData();
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'İşlem başarısız.');
    }
  };

  const handleToggleServerFlag = async (
    srv: ServerItem,
    field: 'is_featured' | 'is_sponsored'
  ) => {
    try {
      await apiRequest(`/api/admin/servers/${srv.id}`, {
        method: 'PUT',
        body: JSON.stringify({ [field]: !srv[field] }),
      });
      await loadAllAdminData();
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Güncelleme başarısız.');
    }
  };

  const handleSaveServerModal = async (e: FormEvent) => {
    e.preventDefault();
    if (!editingServer) return;
    try {
      if (editingServer.id) {
        await apiRequest(`/api/admin/servers/${editingServer.id}`, {
          method: 'PUT',
          body: JSON.stringify(editingServer),
        });
        notify('ok', 'Sunucu bilgileri güncellendi.');
      } else {
        await apiRequest('/api/admin/servers', {
          method: 'POST',
          body: JSON.stringify(editingServer),
        });
        notify('ok', 'Yeni sunucu doğrudan yayına eklendi.');
      }
      setEditingServer(null);
      await loadAllAdminData();
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Sunucu kaydedilemedi.');
    }
  };

  const handleDeleteServer = async (id: EntityId) => {
    try {
      await apiRequest(`/api/admin/servers/${id}`, { method: 'DELETE' });
      notify('ok', 'Sunucu silindi.');
      await loadAllAdminData();
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Silinemedi.');
    }
  };

  const handleClearDemoData = async () => {
    try {
      const res = await apiRequest<{ message: string }>('/api/admin/demo-servers', {
        method: 'DELETE',
      });
      notify('ok', res.message);
      await loadAllAdminData();
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Temizlenemedi.');
    }
  };

  const handleAddCategory = async (e: FormEvent) => {
    e.preventDefault();
    try {
      await apiRequest('/api/admin/categories', {
        method: 'POST',
        body: JSON.stringify({ name: catName, description: catDesc, sort_order: categories.length + 1 }),
      });
      setCatName('');
      setCatDesc('');
      notify('ok', 'Kategori eklendi.');
      await loadAllAdminData();
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Kategori eklenemedi.');
    }
  };

  const handleDeleteCategory = async (id: EntityId) => {
    try {
      await apiRequest(`/api/admin/categories/${id}`, { method: 'DELETE' });
      notify('ok', 'Kategori silindi.');
      await loadAllAdminData();
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Kategori silinemedi.');
    }
  };

  const handleSavePackage = async (e: FormEvent) => {
    e.preventDefault();
    if (!editingPkg) return;
    try {
      await apiRequest(`/api/admin/packages/${editingPkg.id}`, {
        method: 'PUT',
        body: JSON.stringify(editingPkg),
      });
      setEditingPkg(null);
      notify('ok', 'Reklam paketi fiyatı ve detayları güncellendi.');
      await loadAllAdminData();
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Paket güncellenemedi.');
    }
  };

  const handleCreateBanner = async (e: FormEvent) => {
    e.preventDefault();
    try {
      await apiRequest('/api/admin/campaigns', {
        method: 'POST',
        body: JSON.stringify({
          package_id: bannerPkgId,
          server_name: bannerServerName,
          banner_title: bannerTitle,
          banner_subtitle: bannerSubtitle,
          banner_image: bannerImage,
          target_url: bannerTargetUrl,
          status: 'active',
        }),
      });
      setBannerServerName('');
      setBannerTitle('');
      setBannerSubtitle('');
      notify('ok', 'Yeni reklam afişi yayına alındı.');
      await loadAllAdminData();
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Afiş eklenemedi.');
    }
  };

  const handleCampaignStatus = async (id: EntityId, status: string) => {
    try {
      await apiRequest(`/api/admin/campaigns/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      });
      await loadAllAdminData();
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Durum değiştirilemedi.');
    }
  };

  const handleVerifyPayment = async (id: EntityId, action: 'approve' | 'reject') => {
    try {
      const res = await apiRequest<{ message: string }>(`/api/admin/payments/${id}/verify`, {
        method: 'POST',
        body: JSON.stringify({ action }),
      });
      notify('ok', res.message);
      await loadAllAdminData();
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Ödeme güncellenemedi.');
    }
  };

  const handleToggleUser = async (target: UserProfile, patch: Partial<UserProfile>) => {
    try {
      await apiRequest(`/api/admin/users/${target.id}`, {
        method: 'PATCH',
        body: JSON.stringify(patch),
      });
      notify('ok', 'Kullanıcı yetkisi/durumu güncellendi.');
      await loadAllAdminData();
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Kullanıcı güncellenemedi.');
    }
  };

  const handleAddAnnouncement = async (e: FormEvent) => {
    e.preventDefault();
    try {
      await apiRequest('/api/admin/announcements', {
        method: 'POST',
        body: JSON.stringify({ title: annTitle, category: annCategory, summary: annSummary }),
      });
      setAnnTitle('');
      setAnnSummary('');
      notify('ok', 'Duyuru yayınlandı.');
      await loadAllAdminData();
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Duyuru eklenemedi.');
    }
  };

  const pendingSubmissionsCount = submissions.filter((s) => s.approval_status === 'pending').length;
  const pendingPaymentsCount = payments.filter((p) => p.status === 'pending').length;

  const sidebarItems: Array<{ id: AdminTab; label: string; icon: typeof BarChart3; count?: number }> = [
    { id: 'analytics', label: 'Analitik & Genel Bakış', icon: BarChart3 },
    { id: 'discovery', label: 'Sunucu Keşif Merkezi', icon: Compass, count: discoveryBadgeCount },
    { id: 'submissions', label: 'Sunucu Başvuruları', icon: ClipboardCheck, count: pendingSubmissionsCount },
    { id: 'servers', label: 'Sunucular', icon: Server },
    { id: 'categories', label: 'Kategoriler', icon: FolderTree },
    { id: 'ads', label: 'Reklam & Paketler', icon: Megaphone },
    { id: 'payments', label: 'Ödeme Kayıtları', icon: CreditCard, count: pendingPaymentsCount },
    { id: 'community', label: 'Kullanıcı & Duyurular', icon: Users },
  ];

  return (
    <div className="min-h-screen bg-[#08090D] flex flex-col lg:flex-row">
      {/* Sidebar */}
      <aside className="lg:w-64 shrink-0 bg-[#0B0D13] border-b lg:border-b-0 lg:border-r border-white/[0.08] p-4 flex flex-col justify-between">
        <div>
          <div className="px-3 py-2 mb-4">
            <div className="font-display text-sm font-bold text-[#E8C966]">Yönetim Merkezi</div>
            <div className="text-xs text-[#9A958C] truncate">@{user.username}</div>
          </div>

          <nav className="flex lg:flex-col gap-1 overflow-x-auto pb-2 lg:pb-0">
            {sidebarItems.map((item) => {
              const Icon = item.icon;
              const active = tab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setTab(item.id)}
                  className={`flex items-center justify-between gap-2 px-3 py-2.5 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                    active
                      ? 'bg-[#D4AF37] text-[#08090D] font-semibold'
                      : 'text-[#B8B2A6] hover:bg-white/[0.04] hover:text-white'
                  }`}
                >
                  <span className="inline-flex items-center gap-2.5">
                    <Icon className="w-4 h-4 shrink-0" />
                    <span>{item.label}</span>
                  </span>
                  {item.count !== undefined && item.count > 0 && (
                    <span
                      className={`font-mono-tabular text-[11px] px-1.5 py-0.5 rounded ${
                        active ? 'bg-[#08090D]/20 text-[#08090D]' : 'bg-[#D4AF37]/20 text-[#E8C966]'
                      }`}
                    >
                      {item.count}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>
        </div>

        <div className="hidden lg:block pt-4 border-t border-white/[0.06] space-y-2">
          <button
            type="button"
            onClick={() => navigate('/')}
            className="w-full text-left px-3 py-2 rounded-lg text-xs text-[#9A958C] hover:text-white cursor-pointer"
          >
            Siteye Dön
          </button>
          <button
            type="button"
            onClick={() => {
              logout();
              navigate('/');
            }}
            className="w-full inline-flex items-center gap-2 px-3 py-2 rounded-lg text-xs text-rose-400 hover:bg-rose-500/10 cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>Çıkış Yap</span>
          </button>
        </div>
      </aside>

      {/* Main Content */}
      <div className="flex-1 min-w-0 p-4 sm:p-8 space-y-6">
        {/* Top Breadcrumb Bar */}
        <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-white/[0.08]">
          <div>
            <div className="text-xs text-[#9A958C]">
              ServerRadar / Yönetim / {sidebarItems.find((s) => s.id === tab)?.label}
            </div>
            <h1 className="font-display text-2xl font-bold text-[#F5F2EB] mt-0.5">
              {sidebarItems.find((s) => s.id === tab)?.label}
            </h1>
          </div>
          <button
            type="button"
            onClick={loadAllAdminData}
            className="px-3.5 py-2 rounded-lg bg-[#12151F] border border-white/[0.08] text-xs text-[#E8E6E1] hover:border-[#D4AF37] cursor-pointer"
          >
            Verileri Yenile
          </button>
        </div>

        {actionMsg && (
          <div
            className={`rounded-lg px-4 py-3 text-sm border flex items-center justify-between gap-4 ${
              actionMsg.type === 'ok'
                ? 'bg-emerald-950/30 border-emerald-500/30 text-emerald-300'
                : 'bg-rose-950/30 border-rose-500/30 text-rose-300'
            }`}
          >
            <span>{actionMsg.text}</span>
            <button
              type="button"
              onClick={() => setActionMsg(null)}
              className="text-xs underline cursor-pointer"
            >
              Kapat
            </button>
          </div>
        )}

        {loading && !analytics ? (
          <div className="h-64 rounded-xl bg-[#101218] animate-pulse" />
        ) : (
          <>
            {/* TAB 1: ANALYTICS */}
            {tab === 'analytics' && analytics && (
              <div className="space-y-6">
                {/* Backend & Demo/Real Data Transparency */}
                <div className="rounded-xl bg-[#101218] border border-white/[0.08] p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div className="flex items-start gap-3">
                    <Database className="w-5 h-5 text-[#D4AF37] shrink-0 mt-0.5" />
                    <div className="space-y-1">
                      <div className="text-sm font-semibold text-[#F5F2EB]">
                        Veritabanı Modu:{' '}
                        {bootstrapStatus.supabaseConfigured
                          ? 'Supabase Bağlantısı Yapılandırıldı'
                          : 'Yerel Geliştirme Modu (SQLite)'}
                      </div>
                      <p className="text-xs text-[#9A958C]">
                        Gerçek Sunucu Kaydı: <strong className="text-[#F5F2EB] font-mono-tabular">{stats?.realCount ?? 0}</strong> ·
                        Örnek Vitrin Verisi: <strong className="text-[#E8C966] font-mono-tabular">{stats?.demoCount ?? 0}</strong> ·
                        Aşağıdaki ziyaretçi ve reklam istatistikleri yalnızca gerçek olaylardan hesaplanır.
                      </p>
                    </div>
                  </div>
                  {(stats?.demoCount ?? 0) > 0 && (
                    <button
                      type="button"
                      onClick={handleClearDemoData}
                      className="px-3.5 py-2 rounded-lg bg-[#161A24] border border-white/[0.1] text-xs text-rose-300 hover:border-rose-500/50 whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      Örnek Vitrin Verilerini Temizle
                    </button>
                  )}
                </div>

                {/* 8 KPI Metrics */}
                <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                  {[
                    { label: 'Günlük Ziyaretçi', val: analytics.dailyVisitors },
                    { label: 'Haftalık Ziyaretçi', val: analytics.weeklyVisitors },
                    { label: 'Aylık Ziyaretçi', val: analytics.monthlyVisitors },
                    { label: 'Toplam Sayfa Görüntüleme', val: analytics.totalPageViews },
                    { label: 'Sunucu Detay Görüntüleme', val: analytics.serverDetailViews },
                    { label: 'Reklam Gösterimi', val: analytics.adImpressions },
                    { label: 'Reklam Tıklaması', val: analytics.adClicks },
                    { label: 'Tıklama Oranı (CTR)', val: `%${analytics.ctrPercent}` },
                  ].map((kpi) => (
                    <div
                      key={kpi.label}
                      className="rounded-xl bg-[#101218] border border-white/[0.08] p-4"
                    >
                      <div className="text-xs text-[#9A958C]">{kpi.label}</div>
                      <div className="font-mono-tabular text-2xl font-bold text-[#F5F2EB] mt-1">
                        {kpi.val}
                      </div>
                    </div>
                  ))}
                </div>

                {/* Charts */}
                <AnalyticsCharts analytics={analytics} />

                {/* Most Viewed Servers & Campaign Performance */}
                <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
                  <div className="rounded-xl bg-[#101218] border border-white/[0.08] overflow-hidden">
                    <div className="px-5 py-4 border-b border-white/[0.06]">
                      <h3 className="font-display text-base font-bold text-[#F5F2EB]">
                        En Çok Görüntülenen Sunucular
                      </h3>
                    </div>
                    <div className="overflow-x-auto">
                      <table className="w-full text-left text-xs">
                        <thead className="bg-[#0B0D13] text-[#9A958C]">
                          <tr>
                            <th className="px-4 py-2.5 font-medium">Sunucu</th>
                            <th className="px-4 py-2.5 font-medium">Tür</th>
                            <th className="px-4 py-2.5 font-medium text-right">Detay Görüntüleme</th>
                            <th className="px-4 py-2.5 font-medium text-right">Oy</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-white/[0.05]">
                          {analytics.mostViewedServers.map((s) => (
                            <tr key={s.id} className="hover:bg-white/[0.02]">
                              <td className="px-4 py-2.5 font-medium text-[#F5F2EB]">
                                {s.name} {s.is_demo ? <span className="text-[10px] text-[#7D786F]">(Vitrin)</span> : ''}
                              </td>
                              <td className="px-4 py-2.5 text-[#9A958C]">{s.server_type}</td>
                              <td className="px-4 py-2.5 text-right font-mono-tabular text-[#E8C966]">
                                {s.views}
                              </td>
                              <td className="px-4 py-2.5 text-right font-mono-tabular text-[#D1CCC2]">
                                {s.votes}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>

                  <div className="rounded-xl bg-[#101218] border border-white/[0.08] overflow-hidden">
                    <div className="px-5 py-4 border-b border-white/[0.06]">
                      <h3 className="font-display text-base font-bold text-[#F5F2EB]">
                        Kampanya Gösterim ve Tıklama Özeti
                      </h3>
                    </div>
                    <div className="overflow-x-auto">
                      <table className="w-full text-left text-xs">
                        <thead className="bg-[#0B0D13] text-[#9A958C]">
                          <tr>
                            <th className="px-4 py-2.5 font-medium">Sunucu / Afiş</th>
                            <th className="px-4 py-2.5 font-medium text-right">Gösterim</th>
                            <th className="px-4 py-2.5 font-medium text-right">Tıklama</th>
                            <th className="px-4 py-2.5 font-medium text-right">CTR</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-white/[0.05]">
                          {analytics.campaignPerformance.map((c) => (
                            <tr key={c.id} className="hover:bg-white/[0.02]">
                              <td className="px-4 py-2.5 font-medium text-[#F5F2EB]">
                                {c.server_name}
                              </td>
                              <td className="px-4 py-2.5 text-right font-mono-tabular text-[#D1CCC2]">
                                {c.impressions}
                              </td>
                              <td className="px-4 py-2.5 text-right font-mono-tabular text-[#D1CCC2]">
                                {c.clicks}
                              </td>
                              <td className="px-4 py-2.5 text-right font-mono-tabular text-[#E8C966]">
                                %{c.ctr}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* TAB 2: SUBMISSIONS QUEUE */}
            {tab === 'submissions' && (
              <div className="space-y-4">
                {submissions.length === 0 ? (
                  <div className="rounded-xl bg-[#101218] border border-white/[0.08] p-10 text-center text-sm text-[#9A958C]">
                    İncelenecek sunucu başvurusu bulunmuyor.
                  </div>
                ) : (
                  submissions.map((sub) => (
                    <div
                      key={sub.id}
                      className="rounded-xl bg-[#101218] border border-white/[0.08] p-5 flex flex-col md:flex-row md:items-center justify-between gap-4"
                    >
                      <div className="space-y-1.5">
                        <div className="flex flex-wrap items-center gap-2 text-xs">
                          <span className="font-display text-base font-bold text-[#F5F2EB]">
                            {sub.name}
                          </span>
                          <span className="text-[#9A958C]">· {sub.server_type}</span>
                          <span className="text-[#9A958C]">· Gönderen: @{sub.username}</span>
                          <span
                            className={`font-semibold ${
                              sub.approval_status === 'approved'
                                ? 'text-emerald-400'
                                : sub.approval_status === 'rejected'
                                  ? 'text-rose-400'
                                  : 'text-[#E8C966]'
                            }`}
                          >
                            ·{' '}
                            {sub.approval_status === 'pending'
                              ? 'Onay Bekliyor'
                              : sub.approval_status === 'approved'
                                ? 'Onaylandı'
                                : 'Reddedildi'}
                          </span>
                        </div>
                        <p className="text-xs text-[#A8A298]">{sub.short_description}</p>
                        <div className="text-[11px] text-[#7D786F] flex flex-wrap gap-3">
                          <span>Web: {sub.website_url}</span>
                          <span>Discord: {sub.discord_url}</span>
                          <span className="tabular-nums">Açılış: {formatDateTr(sub.opening_date)}</span>
                        </div>
                      </div>

                      {sub.approval_status === 'pending' && (
                        <div className="flex items-center gap-2 shrink-0">
                          <button
                            type="button"
                            onClick={() => handleReviewSubmission(sub.id, 'approve')}
                            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-emerald-600 text-white text-xs font-semibold hover:bg-emerald-500 cursor-pointer"
                          >
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            <span>Onayla</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => handleReviewSubmission(sub.id, 'reject')}
                            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-rose-700 text-white text-xs font-semibold hover:bg-rose-600 cursor-pointer"
                          >
                            <XCircle className="w-3.5 h-3.5" />
                            <span>Reddet</span>
                          </button>
                        </div>
                      )}
                    </div>
                  ))
                )}
              </div>
            )}

            {/* TAB 3: SERVERS CRUD */}
            {tab === 'servers' && (
              <div className="space-y-5">
                <div className="flex justify-end">
                  <button
                    type="button"
                    onClick={() =>
                      setEditingServer({
                        name: '',
                        server_type: categories[0]?.name || 'Orta Emek',
                        level_range: '1-105',
                        opening_date: new Date(Date.now() + 5 * 86400000).toISOString().slice(0, 16),
                        status: 'online',
                        short_description: '',
                        description: '',
                        cover_image: ARTWORK_PRESETS[0].url,
                        website_url: 'https://',
                        discord_url: 'https://discord.gg/',
                        is_featured: false,
                        is_sponsored: false,
                      })
                    }
                    className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#D4AF37] text-[#08090D] text-xs font-semibold cursor-pointer"
                  >
                    <Plus className="w-4 h-4" />
                    <span>Yeni Sunucu Ekle</span>
                  </button>
                </div>

                <div className="rounded-xl bg-[#101218] border border-white/[0.08] overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-[#0B0D13] text-[#9A958C]">
                      <tr>
                        <th className="px-4 py-3 font-medium">Sunucu</th>
                        <th className="px-4 py-3 font-medium">Tür / Durum</th>
                        <th className="px-4 py-3 font-medium">Vitrin</th>
                        <th className="px-4 py-3 font-medium">Sponsor</th>
                        <th className="px-4 py-3 font-medium text-right">İşlem</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/[0.05]">
                      {servers.map((srv) => (
                        <tr key={srv.id} className="hover:bg-white/[0.02]">
                          <td className="px-4 py-3">
                            <div className="font-medium text-[#F5F2EB]">{srv.name}</div>
                            <div className="text-[11px] text-[#7D786F]">
                              {srv.is_demo ? 'Örnek Vitrin' : 'Gerçek Kayıt'} · {srv.level_range}
                            </div>
                          </td>
                          <td className="px-4 py-3 text-[#D1CCC2]">
                            {srv.server_type} · {getStatusLabel(srv.status)}
                          </td>
                          <td className="px-4 py-3">
                            <button
                              type="button"
                              onClick={() => handleToggleServerFlag(srv, 'is_featured')}
                              className={`px-2.5 py-1 rounded text-[11px] font-medium cursor-pointer ${
                                srv.is_featured
                                  ? 'bg-[#D4AF37]/20 text-[#E8C966]'
                                  : 'bg-[#161A24] text-[#7D786F]'
                              }`}
                            >
                              {srv.is_featured ? 'Öne Çıkan' : 'Normal'}
                            </button>
                          </td>
                          <td className="px-4 py-3">
                            <button
                              type="button"
                              onClick={() => handleToggleServerFlag(srv, 'is_sponsored')}
                              className={`px-2.5 py-1 rounded text-[11px] font-medium cursor-pointer ${
                                srv.is_sponsored
                                  ? 'bg-emerald-500/20 text-emerald-300'
                                  : 'bg-[#161A24] text-[#7D786F]'
                              }`}
                            >
                              {srv.is_sponsored ? 'Sponsorlu' : 'Standart'}
                            </button>
                          </td>
                          <td className="px-4 py-3 text-right space-x-2">
                            <button
                              type="button"
                              onClick={() =>
                                setEditingServer({
                                  ...srv,
                                  opening_date: srv.opening_date.slice(0, 16),
                                })
                              }
                              className="text-[#E8C966] hover:underline cursor-pointer"
                            >
                              Düzenle
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDeleteServer(srv.id)}
                              className="text-rose-400 hover:underline cursor-pointer"
                            >
                              Sil
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                {/* Server Edit/Add Modal */}
                {editingServer && (
                  <div className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4">
                    <form
                      onSubmit={handleSaveServerModal}
                      className="max-w-xl w-full rounded-xl bg-[#101218] border border-white/[0.12] p-6 space-y-4 max-h-[90vh] overflow-y-auto"
                    >
                      <h3 className="font-display text-lg font-bold text-[#F5F2EB]">
                        {editingServer.id ? 'Sunucu Düzenle' : 'Yeni Sunucu Ekle'}
                      </h3>
                      <div className="grid grid-cols-2 gap-3">
                        <input
                          type="text"
                          required
                          placeholder="Sunucu Adı"
                          value={editingServer.name || ''}
                          onChange={(e) =>
                            setEditingServer({ ...editingServer, name: e.target.value })
                          }
                          className="rounded-lg bg-[#08090D] border border-white/[0.1] px-3 py-2 text-xs text-white"
                        />
                        <select
                          value={editingServer.server_type || 'Emek'}
                          onChange={(e) =>
                            setEditingServer({ ...editingServer, server_type: e.target.value })
                          }
                          className="rounded-lg bg-[#08090D] border border-white/[0.1] px-3 py-2 text-xs text-white"
                        >
                          {categories.map((c) => (
                            <option key={c.id} value={c.name}>
                              {c.name}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div className="grid grid-cols-3 gap-3">
                        <input
                          type="text"
                          placeholder="Seviye (1-105)"
                          value={editingServer.level_range || ''}
                          onChange={(e) =>
                            setEditingServer({ ...editingServer, level_range: e.target.value })
                          }
                          className="rounded-lg bg-[#08090D] border border-white/[0.1] px-3 py-2 text-xs text-white"
                        />
                        <select
                          value={editingServer.status || 'online'}
                          onChange={(e) =>
                            setEditingServer({
                              ...editingServer,
                              status: e.target.value as ServerItem['status'],
                            })
                          }
                          className="rounded-lg bg-[#08090D] border border-white/[0.1] px-3 py-2 text-xs text-white"
                        >
                          <option value="online">Çevrimiçi</option>
                          <option value="upcoming">Yaklaşan</option>
                          <option value="closed">Kapalı</option>
                        </select>
                        <input
                          type="datetime-local"
                          value={editingServer.opening_date || ''}
                          onChange={(e) =>
                            setEditingServer({ ...editingServer, opening_date: e.target.value })
                          }
                          className="rounded-lg bg-[#08090D] border border-white/[0.1] px-3 py-2 text-xs text-white"
                        />
                      </div>
                      <input
                        type="text"
                        required
                        placeholder="Kısa Açıklama"
                        value={editingServer.short_description || ''}
                        onChange={(e) =>
                          setEditingServer({ ...editingServer, short_description: e.target.value })
                        }
                        className="w-full rounded-lg bg-[#08090D] border border-white/[0.1] px-3 py-2 text-xs text-white"
                      />
                      <textarea
                        rows={3}
                        placeholder="Detaylı Açıklama"
                        value={editingServer.description || ''}
                        onChange={(e) =>
                          setEditingServer({ ...editingServer, description: e.target.value })
                        }
                        className="w-full rounded-lg bg-[#08090D] border border-white/[0.1] px-3 py-2 text-xs text-white"
                      />
                      <div className="grid grid-cols-2 gap-3">
                        <input
                          type="url"
                          required
                          placeholder="Web Sitesi (https://)"
                          value={editingServer.website_url || ''}
                          onChange={(e) =>
                            setEditingServer({ ...editingServer, website_url: e.target.value })
                          }
                          className="rounded-lg bg-[#08090D] border border-white/[0.1] px-3 py-2 text-xs text-white"
                        />
                        <input
                          type="url"
                          required
                          placeholder="Discord (https://)"
                          value={editingServer.discord_url || ''}
                          onChange={(e) =>
                            setEditingServer({ ...editingServer, discord_url: e.target.value })
                          }
                          className="rounded-lg bg-[#08090D] border border-white/[0.1] px-3 py-2 text-xs text-white"
                        />
                      </div>
                      <div className="flex items-center gap-4 text-xs text-[#D1CCC2]">
                        <label className="inline-flex items-center gap-2 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={Boolean(editingServer.is_featured)}
                            onChange={(e) =>
                              setEditingServer({ ...editingServer, is_featured: e.target.checked })
                            }
                          />
                          <span>Öne Çıkan</span>
                        </label>
                        <label className="inline-flex items-center gap-2 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={Boolean(editingServer.is_sponsored)}
                            onChange={(e) =>
                              setEditingServer({ ...editingServer, is_sponsored: e.target.checked })
                            }
                          />
                          <span>Sponsorlu</span>
                        </label>
                      </div>
                      <div className="flex justify-end gap-2 pt-2">
                        <button
                          type="button"
                          onClick={() => setEditingServer(null)}
                          className="px-4 py-2 rounded-lg bg-[#161A24] text-xs text-[#D1CCC2] cursor-pointer"
                        >
                          İptal
                        </button>
                        <button
                          type="submit"
                          className="px-5 py-2 rounded-lg bg-[#D4AF37] text-[#08090D] text-xs font-semibold cursor-pointer"
                        >
                          Kaydet
                        </button>
                      </div>
                    </form>
                  </div>
                )}
              </div>
            )}

            {/* TAB 4: CATEGORIES */}
            {tab === 'categories' && (
              <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
                <form
                  onSubmit={handleAddCategory}
                  className="rounded-xl bg-[#101218] border border-white/[0.08] p-5 space-y-4 h-fit"
                >
                  <h3 className="font-display text-base font-bold text-[#F5F2EB]">
                    Yeni Kategori Ekle
                  </h3>
                  <input
                    type="text"
                    required
                    value={catName}
                    onChange={(e) => setCatName(e.target.value)}
                    placeholder="Kategori Adı (örn: Wslik)"
                    className="w-full rounded-lg bg-[#08090D] border border-white/[0.1] px-3 py-2 text-xs text-white"
                  />
                  <textarea
                    rows={3}
                    value={catDesc}
                    onChange={(e) => setCatDesc(e.target.value)}
                    placeholder="Kategori açıklaması"
                    className="w-full rounded-lg bg-[#08090D] border border-white/[0.1] px-3 py-2 text-xs text-white"
                  />
                  <button
                    type="submit"
                    className="w-full py-2.5 rounded-lg bg-[#D4AF37] text-[#08090D] text-xs font-semibold cursor-pointer"
                  >
                    Kategori Oluştur
                  </button>
                </form>

                <div className="lg:col-span-2 rounded-xl bg-[#101218] border border-white/[0.08] divide-y divide-white/[0.06]">
                  {categories.map((c) => (
                    <div key={c.id} className="p-4 flex items-center justify-between gap-4">
                      <div>
                        <div className="font-semibold text-sm text-[#F5F2EB]">
                          {c.name}{' '}
                          <span className="font-mono-tabular text-xs text-[#9A958C]">
                            ({c.server_count ?? 0} sunucu)
                          </span>
                        </div>
                        <p className="text-xs text-[#9A958C] mt-0.5">{c.description}</p>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleDeleteCategory(c.id)}
                        className="p-2 rounded-lg text-rose-400 hover:bg-rose-500/10 cursor-pointer"
                        title="Sil"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* TAB 5: ADVERTISING PACKAGES & BANNERS */}
            {tab === 'ads' && (
              <div className="space-y-8">
                {/* Editable Packages */}
                <div>
                  <h2 className="font-display text-lg font-bold text-[#F5F2EB] mb-4">
                    Reklam Paketleri ve Fiyat Yönetimi
                  </h2>
                  <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
                    {packages.map((pkg) => (
                      <div
                        key={pkg.id}
                        className="rounded-xl bg-[#101218] border border-white/[0.08] p-5 space-y-3"
                      >
                        <div className="flex items-center justify-between">
                          <h3 className="font-display text-base font-bold text-[#F5F2EB]">
                            {pkg.name}
                          </h3>
                          <span className="text-xs font-mono-tabular text-[#9A958C]">
                            {pkg.duration_days} Gün
                          </span>
                        </div>
                        <div className="font-mono-tabular text-2xl font-bold text-[#E8C966]">
                          {formatTL(pkg.price_tl)}
                        </div>
                        <p className="text-xs text-[#9A958C] line-clamp-2">{pkg.description}</p>
                        <button
                          type="button"
                          onClick={() => setEditingPkg({ ...pkg })}
                          className="w-full py-2 rounded-lg bg-[#161A24] border border-white/[0.1] text-xs font-medium text-[#E8E6E1] hover:border-[#D4AF37] cursor-pointer"
                        >
                          Fiyat / Özellik Düzenle
                        </button>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Package Price Editor Modal */}
                {editingPkg && (
                  <div className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4">
                    <form
                      onSubmit={handleSavePackage}
                      className="max-w-md w-full rounded-xl bg-[#101218] border border-white/[0.12] p-6 space-y-4"
                    >
                      <h3 className="font-display text-lg font-bold text-[#F5F2EB]">
                        Paket Düzenle: {editingPkg.name}
                      </h3>
                      <div>
                        <label className="block text-xs text-[#9A958C] mb-1">Paket Adı</label>
                        <input
                          type="text"
                          required
                          value={editingPkg.name}
                          onChange={(e) => setEditingPkg({ ...editingPkg, name: e.target.value })}
                          className="w-full rounded-lg bg-[#08090D] border border-white/[0.1] px-3 py-2 text-xs text-white"
                        />
                      </div>
                      <div className="grid grid-cols-2 gap-3">
                        <div>
                          <label className="block text-xs text-[#9A958C] mb-1">Fiyat (TL)</label>
                          <input
                            type="number"
                            min={0}
                            required
                            value={editingPkg.price_tl}
                            onChange={(e) =>
                              setEditingPkg({ ...editingPkg, price_tl: Number(e.target.value) })
                            }
                            className="w-full rounded-lg bg-[#08090D] border border-white/[0.1] px-3 py-2 text-xs font-mono-tabular text-white"
                          />
                        </div>
                        <div>
                          <label className="block text-xs text-[#9A958C] mb-1">Süre (Gün)</label>
                          <input
                            type="number"
                            min={1}
                            required
                            value={editingPkg.duration_days}
                            onChange={(e) =>
                              setEditingPkg({
                                ...editingPkg,
                                duration_days: Number(e.target.value),
                              })
                            }
                            className="w-full rounded-lg bg-[#08090D] border border-white/[0.1] px-3 py-2 text-xs font-mono-tabular text-white"
                          />
                        </div>
                      </div>
                      <div>
                        <label className="block text-xs text-[#9A958C] mb-1">Açıklama</label>
                        <textarea
                          rows={3}
                          value={editingPkg.description}
                          onChange={(e) =>
                            setEditingPkg({ ...editingPkg, description: e.target.value })
                          }
                          className="w-full rounded-lg bg-[#08090D] border border-white/[0.1] px-3 py-2 text-xs text-white"
                        />
                      </div>
                      <div className="flex justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => setEditingPkg(null)}
                          className="px-4 py-2 rounded-lg bg-[#161A24] text-xs text-[#D1CCC2] cursor-pointer"
                        >
                          İptal
                        </button>
                        <button
                          type="submit"
                          className="px-5 py-2 rounded-lg bg-[#D4AF37] text-[#08090D] text-xs font-semibold cursor-pointer"
                        >
                          Güncelle
                        </button>
                      </div>
                    </form>
                  </div>
                )}

                {/* Campaigns & Banners Management */}
                <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
                  <form
                    onSubmit={handleCreateBanner}
                    className="rounded-xl bg-[#101218] border border-white/[0.08] p-5 space-y-3 h-fit"
                  >
                    <h3 className="font-display text-base font-bold text-[#F5F2EB]">
                      Yeni Reklam Afişi Yayınla
                    </h3>
                    <select
                      value={bannerPkgId}
                      onChange={(e) => setBannerPkgId(e.target.value)}
                      className="w-full rounded-lg bg-[#08090D] border border-white/[0.1] px-3 py-2 text-xs text-white"
                    >
                      {packages.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name}
                        </option>
                      ))}
                    </select>
                    <input
                      type="text"
                      required
                      value={bannerServerName}
                      onChange={(e) => setBannerServerName(e.target.value)}
                      placeholder="Sunucu Adı"
                      className="w-full rounded-lg bg-[#08090D] border border-white/[0.1] px-3 py-2 text-xs text-white"
                    />
                    <input
                      type="text"
                      required
                      value={bannerTitle}
                      onChange={(e) => setBannerTitle(e.target.value)}
                      placeholder="Afiş Başlığı"
                      className="w-full rounded-lg bg-[#08090D] border border-white/[0.1] px-3 py-2 text-xs text-white"
                    />
                    <input
                      type="text"
                      value={bannerSubtitle}
                      onChange={(e) => setBannerSubtitle(e.target.value)}
                      placeholder="Alt Açıklama"
                      className="w-full rounded-lg bg-[#08090D] border border-white/[0.1] px-3 py-2 text-xs text-white"
                    />
                    <input
                      type="text"
                      value={bannerImage}
                      onChange={(e) => setBannerImage(e.target.value)}
                      placeholder="Görsel URL"
                      className="w-full rounded-lg bg-[#08090D] border border-white/[0.1] px-3 py-2 text-xs text-white"
                    />
                    <input
                      type="text"
                      value={bannerTargetUrl}
                      onChange={(e) => setBannerTargetUrl(e.target.value)}
                      placeholder="Hedef URL (/sunucular/... veya https://...)"
                      className="w-full rounded-lg bg-[#08090D] border border-white/[0.1] px-3 py-2 text-xs text-white"
                    />
                    <button
                      type="submit"
                      className="w-full py-2.5 rounded-lg bg-[#D4AF37] text-[#08090D] text-xs font-semibold cursor-pointer"
                    >
                      Afişi Yayınla
                    </button>
                  </form>

                  <div className="lg:col-span-2 rounded-xl bg-[#101218] border border-white/[0.08] overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-[#0B0D13] text-[#9A958C]">
                        <tr>
                          <th className="px-4 py-3 font-medium">Kampanya</th>
                          <th className="px-4 py-3 font-medium">Paket</th>
                          <th className="px-4 py-3 font-medium">Gösterim / Tık</th>
                          <th className="px-4 py-3 font-medium">Durum</th>
                          <th className="px-4 py-3 font-medium text-right">İşlem</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-white/[0.05]">
                        {campaigns.map((c) => (
                          <tr key={c.id}>
                            <td className="px-4 py-3">
                              <div className="font-medium text-[#F5F2EB]">{c.server_name}</div>
                              <div className="text-[11px] text-[#7D786F] truncate max-w-xs">
                                {c.banner_title}
                              </div>
                            </td>
                            <td className="px-4 py-3 text-[#D1CCC2]">{c.package_name}</td>
                            <td className="px-4 py-3 font-mono-tabular text-[#D1CCC2]">
                              {c.impressions ?? 0} / {c.clicks ?? 0}
                            </td>
                            <td className="px-4 py-3 text-[#E8C966]">{c.status}</td>
                            <td className="px-4 py-3 text-right space-x-2">
                              {c.status !== 'active' ? (
                                <button
                                  type="button"
                                  onClick={() => handleCampaignStatus(c.id, 'active')}
                                  className="text-emerald-400 hover:underline cursor-pointer"
                                >
                                  Aktifleştir
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => handleCampaignStatus(c.id, 'paused')}
                                  className="text-amber-400 hover:underline cursor-pointer"
                                >
                                  Duraklat
                                </button>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>
            )}

            {/* TAB 6: MANUAL PAYMENTS */}
            {tab === 'payments' && (
              <div className="rounded-xl bg-[#101218] border border-white/[0.08] overflow-x-auto">
                {payments.length === 0 ? (
                  <div className="p-10 text-center text-sm text-[#9A958C]">
                    Henüz manuel ödeme kaydı bulunmuyor.
                  </div>
                ) : (
                  <table className="w-full text-left text-xs">
                    <thead className="bg-[#0B0D13] text-[#9A958C]">
                      <tr>
                        <th className="px-4 py-3 font-medium">Kullanıcı / Sunucu</th>
                        <th className="px-4 py-3 font-medium">Paket & Tutar</th>
                        <th className="px-4 py-3 font-medium">Gönderici & Referans</th>
                        <th className="px-4 py-3 font-medium">Durum</th>
                        <th className="px-4 py-3 font-medium text-right">Onay</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/[0.05]">
                      {payments.map((p) => (
                        <tr key={p.id}>
                          <td className="px-4 py-3">
                            <div className="font-medium text-[#F5F2EB]">{p.server_name}</div>
                            <div className="text-[11px] text-[#7D786F]">
                              @{p.username} · {p.user_email}
                            </div>
                          </td>
                          <td className="px-4 py-3">
                            <div className="text-[#D1CCC2]">{p.package_name}</div>
                            <div className="font-mono-tabular text-[#E8C966]">
                              {formatTL(p.amount_tl)}
                            </div>
                          </td>
                          <td className="px-4 py-3">
                            <div className="text-[#D1CCC2]">{p.sender_name}</div>
                            <div className="font-mono-tabular text-[11px] text-[#9A958C]">
                              {p.reference_code}
                            </div>
                          </td>
                          <td className="px-4 py-3">
                            <span
                              className={
                                p.status === 'approved'
                                  ? 'text-emerald-400'
                                  : p.status === 'rejected'
                                    ? 'text-rose-400'
                                    : 'text-[#E8C966]'
                              }
                            >
                              {p.status === 'pending'
                                ? 'Onay Bekliyor'
                                : p.status === 'approved'
                                  ? 'Onaylandı'
                                  : 'Reddedildi'}
                            </span>
                          </td>
                          <td className="px-4 py-3 text-right space-x-2">
                            {p.status === 'pending' && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => handleVerifyPayment(p.id, 'approve')}
                                  className="px-3 py-1.5 rounded bg-emerald-600 text-white font-semibold cursor-pointer"
                                >
                                  Ödemeyi Onayla
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleVerifyPayment(p.id, 'reject')}
                                  className="px-3 py-1.5 rounded bg-rose-700 text-white font-semibold cursor-pointer"
                                >
                                  Reddet
                                </button>
                              </>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            )}

            {/* TAB 7: USERS, ANNOUNCEMENTS & CONTACT MESSAGES */}
            {tab === 'community' && (
              <div className="space-y-8">
                {/* Users Table */}
                <div className="rounded-xl bg-[#101218] border border-white/[0.08] overflow-x-auto">
                  <div className="px-5 py-4 border-b border-white/[0.06]">
                    <h3 className="font-display text-base font-bold text-[#F5F2EB]">
                      Kayıtlı Kullanıcılar ({users.length})
                    </h3>
                  </div>
                  <table className="w-full text-left text-xs">
                    <thead className="bg-[#0B0D13] text-[#9A958C]">
                      <tr>
                        <th className="px-4 py-3 font-medium">Kullanıcı</th>
                        <th className="px-4 py-3 font-medium">Rol</th>
                        <th className="px-4 py-3 font-medium">Durum</th>
                        <th className="px-4 py-3 font-medium">Kayıt Tarihi</th>
                        <th className="px-4 py-3 font-medium text-right">İşlem</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/[0.05]">
                      {users.map((u) => (
                        <tr key={u.id}>
                          <td className="px-4 py-3">
                            <div className="font-medium text-[#F5F2EB]">{u.full_name}</div>
                            <div className="text-[11px] text-[#7D786F]">
                              @{u.username} · {u.email}
                            </div>
                          </td>
                          <td className="px-4 py-3 text-[#E8C966]">
                            {u.role === 'admin' ? 'Yönetici' : 'Üye'}
                          </td>
                          <td className="px-4 py-3">
                            <span
                              className={
                                u.status === 'active' ? 'text-emerald-400' : 'text-rose-400'
                              }
                            >
                              {u.status === 'active' ? 'Aktif' : 'Askıda'}
                            </span>
                          </td>
                          <td className="px-4 py-3 font-mono-tabular text-[#9A958C]">
                            {formatDateTimeTr(u.created_at)}
                          </td>
                          <td className="px-4 py-3 text-right space-x-2">
                            {String(u.id) !== String(user.id) && (
                              <>
                                <button
                                  type="button"
                                  onClick={() =>
                                    handleToggleUser(u, {
                                      role: u.role === 'admin' ? 'user' : 'admin',
                                    })
                                  }
                                  className="text-[#E8C966] hover:underline cursor-pointer"
                                >
                                  {u.role === 'admin' ? 'Üye Yap' : 'Yönetici Yap'}
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    handleToggleUser(u, {
                                      status: u.status === 'active' ? 'suspended' : 'active',
                                    })
                                  }
                                  className="text-rose-400 hover:underline cursor-pointer"
                                >
                                  {u.status === 'active' ? 'Askıya Al' : 'Aktifleştir'}
                                </button>
                              </>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                {/* Announcements */}
                <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
                  <form
                    onSubmit={handleAddAnnouncement}
                    className="rounded-xl bg-[#101218] border border-white/[0.08] p-5 space-y-3 h-fit"
                  >
                    <h3 className="font-display text-base font-bold text-[#F5F2EB]">
                      Yeni Duyuru Yayınla
                    </h3>
                    <input
                      type="text"
                      required
                      value={annTitle}
                      onChange={(e) => setAnnTitle(e.target.value)}
                      placeholder="Duyuru Başlığı"
                      className="w-full rounded-lg bg-[#08090D] border border-white/[0.1] px-3 py-2 text-xs text-white"
                    />
                    <input
                      type="text"
                      value={annCategory}
                      onChange={(e) => setAnnCategory(e.target.value)}
                      placeholder="Kategori (Duyuru / Güncelleme)"
                      className="w-full rounded-lg bg-[#08090D] border border-white/[0.1] px-3 py-2 text-xs text-white"
                    />
                    <textarea
                      required
                      rows={3}
                      value={annSummary}
                      onChange={(e) => setAnnSummary(e.target.value)}
                      placeholder="Duyuru metni"
                      className="w-full rounded-lg bg-[#08090D] border border-white/[0.1] px-3 py-2 text-xs text-white"
                    />
                    <button
                      type="submit"
                      className="w-full py-2.5 rounded-lg bg-[#D4AF37] text-[#08090D] text-xs font-semibold cursor-pointer"
                    >
                      Duyuruyu Yayınla
                    </button>
                  </form>

                  <div className="lg:col-span-2 rounded-xl bg-[#101218] border border-white/[0.08] divide-y divide-white/[0.06]">
                    {announcements.map((a) => (
                      <div key={a.id} className="p-4 flex items-start justify-between gap-4">
                        <div>
                          <div className="text-xs text-[#E8C966]">{a.category}</div>
                          <div className="font-semibold text-sm text-[#F5F2EB]">{a.title}</div>
                          <p className="text-xs text-[#9A958C] mt-1">{a.summary}</p>
                        </div>
                        <button
                          type="button"
                          onClick={async () => {
                            await apiRequest(`/api/admin/announcements/${a.id}`, {
                              method: 'DELETE',
                            });
                            await loadAllAdminData();
                          }}
                          className="p-2 text-rose-400 hover:bg-rose-500/10 rounded cursor-pointer"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Contact Messages */}
                {contactMessages.length > 0 && (
                  <div className="rounded-xl bg-[#101218] border border-white/[0.08] p-5 space-y-3">
                    <h3 className="font-display text-base font-bold text-[#F5F2EB]">
                      Gelen İletişim Mesajları
                    </h3>
                    <div className="divide-y divide-white/[0.06]">
                      {contactMessages.map((m) => (
                        <div key={m.id} className="py-3 text-xs space-y-1">
                          <div className="flex justify-between text-[#E8E6E1] font-medium">
                            <span>
                              {m.name} ({m.email}) — {m.subject}
                            </span>
                            <span className="font-mono-tabular text-[#7D786F]">
                              {formatDateTimeTr(m.created_at)}
                            </span>
                          </div>
                          <p className="text-[#9A958C]">{m.message}</p>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* TAB 8: SUNUCU KEŞİF MERKEZİ */}
            {tab === 'discovery' && (
              <DiscoveryCenterTab
                onPublishedServer={loadAllAdminData}
                onBadgeCountChange={setDiscoveryBadgeCount}
              />
            )}
          </>
        )}
      </div>
    </div>
  );
}
