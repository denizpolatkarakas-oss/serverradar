import {
  BarChart3,
  Building2,
  CheckCircle2,
  ClipboardCheck,
  Compass,
  CreditCard,
  Database,
  FolderTree,
  Headset,
  ImagePlus,
  LayoutGrid,
  LogOut,
  Megaphone,
  Monitor,
  Package,
  PauseCircle,
  PlayCircle,
  Plus,
  Server,
  ShieldAlert,
  Smartphone,
  Trash2,
  Users,
  X,
  XCircle,
} from 'lucide-react';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { AdminSupportTab } from '../components/AdminSupportTab.tsx';
import { AnalyticsCharts } from '../components/AnalyticsCharts.tsx';
import { DiscoveryCenterTab } from '../components/DiscoveryCenterTab.tsx';
import { ResilientImage } from '../components/ResilientImage.tsx';
import {
  AD_SLOT_CONFIGS,
  HOME_SLIDER_SLOT_CONFIGS,
  HOME_SLIDER_SLOT_KEYS,
  UNIFIED_PLACEMENT_ORDER,
} from '../config/adSlots.ts';
import { useAuth } from '../context/AuthContext.tsx';
import { useRouter } from '../context/RouterContext.tsx';
import {
  apiRequest,
  apiUploadFile,
  ARTWORK_PRESETS,
  formatDateTimeTr,
  formatDateTr,
  formatTL,
  fromIstanbulDateTimeLocal,
  getStatusLabel,
  toIstanbulDateTimeLocal,
} from '../lib/api.ts';
import type {
  AdPlacement,
  AdvertisingCampaign,
  AdvertisingPackage,
  AnalyticsOverview,
  Announcement,
  BankSettings,
  Category,
  EntityId,
  PaymentRecord,
  PlatformStats,
  ServerItem,
  ServerSubmission,
  SupportOverviewStats,
  UserProfile,
} from '../types/index.ts';

type AdminTab =
  | 'analytics'
  | 'discovery'
  | 'support'
  | 'submissions'
  | 'servers'
  | 'categories'
  | 'campaigns'
  | 'payments'
  | 'placements'
  | 'bank'
  | 'packages'
  | 'community';

export function AdminDashboardPage() {
  const { user, loading: authLoading, logout, bootstrapStatus } = useAuth();
  const { navigate, setSeoMeta } = useRouter();
  const [tab, setTab] = useState<AdminTab>('analytics');
  const [loading, setLoading] = useState(true);
  const [actionMsg, setActionMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [discoveryBadgeCount, setDiscoveryBadgeCount] = useState(0);
  const [supportOverview, setSupportOverview] = useState<SupportOverviewStats>({
    waitingCount: 0,
    humanCount: 0,
    aiCount: 0,
    closedCount: 0,
    unreadTotal: 0,
  });

  const [analytics, setAnalytics] = useState<AnalyticsOverview | null>(null);
  const [stats, setStats] = useState<PlatformStats | null>(null);
  const [submissions, setSubmissions] = useState<ServerSubmission[]>([]);
  const [servers, setServers] = useState<ServerItem[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [packages, setPackages] = useState<AdvertisingPackage[]>([]);
  const [campaigns, setCampaigns] = useState<AdvertisingCampaign[]>([]);
  const [payments, setPayments] = useState<PaymentRecord[]>([]);
  const [placements, setPlacements] = useState<AdPlacement[]>([]);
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
  const [pkgFeaturesText, setPkgFeaturesText] = useState('');

  // New Banner form state
  const [bannerPkgId, setBannerPkgId] = useState<EntityId>('');
  const [bannerServerName, setBannerServerName] = useState('');
  const [bannerTitle, setBannerTitle] = useState('');
  const [bannerSubtitle, setBannerSubtitle] = useState('');
  const [bannerImage, setBannerImage] = useState(ARTWORK_PRESETS[5].url);
  const [bannerImageAssetId, setBannerImageAssetId] = useState<number | null>(null);
  const [bannerUploading, setBannerUploading] = useState(false);
  const [bannerDeviceTarget, setBannerDeviceTarget] = useState<'all' | 'desktop' | 'mobile'>('all');
  const [bannerTargetUrl, setBannerTargetUrl] = useState('/sunucular');

  // Payments filter & in-app rejection modal
  const [paymentFilter, setPaymentFilter] = useState<'all' | 'pending' | 'approved' | 'rejected' | 'cancelled'>('all');
  const [rejectModal, setRejectModal] = useState<{
    type: 'payment' | 'campaign';
    id: EntityId;
    title: string;
    reason: string;
  } | null>(null);

  // Bank & IBAN form state
  const [bankForm, setBankForm] = useState<Pick<
    BankSettings,
    'bank_name' | 'account_holder' | 'iban' | 'payment_description' | 'instructions'
  >>({
    bank_name: '',
    account_holder: '',
    iban: '',
    payment_description: '',
    instructions: '',
  });
  const [bankSaving, setBankSaving] = useState(false);

  // Placement saving / upload state
  const [placementSavingKey, setPlacementSavingKey] = useState<string | null>(null);
  const [placementUploadingKey, setPlacementUploadingKey] = useState<string | null>(null);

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
        bankRes,
        placementsRes,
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
        apiRequest<{ settings: BankSettings }>('/api/admin/bank-settings'),
        apiRequest<{ placements: AdPlacement[] }>('/api/admin/placements'),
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
      setPlacements(placementsRes.placements);
      if (bankRes.settings) {
        setBankForm({
          bank_name: bankRes.settings.bank_name || '',
          account_holder: bankRes.settings.account_holder || '',
          iban: bankRes.settings.iban || '',
          payment_description: bankRes.settings.payment_description || '',
          instructions: bankRes.settings.instructions || '',
        });
      }
      setUsers(usrRes.users);
      setAnnouncements(annRes.announcements);
      setContactMessages(msgRes.messages);
      if (pkgRes.packages.length > 0) {
        setBannerPkgId((prev) => prev || pkgRes.packages[pkgRes.packages.length - 1].id);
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

      // Load live support badge counts non-blockingly
      apiRequest<{ overview: SupportOverviewStats }>('/api/admin/support/overview')
        .then((res) => {
          if (res.overview) {
            setSupportOverview(res.overview);
          }
        })
        .catch(() => {
          // ignore if support schema is not yet initialized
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

  useEffect(() => {
    if (!user || user.role !== 'admin' || tab === 'support') return;

    const refreshSupportBadge = () => {
      if (typeof document !== 'undefined' && document.hidden) return;
      apiRequest<{ overview: SupportOverviewStats }>('/api/admin/support/overview')
        .then((res) => {
          if (res.overview) {
            setSupportOverview(res.overview);
          }
        })
        .catch(() => {
          // ignore transient badge poll errors
        });
    };

    const intervalId = window.setInterval(refreshSupportBadge, 10000);
    const onVisibilityChange = () => {
      if (typeof document !== 'undefined' && !document.hidden) {
        refreshSupportBadge();
      }
    };
    document.addEventListener('visibilitychange', onVisibilityChange);

    return () => {
      window.clearInterval(intervalId);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [user, tab]);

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
      const normalizedOpening =
        fromIstanbulDateTimeLocal(editingServer.opening_date || '') || editingServer.opening_date;
      const payload = {
        ...editingServer,
        opening_date: normalizedOpening,
      };
      if (editingServer.id) {
        await apiRequest(`/api/admin/servers/${editingServer.id}`, {
          method: 'PUT',
          body: JSON.stringify(payload),
        });
        notify('ok', 'Sunucu bilgileri güncellendi.');
      } else {
        await apiRequest('/api/admin/servers', {
          method: 'POST',
          body: JSON.stringify(payload),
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
      const features = pkgFeaturesText
        .split('\n')
        .map((line) => line.trim())
        .filter(Boolean);
      await apiRequest(`/api/admin/packages/${editingPkg.id}`, {
        method: 'PUT',
        body: JSON.stringify({
          name: editingPkg.name,
          price_tl: editingPkg.price_tl,
          duration_days: 7,
          description: editingPkg.description,
          features: features.length > 0 ? features : editingPkg.features,
          is_active: editingPkg.is_active,
        }),
      });
      setEditingPkg(null);
      notify('ok', 'Reklam paketi (7 günlük sabit süre) güncellendi.');
      await loadAllAdminData();
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Paket güncellenemedi.');
    }
  };

  const handleTogglePackageActive = async (pkg: AdvertisingPackage) => {
    try {
      await apiRequest(`/api/admin/packages/${pkg.id}`, {
        method: 'PUT',
        body: JSON.stringify({ is_active: !pkg.is_active, duration_days: 7 }),
      });
      notify('ok', `${pkg.name} ${!pkg.is_active ? 'aktif hale getirildi' : 'pasife alındı'}.`);
      await loadAllAdminData();
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Paket durumu değiştirilemedi.');
    }
  };

  const handleAdminBannerUpload = async (file: File | null) => {
    if (!file) return;
    setBannerUploading(true);
    try {
      const res = await apiUploadFile<{ asset: { id: number; url: string } }>(
        '/api/admin/ad-uploads',
        file
      );
      setBannerImage(res.asset.url);
      setBannerImageAssetId(res.asset.id);
      notify('ok', 'Afiş görseli yüklendi.');
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Afiş görseli yüklenemedi.');
    } finally {
      setBannerUploading(false);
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
          image_asset_id: bannerImageAssetId,
          device_target: bannerDeviceTarget,
          target_url: bannerTargetUrl,
          status: 'active',
        }),
      });
      setBannerServerName('');
      setBannerTitle('');
      setBannerSubtitle('');
      setBannerImageAssetId(null);
      notify('ok', 'Yeni 7 günlük reklam kampanyası yayına alındı.');
      await loadAllAdminData();
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Afiş eklenemedi.');
    }
  };

  const handleReviewCampaign = async (
    id: EntityId,
    action: 'approve' | 'reject' | 'pause' | 'activate',
    reason?: string
  ) => {
    try {
      const res = await apiRequest<{ message: string }>(`/api/admin/campaigns/${id}/review`, {
        method: 'POST',
        body: JSON.stringify({ action, reason }),
      });
      notify('ok', res.message);
      await loadAllAdminData();
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Kampanya güncellenemedi.');
    }
  };

  const handleVerifyPayment = async (
    id: EntityId,
    action: 'approve' | 'reject' | 'cancel',
    rejectionReason?: string
  ) => {
    try {
      const res = await apiRequest<{ message: string }>(`/api/admin/payments/${id}/verify`, {
        method: 'POST',
        body: JSON.stringify({ action, rejection_reason: rejectionReason }),
      });
      notify('ok', res.message);
      await loadAllAdminData();
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Ödeme güncellenemedi.');
    }
  };

  const handleSubmitRejectModal = async (e: FormEvent) => {
    e.preventDefault();
    if (!rejectModal) return;
    const modal = rejectModal;
    setRejectModal(null);
    if (modal.type === 'payment') {
      await handleVerifyPayment(modal.id, 'reject', modal.reason.trim() || 'Ödeme doğrulanamadı.');
    } else {
      await handleReviewCampaign(modal.id, 'reject', modal.reason.trim() || 'Kampanya uygun görülmedi.');
    }
  };

  const handleSaveBankSettings = async (e: FormEvent) => {
    e.preventDefault();
    setBankSaving(true);
    try {
      const res = await apiRequest<{ message: string; settings: BankSettings }>('/api/admin/bank-settings', {
        method: 'PUT',
        body: JSON.stringify(bankForm),
      });
      if (res.settings) {
        setBankForm({
          bank_name: res.settings.bank_name,
          account_holder: res.settings.account_holder,
          iban: res.settings.iban,
          payment_description: res.settings.payment_description,
          instructions: res.settings.instructions,
        });
      }
      notify('ok', res.message);
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Banka ayarları kaydedilemedi.');
    } finally {
      setBankSaving(false);
    }
  };

  const updateLocalPlacement = (slotKey: string, patch: Partial<AdPlacement>) => {
    setPlacements((prev) => prev.map((p) => (p.slot_key === slotKey ? { ...p, ...patch } : p)));
  };

  const handlePlacementUpload = async (slotKey: string, file: File | null) => {
    if (!file) return;
    setPlacementUploadingKey(slotKey);
    try {
      const res = await apiUploadFile<{ asset: { id: number; url: string } }>(
        '/api/admin/ad-uploads',
        file
      );
      updateLocalPlacement(slotKey, { image_url: res.asset.url });
      notify('ok', `${slotKey} yerleşimi için görsel yüklendi. Kaydetmek için "Yerleşimi Kaydet" butonuna basın.`);
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Yerleşim görseli yüklenemedi.');
    } finally {
      setPlacementUploadingKey(null);
    }
  };

  const handleSavePlacement = async (placement: AdPlacement) => {
    setPlacementSavingKey(placement.slot_key);
    try {
      const res = await apiRequest<{ message: string; placement: AdPlacement }>(
        `/api/admin/placements/${placement.slot_key}`,
        {
          method: 'PUT',
          body: JSON.stringify({
            is_active: placement.is_active,
            campaign_id: placement.campaign_id,
            title: placement.title,
            subtitle: placement.subtitle,
            image_url: placement.image_url,
            target_url: placement.target_url,
            starts_at: placement.starts_at,
            ends_at: placement.ends_at,
            popup_cooldown_hours: placement.popup_cooldown_hours,
            status: placement.is_active ? 'active' : 'inactive',
          }),
        }
      );
      if (placement.slot_key === 'desktop_popup' || placement.slot_key === 'mobile_popup') {
        try {
          for (const key of Object.keys(window.localStorage)) {
            if (key.startsWith('sr_popup_dismissed_')) window.localStorage.removeItem(key);
          }
          for (const key of Object.keys(window.sessionStorage)) {
            if (key.startsWith('sr_popup_session_')) window.sessionStorage.removeItem(key);
          }
        } catch {
          // ignore storage errors
        }
      }
      window.dispatchEvent(new Event('serverradar:placements-updated'));
      notify('ok', res.message);
      await loadAllAdminData();
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Yerleşim kaydedilemedi.');
    } finally {
      setPlacementSavingKey(null);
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
  const supportBadgeCount = Math.max(supportOverview.waitingCount, supportOverview.unreadTotal);

  const sidebarItems: Array<{ id: AdminTab; label: string; icon: typeof BarChart3; count?: number }> = [
    { id: 'analytics', label: 'Analitik & Genel Bakış', icon: BarChart3 },
    { id: 'discovery', label: 'Sunucu Keşif Merkezi', icon: Compass, count: discoveryBadgeCount },
    { id: 'support', label: 'Canlı Destek', icon: Headset, count: supportBadgeCount },
    { id: 'submissions', label: 'Sunucu Başvuruları', icon: ClipboardCheck, count: pendingSubmissionsCount },
    { id: 'servers', label: 'Sunucular', icon: Server },
    { id: 'categories', label: 'Kategoriler', icon: FolderTree },
    { id: 'campaigns', label: 'Reklam Kampanyaları', icon: Megaphone },
    { id: 'payments', label: 'Ödeme Yönetimi', icon: CreditCard, count: pendingPaymentsCount },
    { id: 'placements', label: 'Reklam Yerleşimleri', icon: LayoutGrid },
    { id: 'bank', label: 'Banka ve IBAN Ayarları', icon: Building2 },
    { id: 'packages', label: 'Paket Yönetimi', icon: Package },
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

                {/* 8 KPI Metrics + Desktop / Mobile Split */}
                <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                  {[
                    { label: 'Günlük Ziyaretçi', val: analytics.dailyVisitors },
                    { label: 'Haftalık Ziyaretçi', val: analytics.weeklyVisitors },
                    { label: 'Aylık Ziyaretçi', val: analytics.monthlyVisitors },
                    { label: 'Toplam Sayfa Görüntüleme', val: analytics.totalPageViews },
                    { label: 'Sunucu Detay Görüntüleme', val: analytics.serverDetailViews },
                    {
                      label: 'Reklam Gösterimi (Masaüstü / Mobil)',
                      val: `${analytics.adImpressions} (${analytics.desktopAdImpressions ?? 0}M / ${analytics.mobileAdImpressions ?? 0}C)`,
                    },
                    { label: 'Reklam Tıklaması', val: analytics.adClicks },
                    { label: 'Tıklama Oranı (CTR)', val: `%${analytics.ctrPercent}` },
                  ].map((kpi) => (
                    <div
                      key={kpi.label}
                      className="rounded-xl bg-[#101218] border border-white/[0.08] p-4"
                    >
                      <div className="text-xs text-[#9A958C]">{kpi.label}</div>
                      <div className="font-mono-tabular text-xl sm:text-2xl font-bold text-[#F5F2EB] mt-1">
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
                            <th className="px-4 py-2.5 font-medium text-right">Masaüstü / Mobil</th>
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
                              <td className="px-4 py-2.5 text-right font-mono-tabular text-[#9A958C]">
                                {c.desktop_impressions ?? 0} / {c.mobile_impressions ?? 0}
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
                        opening_date: toIstanbulDateTimeLocal(Date.now() + 5 * 86400000),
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
                                  opening_date: toIstanbulDateTimeLocal(srv.opening_date),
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

            {/* TAB 5: REKLAM KAMPANYALARI V2 */}
            {tab === 'campaigns' && (
              <div className="grid grid-cols-1 xl:grid-cols-3 gap-6">
                {/* Create Admin Campaign Form */}
                <form
                  onSubmit={handleCreateBanner}
                  className="rounded-xl bg-[#101218] border border-white/[0.08] p-5 space-y-3 h-fit"
                >
                  <div className="flex items-center justify-between">
                    <h3 className="font-display text-base font-bold text-[#F5F2EB]">
                      Yeni Reklam Kampanyası Oluştur
                    </h3>
                    <span className="text-[11px] font-mono-tabular px-2 py-0.5 rounded bg-[#D4AF37]/15 text-[#E8C966]">
                      7 Gün Sabit
                    </span>
                  </div>
                  <select
                    value={bannerPkgId}
                    onChange={(e) => setBannerPkgId(e.target.value)}
                    className="w-full rounded-lg bg-[#08090D] border border-white/[0.1] px-3 py-2 text-xs text-white"
                  >
                    {packages.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} — {formatTL(p.price_tl)} (7 Gün)
                      </option>
                    ))}
                  </select>
                  <select
                    value={bannerDeviceTarget}
                    onChange={(e) =>
                      setBannerDeviceTarget(e.target.value as 'all' | 'desktop' | 'mobile')
                    }
                    className="w-full rounded-lg bg-[#08090D] border border-white/[0.1] px-3 py-2 text-xs text-white"
                  >
                    <option value="all">Hedef Cihaz: Tümü (Masaüstü + Mobil)</option>
                    <option value="desktop">Yalnızca Masaüstü</option>
                    <option value="mobile">Yalnızca Mobil</option>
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

                  <div className="space-y-2 rounded-lg bg-[#08090D] border border-white/[0.08] p-3">
                    <div className="flex items-center justify-between text-xs text-[#9A958C]">
                      <span>Afiş Görseli (JPG / PNG / WebP)</span>
                      <label className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded bg-[#161A24] border border-white/[0.1] text-[#E8C966] cursor-pointer hover:border-[#D4AF37]">
                        <ImagePlus className="w-3.5 h-3.5" />
                        <span>{bannerUploading ? 'Yükleniyor...' : 'Dosya Yükle'}</span>
                        <input
                          type="file"
                          accept=".jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp"
                          className="hidden"
                          onChange={(e) => {
                            const f = e.target.files?.[0] ?? null;
                            e.target.value = '';
                            void handleAdminBannerUpload(f);
                          }}
                        />
                      </label>
                    </div>
                    {bannerImage && (
                      <ResilientImage
                        src={bannerImage}
                        alt="Afiş önizleme"
                        useBearerAuth
                        className="w-full h-28 object-cover rounded border border-white/[0.08]"
                      />
                    )}
                    <input
                      type="text"
                      value={bannerImage}
                      onChange={(e) => {
                        setBannerImage(e.target.value);
                        setBannerImageAssetId(null);
                      }}
                      placeholder="veya Görsel URL"
                      className="w-full rounded-lg bg-[#101218] border border-white/[0.1] px-3 py-1.5 text-xs text-white"
                    />
                  </div>

                  <input
                    type="text"
                    value={bannerTargetUrl}
                    onChange={(e) => setBannerTargetUrl(e.target.value)}
                    placeholder="Hedef URL (/sunucular/... veya https://...)"
                    className="w-full rounded-lg bg-[#08090D] border border-white/[0.1] px-3 py-2 text-xs text-white"
                  />
                  <button
                    type="submit"
                    disabled={bannerUploading}
                    className="w-full py-2.5 rounded-lg bg-[#D4AF37] text-[#08090D] text-xs font-semibold cursor-pointer disabled:opacity-50"
                  >
                    7 Günlük Kampanyayı Yayınla
                  </button>
                </form>

                {/* Campaigns Management List */}
                <div className="xl:col-span-2 space-y-3">
                  {campaigns.length === 0 ? (
                    <div className="rounded-xl bg-[#101218] border border-white/[0.08] p-10 text-center text-sm text-[#9A958C]">
                      Henüz reklam kampanyası bulunmuyor.
                    </div>
                  ) : (
                    campaigns.map((c) => {
                      const imgStatus = c.image_approval_status || 'approved';
                      return (
                        <div
                          key={c.id}
                          className="rounded-xl bg-[#101218] border border-white/[0.08] p-4 flex flex-col sm:flex-row gap-4 justify-between"
                        >
                          <div className="flex flex-col sm:flex-row gap-4 min-w-0">
                            <div className="w-full sm:w-40 h-24 rounded-lg overflow-hidden bg-[#08090D] border border-white/[0.08] shrink-0">
                              <ResilientImage
                                src={c.banner_image}
                                alt={c.banner_title}
                                useBearerAuth
                                className="w-full h-full object-cover"
                              />
                            </div>
                            <div className="space-y-1.5 min-w-0">
                              <div className="flex flex-wrap items-center gap-2 text-xs">
                                <span className="font-display text-sm font-bold text-[#F5F2EB]">
                                  {c.server_name}
                                </span>
                                <span className="text-[#9A958C]">· {c.package_name}</span>
                                <span
                                  className={`px-2 py-0.5 rounded text-[11px] font-medium ${
                                    c.status === 'active'
                                      ? 'bg-emerald-500/15 text-emerald-300'
                                      : c.status === 'paused'
                                        ? 'bg-amber-500/15 text-amber-300'
                                        : c.status === 'rejected'
                                          ? 'bg-rose-500/15 text-rose-300'
                                          : c.status === 'expired'
                                            ? 'bg-zinc-500/20 text-zinc-300'
                                            : 'bg-[#D4AF37]/15 text-[#E8C966]'
                                  }`}
                                >
                                  {getStatusLabel(c.status)}
                                </span>
                                <span
                                  className={`px-2 py-0.5 rounded text-[11px] ${
                                    imgStatus === 'approved'
                                      ? 'bg-emerald-500/10 text-emerald-300'
                                      : imgStatus === 'rejected'
                                        ? 'bg-rose-500/10 text-rose-300'
                                        : 'bg-amber-500/10 text-amber-300'
                                  }`}
                                >
                                  Görsel:{' '}
                                  {imgStatus === 'approved'
                                    ? 'Onaylı'
                                    : imgStatus === 'rejected'
                                      ? 'Reddedildi'
                                      : 'İnceleniyor'}
                                </span>
                              </div>
                              <div className="text-xs font-medium text-[#D1CCC2] truncate">
                                {c.banner_title}
                              </div>
                              <div className="text-[11px] text-[#7D786F] flex flex-wrap gap-x-4 gap-y-1">
                                <span>Hedef: {c.target_url}</span>
                                <span>
                                  Cihaz:{' '}
                                  {c.device_target === 'desktop'
                                    ? 'Masaüstü'
                                    : c.device_target === 'mobile'
                                      ? 'Mobil'
                                      : 'Tümü'}
                                </span>
                                {c.starts_at && c.ends_at && (
                                  <span className="font-mono-tabular text-[#A8A298]">
                                    {formatDateTr(c.starts_at)} – {formatDateTr(c.ends_at)}
                                  </span>
                                )}
                              </div>
                              <div className="text-[11px] font-mono-tabular text-[#A8A298] flex flex-wrap gap-3">
                                <span>Gösterim: {c.impressions ?? 0}</span>
                                <span>Masaüstü: {c.desktop_impressions ?? 0}</span>
                                <span>Mobil: {c.mobile_impressions ?? 0}</span>
                                <span>Tık: {c.clicks ?? 0}</span>
                                <span className="text-[#E8C966]">CTR: %{c.ctr ?? 0}</span>
                              </div>
                              {(c.rejection_reason || c.image_rejection_reason) && (
                                <div className="text-[11px] text-rose-300">
                                  Red Nedeni: {c.rejection_reason || c.image_rejection_reason}
                                </div>
                              )}
                            </div>
                          </div>

                          <div className="flex sm:flex-col items-end justify-center gap-2 shrink-0">
                            {c.status !== 'active' && c.status !== 'rejected' && (
                              <button
                                type="button"
                                onClick={() =>
                                  handleReviewCampaign(
                                    c.id,
                                    c.status === 'paused' ? 'activate' : 'approve'
                                  )
                                }
                                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold cursor-pointer"
                              >
                                <PlayCircle className="w-3.5 h-3.5" />
                                <span>{c.status === 'paused' ? 'Aktifleştir' : 'Onayla'}</span>
                              </button>
                            )}
                            {c.status === 'active' && (
                              <button
                                type="button"
                                onClick={() => handleReviewCampaign(c.id, 'pause')}
                                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-500 text-white text-xs font-semibold cursor-pointer"
                              >
                                <PauseCircle className="w-3.5 h-3.5" />
                                <span>Duraklat</span>
                              </button>
                            )}
                            {c.status !== 'rejected' && (
                              <button
                                type="button"
                                onClick={() =>
                                  setRejectModal({
                                    type: 'campaign',
                                    id: c.id,
                                    title: `${c.server_name} Kampanyasını Reddet`,
                                    reason: '',
                                  })
                                }
                                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-rose-700 hover:bg-rose-600 text-white text-xs font-semibold cursor-pointer"
                              >
                                <XCircle className="w-3.5 h-3.5" />
                                <span>Reddet</span>
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              </div>
            )}

            {/* TAB 6: ÖDEME YÖNETİMİ V2 */}
            {tab === 'payments' && (
              <div className="space-y-4">
                <div className="flex flex-wrap gap-2">
                  {(
                    [
                      { key: 'all', label: `Tümü (${payments.length})` },
                      {
                        key: 'pending',
                        label: `Onay Bekleyen (${payments.filter((p) => p.status === 'pending').length})`,
                      },
                      {
                        key: 'approved',
                        label: `Onaylanan (${payments.filter((p) => p.status === 'approved').length})`,
                      },
                      {
                        key: 'rejected',
                        label: `Reddedilen (${payments.filter((p) => p.status === 'rejected').length})`,
                      },
                      {
                        key: 'cancelled',
                        label: `İptal (${payments.filter((p) => p.status === 'cancelled').length})`,
                      },
                    ] as const
                  ).map((f) => (
                    <button
                      key={f.key}
                      type="button"
                      onClick={() => setPaymentFilter(f.key)}
                      className={`px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer border ${
                        paymentFilter === f.key
                          ? 'bg-[#D4AF37] text-[#08090D] border-[#D4AF37] font-semibold'
                          : 'bg-[#101218] text-[#B8B2A6] border-white/[0.08] hover:border-white/[0.2]'
                      }`}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>

                <div className="rounded-xl bg-[#101218] border border-white/[0.08] overflow-x-auto">
                  {payments.filter((p) => paymentFilter === 'all' || p.status === paymentFilter)
                    .length === 0 ? (
                    <div className="p-10 text-center text-sm text-[#9A958C]">
                      Bu filtrede ödeme kaydı bulunmuyor.
                    </div>
                  ) : (
                    <table className="w-full text-left text-xs">
                      <thead className="bg-[#0B0D13] text-[#9A958C]">
                        <tr>
                          <th className="px-4 py-3 font-medium">Afiş</th>
                          <th className="px-4 py-3 font-medium">Kullanıcı / Sunucu</th>
                          <th className="px-4 py-3 font-medium">Paket & Tutar (7 Gün)</th>
                          <th className="px-4 py-3 font-medium">Gönderen</th>
                          <th className="px-4 py-3 font-medium">Durum</th>
                          <th className="px-4 py-3 font-medium text-right">İşlemler</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-white/[0.05]">
                        {payments
                          .filter((p) => paymentFilter === 'all' || p.status === paymentFilter)
                          .map((p) => {
                            const linkedCampaign = campaigns.find(
                              (c) => String(c.id) === String(p.campaign_id)
                            );
                            return (
                              <tr key={p.id} className="hover:bg-white/[0.02]">
                                <td className="px-4 py-3">
                                  {linkedCampaign?.banner_image ? (
                                    <div className="w-24 h-14 rounded overflow-hidden bg-[#08090D] border border-white/[0.08]">
                                      <ResilientImage
                                        src={linkedCampaign.banner_image}
                                        alt={linkedCampaign.server_name}
                                        useBearerAuth
                                        className="w-full h-full object-cover"
                                      />
                                    </div>
                                  ) : (
                                    <span className="text-[#7D786F]">—</span>
                                  )}
                                </td>
                                <td className="px-4 py-3">
                                  <div className="font-medium text-[#F5F2EB]">{p.server_name}</div>
                                  <div className="text-[11px] text-[#7D786F]">
                                    @{p.username} · {p.user_email}
                                  </div>
                                  <div className="text-[11px] text-[#7D786F] font-mono-tabular mt-0.5">
                                    {formatDateTimeTr(p.created_at)}
                                  </div>
                                </td>
                                <td className="px-4 py-3">
                                  <div className="text-[#D1CCC2]">{p.package_name}</div>
                                  <div className="font-mono-tabular font-semibold text-[#E8C966]">
                                    {formatTL(p.amount_tl)}
                                  </div>
                                </td>
                                <td className="px-4 py-3">
                                  <div className="text-[#D1CCC2]">{p.sender_name}</div>
                                  <div className="text-[11px] text-[#7D786F]">
                                    {p.payment_method === 'eft' ? 'EFT' : 'Banka Havalesi'}
                                  </div>
                                  {p.reference_code && (
                                    <div className="font-mono-tabular text-[11px] text-[#9A958C]">
                                      {p.reference_code}
                                    </div>
                                  )}
                                </td>
                                <td className="px-4 py-3">
                                  <span
                                    className={`font-semibold ${
                                      p.status === 'approved'
                                        ? 'text-emerald-400'
                                        : p.status === 'rejected'
                                          ? 'text-rose-400'
                                          : p.status === 'cancelled'
                                            ? 'text-zinc-400'
                                            : 'text-[#E8C966]'
                                    }`}
                                  >
                                    {getStatusLabel(p.status)}
                                  </span>
                                  {(p.rejection_reason || p.admin_note) && (
                                    <div className="text-[11px] text-[#9A958C] max-w-xs mt-1">
                                      {p.rejection_reason || p.admin_note}
                                    </div>
                                  )}
                                </td>
                                <td className="px-4 py-3 text-right">
                                  {p.status === 'pending' && (
                                    <div className="inline-flex flex-wrap justify-end gap-1.5">
                                      <button
                                        type="button"
                                        onClick={() => handleVerifyPayment(p.id, 'approve')}
                                        className="px-3 py-1.5 rounded bg-emerald-600 hover:bg-emerald-500 text-white font-semibold cursor-pointer"
                                      >
                                        Ödemeyi Onayla
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() =>
                                          setRejectModal({
                                            type: 'payment',
                                            id: p.id,
                                            title: `${p.server_name || 'Reklam'} Ödemesini Reddet`,
                                            reason: '',
                                          })
                                        }
                                        className="px-3 py-1.5 rounded bg-rose-700 hover:bg-rose-600 text-white font-semibold cursor-pointer"
                                      >
                                        Reddet
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => handleVerifyPayment(p.id, 'cancel')}
                                        className="px-2.5 py-1.5 rounded bg-[#161A24] border border-white/[0.1] text-[#D1CCC2] hover:border-white/30 cursor-pointer"
                                      >
                                        İptal
                                      </button>
                                    </div>
                                  )}
                                </td>
                              </tr>
                            );
                          })}
                      </tbody>
                    </table>
                  )}
                </div>
              </div>
            )}

            {/* TAB 7: REKLAM YERLEŞİMLERİ V2 (TEK AYARLA MASAÜSTÜ + MOBİL) */}
            {tab === 'placements' && (
              <div className="space-y-6">
                <div className="rounded-xl bg-[#101218] border border-white/[0.08] p-5 text-xs text-[#9A958C] space-y-1.5">
                  <div className="font-semibold text-[#F5F2EB]">
                    Birleşik Reklam Yerleşimi Yönetimi (Masaüstü + Mobil Tek Ayar)
                  </div>
                  <p>
                    Her reklam alanını buradan bir kez düzenleyip görsel yüklemeniz yeterlidir.
                    Yaptığınız ayarlar hem masaüstü hem de mobil cihazlarda ekrana uygun biçimde
                    otomatik olarak yayınlanır; mevcut tüm verileriniz korunur.
                  </p>
                </div>

                <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                  {UNIFIED_PLACEMENT_ORDER.map((unifiedKey) => {
                    const slot = placements.find((p) => p.slot_key === unifiedKey);
                    if (!slot) return null;
                    const cfg = AD_SLOT_CONFIGS[unifiedKey];
                    const isPopup = unifiedKey === 'desktop_popup';
                    return (
                      <div
                        key={slot.slot_key}
                        className="rounded-xl bg-[#101218] border border-white/[0.08] p-5 space-y-4"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-white/[0.06]">
                          <div className="flex items-center gap-2.5">
                            <div className="flex items-center gap-1 text-[#E8C966]">
                              <Monitor className="w-4 h-4" />
                              <Smartphone className="w-3.5 h-3.5 text-emerald-400" />
                            </div>
                            <div>
                              <div className="font-display text-sm font-bold text-[#F5F2EB]">
                                {cfg.label}
                              </div>
                              <div className="font-mono-tabular text-[11px] text-[#7D786F]">
                                Masaüstü + Mobil · {cfg.recommendedSizeText}
                              </div>
                            </div>
                          </div>

                          <label className="inline-flex items-center gap-2 text-xs cursor-pointer">
                            <input
                              type="checkbox"
                              checked={slot.is_active}
                              onChange={(e) =>
                                updateLocalPlacement(slot.slot_key, { is_active: e.target.checked })
                              }
                            />
                            <span
                              className={
                                slot.is_active ? 'text-emerald-400 font-semibold' : 'text-[#9A958C]'
                              }
                            >
                              {slot.is_active ? 'Aktif' : 'Pasif'}
                            </span>
                          </label>
                        </div>

                        <p className="text-[11px] text-[#9A958C]">{cfg.description}</p>

                        <div>
                          <label className="block text-[11px] text-[#9A958C] mb-1">
                            Bağlı Onaylı Kampanya (Opsiyonel)
                          </label>
                          <select
                            value={slot.campaign_id ?? ''}
                            onChange={(e) => {
                              const cid = e.target.value ? Number(e.target.value) : null;
                              const cmp = campaigns.find((c) => Number(c.id) === cid);
                              updateLocalPlacement(
                                slot.slot_key,
                                cmp
                                  ? {
                                      campaign_id: cid,
                                      title: slot.title || cmp.banner_title,
                                      subtitle: slot.subtitle || cmp.banner_subtitle,
                                      image_url: slot.image_url || cmp.banner_image,
                                      target_url: slot.target_url || cmp.target_url,
                                      starts_at: slot.starts_at || cmp.starts_at,
                                      ends_at: slot.ends_at || cmp.ends_at,
                                    }
                                  : { campaign_id: null }
                              );
                            }}
                            className="w-full rounded-lg bg-[#08090D] border border-white/[0.1] px-3 py-2 text-xs text-white"
                          >
                            <option value="">Bağımsız Manuel Yerleşim</option>
                            {campaigns
                              .filter(
                                (c) =>
                                  c.status === 'active' || Number(c.id) === Number(slot.campaign_id)
                              )
                              .map((c) => (
                                <option key={c.id} value={c.id}>
                                  {c.server_name} — {c.banner_title} ({c.status})
                                </option>
                              ))}
                          </select>
                        </div>

                        <div className="space-y-2">
                          <div className="flex items-center justify-between text-[11px] text-[#9A958C]">
                            <span>Yerleşim Görseli (Masaüstü & Mobil)</span>
                            <label className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded bg-[#161A24] border border-white/[0.1] text-[#E8C966] cursor-pointer hover:border-[#D4AF37]">
                              <ImagePlus className="w-3.5 h-3.5" />
                              <span>
                                {placementUploadingKey === slot.slot_key
                                  ? 'Yükleniyor...'
                                  : 'Görsel Yükle'}
                              </span>
                              <input
                                type="file"
                                accept=".jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp"
                                className="hidden"
                                onChange={(e) => {
                                  const f = e.target.files?.[0] ?? null;
                                  e.target.value = '';
                                  void handlePlacementUpload(slot.slot_key, f);
                                }}
                              />
                            </label>
                          </div>
                          {slot.image_url && (
                            <div className="w-full h-32 rounded-lg border border-white/[0.08] bg-[#0B0D13] overflow-hidden p-1.5">
                              <ResilientImage
                                src={slot.image_url}
                                alt={cfg.label}
                                useBearerAuth
                                className="w-full h-full object-contain"
                              />
                            </div>
                          )}
                          <input
                            type="text"
                            value={slot.image_url}
                            onChange={(e) =>
                              updateLocalPlacement(slot.slot_key, { image_url: e.target.value })
                            }
                            placeholder="Görsel URL veya yüklenen yol"
                            className="w-full rounded-lg bg-[#08090D] border border-white/[0.1] px-3 py-1.5 text-xs text-white"
                          />
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                          <input
                            type="text"
                            value={slot.title}
                            onChange={(e) =>
                              updateLocalPlacement(slot.slot_key, { title: e.target.value })
                            }
                            placeholder="Başlık"
                            className="rounded-lg bg-[#08090D] border border-white/[0.1] px-3 py-2 text-xs text-white"
                          />
                          <input
                            type="text"
                            value={slot.target_url}
                            onChange={(e) =>
                              updateLocalPlacement(slot.slot_key, { target_url: e.target.value })
                            }
                            placeholder="Hedef URL (https://...)"
                            className="rounded-lg bg-[#08090D] border border-white/[0.1] px-3 py-2 text-xs text-white"
                          />
                        </div>

                        <input
                          type="text"
                          value={slot.subtitle}
                          onChange={(e) =>
                            updateLocalPlacement(slot.slot_key, { subtitle: e.target.value })
                          }
                          placeholder="Alt Başlık / Kısa Açıklama"
                          className="w-full rounded-lg bg-[#08090D] border border-white/[0.1] px-3 py-2 text-xs text-white"
                        />

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                          <div>
                            <label className="block text-[11px] text-[#9A958C] mb-1">
                              Başlangıç Tarihi (TR)
                            </label>
                            <input
                              type="datetime-local"
                              value={toIstanbulDateTimeLocal(slot.starts_at)}
                              onChange={(e) =>
                                updateLocalPlacement(slot.slot_key, {
                                  starts_at: fromIstanbulDateTimeLocal(e.target.value),
                                })
                              }
                              className="w-full rounded-lg bg-[#08090D] border border-white/[0.1] px-3 py-1.5 text-xs text-white"
                            />
                          </div>
                          <div>
                            <label className="block text-[11px] text-[#9A958C] mb-1">
                              Bitiş Tarihi (TR)
                            </label>
                            <input
                              type="datetime-local"
                              value={toIstanbulDateTimeLocal(slot.ends_at)}
                              onChange={(e) =>
                                updateLocalPlacement(slot.slot_key, {
                                  ends_at: fromIstanbulDateTimeLocal(e.target.value),
                                })
                              }
                              className="w-full rounded-lg bg-[#08090D] border border-white/[0.1] px-3 py-1.5 text-xs text-white"
                            />
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                          <div className="flex items-center gap-3">
                            <button
                              type="button"
                              onClick={() => {
                                const nowMs = Date.now();
                                const endsMs = nowMs + 7 * 86400000;
                                updateLocalPlacement(slot.slot_key, {
                                  starts_at: new Date(nowMs).toISOString(),
                                  ends_at: new Date(endsMs).toISOString(),
                                });
                              }}
                              className="px-2.5 py-1.5 rounded bg-[#161A24] border border-white/[0.08] text-[11px] text-[#D1CCC2] hover:border-[#D4AF37] cursor-pointer"
                            >
                              7 Günlük Tarih Ata
                            </button>
                            {isPopup && (
                              <label className="inline-flex items-center gap-1.5 text-[11px] text-[#9A958C]">
                                <span>Tekrar Süresi (Saat):</span>
                                <input
                                  type="number"
                                  min={1}
                                  max={168}
                                  value={slot.popup_cooldown_hours}
                                  onChange={(e) =>
                                    updateLocalPlacement(slot.slot_key, {
                                      popup_cooldown_hours: Math.max(1, Number(e.target.value) || 24),
                                    })
                                  }
                                  className="w-16 rounded bg-[#08090D] border border-white/[0.1] px-2 py-1 text-xs font-mono-tabular text-white"
                                />
                              </label>
                            )}
                          </div>

                          <button
                            type="button"
                            disabled={placementSavingKey === slot.slot_key}
                            onClick={() => handleSavePlacement(slot)}
                            className="px-4 py-2 rounded-lg bg-[#D4AF37] text-[#08090D] text-xs font-semibold cursor-pointer disabled:opacity-50"
                          >
                            {placementSavingKey === slot.slot_key
                              ? 'Kaydediliyor...'
                              : 'Yerleşimi Kaydet'}
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>

                {/* Ana Sayfa Orta Reklam Slider'ı (5 Bağımsız Sayfa) */}
                <div className="pt-4 border-t border-white/[0.08] space-y-4">
                  <div className="rounded-xl bg-[#101218] border border-white/[0.08] p-5 text-xs text-[#9A958C] space-y-1.5">
                    <div className="font-semibold text-[#F5F2EB]">
                      Ana Sayfa Orta Reklam Slider&apos;ı (5 Bağımsız Sayfa)
                    </div>
                    <p>
                      Ana sayfa merkez bölümündeki 5 sayfalı büyük reklam slider&apos;ını buradan
                      yönetebilirsiniz. Her sayfa birbirinden bağımsızdır; aktif olan sayfalara
                      eklenen görseller kırpılmadan, oranları korunarak 5 saniyede bir otomatik
                      geçişle gösterilir.
                    </p>
                  </div>

                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                    {HOME_SLIDER_SLOT_KEYS.map((sliderKey) => {
                      const slot = placements.find((p) => p.slot_key === sliderKey);
                      if (!slot) return null;
                      const cfg = HOME_SLIDER_SLOT_CONFIGS[sliderKey];
                      return (
                        <div
                          key={slot.slot_key}
                          className="rounded-xl bg-[#101218] border border-white/[0.08] p-5 space-y-4"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-white/[0.06]">
                            <div className="flex items-center gap-2.5">
                              <div className="flex items-center gap-1 text-[#E8C966]">
                                <Monitor className="w-4 h-4" />
                                <Smartphone className="w-3.5 h-3.5 text-emerald-400" />
                              </div>
                              <div>
                                <div className="font-display text-sm font-bold text-[#F5F2EB]">
                                  {cfg.label}
                                </div>
                                <div className="font-mono-tabular text-[11px] text-[#7D786F]">
                                  Masaüstü + Mobil · {cfg.recommendedSizeText}
                                </div>
                              </div>
                            </div>

                            <label className="inline-flex items-center gap-2 text-xs cursor-pointer">
                              <input
                                type="checkbox"
                                checked={slot.is_active}
                                onChange={(e) =>
                                  updateLocalPlacement(slot.slot_key, { is_active: e.target.checked })
                                }
                              />
                              <span
                                className={
                                  slot.is_active
                                    ? 'text-emerald-400 font-semibold'
                                    : 'text-[#9A958C]'
                                }
                              >
                                {slot.is_active ? 'Aktif' : 'Pasif'}
                              </span>
                            </label>
                          </div>

                          <p className="text-[11px] text-[#9A958C]">{cfg.description}</p>

                          <div>
                            <label className="block text-[11px] text-[#9A958C] mb-1">
                              Bağlı Onaylı Kampanya (Opsiyonel)
                            </label>
                            <select
                              value={slot.campaign_id ?? ''}
                              onChange={(e) => {
                                const cid = e.target.value ? Number(e.target.value) : null;
                                const cmp = campaigns.find((c) => Number(c.id) === cid);
                                updateLocalPlacement(
                                  slot.slot_key,
                                  cmp
                                    ? {
                                        campaign_id: cid,
                                        title: slot.title || cmp.banner_title,
                                        subtitle: slot.subtitle || cmp.banner_subtitle,
                                        image_url: slot.image_url || cmp.banner_image,
                                        target_url: slot.target_url || cmp.target_url,
                                        starts_at: slot.starts_at || cmp.starts_at,
                                        ends_at: slot.ends_at || cmp.ends_at,
                                      }
                                    : { campaign_id: null }
                                );
                              }}
                              className="w-full rounded-lg bg-[#08090D] border border-white/[0.1] px-3 py-2 text-xs text-white"
                            >
                              <option value="">Bağımsız Manuel Yerleşim</option>
                              {campaigns
                                .filter(
                                  (c) =>
                                    c.status === 'active' ||
                                    Number(c.id) === Number(slot.campaign_id)
                                )
                                .map((c) => (
                                  <option key={c.id} value={c.id}>
                                    {c.server_name} — {c.banner_title} ({c.status})
                                  </option>
                                ))}
                            </select>
                          </div>

                          <div className="space-y-2">
                            <div className="flex items-center justify-between text-[11px] text-[#9A958C]">
                              <span>Slider Görseli (Masaüstü & Mobil)</span>
                              <label className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded bg-[#161A24] border border-white/[0.1] text-[#E8C966] cursor-pointer hover:border-[#D4AF37]">
                                <ImagePlus className="w-3.5 h-3.5" />
                                <span>
                                  {placementUploadingKey === slot.slot_key
                                    ? 'Yükleniyor...'
                                    : 'Görsel Yükle'}
                                </span>
                                <input
                                  type="file"
                                  accept=".jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp"
                                  className="hidden"
                                  onChange={(e) => {
                                    const f = e.target.files?.[0] ?? null;
                                    e.target.value = '';
                                    void handlePlacementUpload(slot.slot_key, f);
                                  }}
                                />
                              </label>
                            </div>
                            {slot.image_url && (
                              <div className="w-full h-32 rounded-lg border border-white/[0.08] bg-[#0B0D13] overflow-hidden p-1.5">
                                <ResilientImage
                                  src={slot.image_url}
                                  alt={cfg.label}
                                  useBearerAuth
                                  className="w-full h-full object-contain"
                                />
                              </div>
                            )}
                            <input
                              type="text"
                              value={slot.image_url}
                              onChange={(e) =>
                                updateLocalPlacement(slot.slot_key, { image_url: e.target.value })
                              }
                              placeholder="Görsel URL veya yüklenen yol"
                              className="w-full rounded-lg bg-[#08090D] border border-white/[0.1] px-3 py-1.5 text-xs text-white"
                            />
                          </div>

                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                            <input
                              type="text"
                              value={slot.title}
                              onChange={(e) =>
                                updateLocalPlacement(slot.slot_key, { title: e.target.value })
                              }
                              placeholder="Başlık"
                              className="rounded-lg bg-[#08090D] border border-white/[0.1] px-3 py-2 text-xs text-white"
                            />
                            <input
                              type="text"
                              value={slot.target_url}
                              onChange={(e) =>
                                updateLocalPlacement(slot.slot_key, { target_url: e.target.value })
                              }
                              placeholder="Hedef URL (https://...)"
                              className="rounded-lg bg-[#08090D] border border-white/[0.1] px-3 py-2 text-xs text-white"
                            />
                          </div>

                          <input
                            type="text"
                            value={slot.subtitle}
                            onChange={(e) =>
                              updateLocalPlacement(slot.slot_key, { subtitle: e.target.value })
                            }
                            placeholder="Alt Başlık / Kısa Açıklama"
                            className="w-full rounded-lg bg-[#08090D] border border-white/[0.1] px-3 py-2 text-xs text-white"
                          />

                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                            <div>
                              <label className="block text-[11px] text-[#9A958C] mb-1">
                                Başlangıç Tarihi (TR)
                              </label>
                              <input
                                type="datetime-local"
                                value={toIstanbulDateTimeLocal(slot.starts_at)}
                                onChange={(e) =>
                                  updateLocalPlacement(slot.slot_key, {
                                    starts_at: fromIstanbulDateTimeLocal(e.target.value),
                                  })
                                }
                                className="w-full rounded-lg bg-[#08090D] border border-white/[0.1] px-3 py-1.5 text-xs text-white"
                              />
                            </div>
                            <div>
                              <label className="block text-[11px] text-[#9A958C] mb-1">
                                Bitiş Tarihi (TR)
                              </label>
                              <input
                                type="datetime-local"
                                value={toIstanbulDateTimeLocal(slot.ends_at)}
                                onChange={(e) =>
                                  updateLocalPlacement(slot.slot_key, {
                                    ends_at: fromIstanbulDateTimeLocal(e.target.value),
                                  })
                                }
                                className="w-full rounded-lg bg-[#08090D] border border-white/[0.1] px-3 py-1.5 text-xs text-white"
                              />
                            </div>
                          </div>

                          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                            <button
                              type="button"
                              onClick={() => {
                                const nowMs = Date.now();
                                const endsMs = nowMs + 7 * 86400000;
                                updateLocalPlacement(slot.slot_key, {
                                  starts_at: new Date(nowMs).toISOString(),
                                  ends_at: new Date(endsMs).toISOString(),
                                });
                              }}
                              className="px-2.5 py-1.5 rounded bg-[#161A24] border border-white/[0.08] text-[11px] text-[#D1CCC2] hover:border-[#D4AF37] cursor-pointer"
                            >
                              7 Günlük Tarih Ata
                            </button>

                            <button
                              type="button"
                              disabled={placementSavingKey === slot.slot_key}
                              onClick={() => handleSavePlacement(slot)}
                              className="px-4 py-2 rounded-lg bg-[#D4AF37] text-[#08090D] text-xs font-semibold cursor-pointer disabled:opacity-50"
                            >
                              {placementSavingKey === slot.slot_key
                                ? 'Kaydediliyor...'
                                : 'Yerleşimi Kaydet'}
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>
            )}

            {/* TAB 8: BANKA VE IBAN AYARLARI */}
            {tab === 'bank' && (
              <form
                onSubmit={handleSaveBankSettings}
                className="max-w-2xl rounded-xl bg-[#101218] border border-white/[0.08] p-6 space-y-4"
              >
                <div>
                  <h2 className="font-display text-lg font-bold text-[#F5F2EB]">
                    Banka ve IBAN Ayarları
                  </h2>
                  <p className="text-xs text-[#9A958C] mt-1">
                    Bu bilgiler reklam satın alma sayfasında kullanıcılara banka havalesi / EFT
                    ödemesi için gösterilir. Kod içinde sabit IBAN tutulmaz, doğrudan veritabanından
                    yönetilir.
                  </p>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs text-[#9A958C] mb-1.5">Banka Adı</label>
                    <input
                      type="text"
                      required
                      value={bankForm.bank_name}
                      onChange={(e) => setBankForm({ ...bankForm, bank_name: e.target.value })}
                      placeholder="Örn: Ziraat Bankası / Garanti BBVA"
                      className="w-full rounded-lg bg-[#08090D] border border-white/[0.1] px-3.5 py-2.5 text-sm text-white"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-[#9A958C] mb-1.5">Hesap Sahibi</label>
                    <input
                      type="text"
                      required
                      value={bankForm.account_holder}
                      onChange={(e) => setBankForm({ ...bankForm, account_holder: e.target.value })}
                      placeholder="Ad Soyad veya Şirket Ünvanı"
                      className="w-full rounded-lg bg-[#08090D] border border-white/[0.1] px-3.5 py-2.5 text-sm text-white"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs text-[#9A958C] mb-1.5">IBAN</label>
                  <input
                    type="text"
                    required
                    value={bankForm.iban}
                    onChange={(e) => setBankForm({ ...bankForm, iban: e.target.value })}
                    placeholder="TR00 0000 0000 0000 0000 0000 00"
                    className="w-full rounded-lg bg-[#08090D] border border-white/[0.1] px-3.5 py-2.5 text-sm font-mono-tabular text-[#E8C966]"
                  />
                </div>

                <div>
                  <label className="block text-xs text-[#9A958C] mb-1.5">Ödeme Açıklaması</label>
                  <input
                    type="text"
                    value={bankForm.payment_description}
                    onChange={(e) =>
                      setBankForm({ ...bankForm, payment_description: e.target.value })
                    }
                    placeholder="Örn: Açıklamaya sunucu adınızı yazınız."
                    className="w-full rounded-lg bg-[#08090D] border border-white/[0.1] px-3.5 py-2.5 text-sm text-white"
                  />
                </div>

                <div>
                  <label className="block text-xs text-[#9A958C] mb-1.5">Ödeme Talimatları</label>
                  <textarea
                    rows={4}
                    value={bankForm.instructions}
                    onChange={(e) => setBankForm({ ...bankForm, instructions: e.target.value })}
                    placeholder="Kullanıcılara ödeme adımında gösterilecek talimat metni..."
                    className="w-full rounded-lg bg-[#08090D] border border-white/[0.1] px-3.5 py-2.5 text-sm text-white"
                  />
                </div>

                <div className="pt-2">
                  <button
                    type="submit"
                    disabled={bankSaving}
                    className="px-5 py-2.5 rounded-lg bg-[#D4AF37] text-[#08090D] text-xs font-semibold cursor-pointer disabled:opacity-50"
                  >
                    {bankSaving ? 'Kaydediliyor...' : 'Banka ve IBAN Bilgilerini Kaydet'}
                  </button>
                </div>
              </form>
            )}

            {/* TAB 9: PAKET YÖNETİMİ (7 GÜN SABİT SÜRE) */}
            {tab === 'packages' && (
              <div className="space-y-6">
                <div className="rounded-xl bg-[#101218] border border-white/[0.08] p-4 text-xs text-[#9A958C]">
                  Tüm reklam paketlerinin süresi <strong className="text-[#E8C966]">7 gün (sabit)</strong>{' '}
                  olarak kilitlidir. Paket fiyatlarını, açıklamalarını, özelliklerini ve aktif/pasif
                  durumlarını buradan düzenleyebilirsiniz.
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
                  {packages.map((pkg) => (
                    <div
                      key={pkg.id}
                      className={`rounded-xl bg-[#101218] border p-5 space-y-3 flex flex-col justify-between ${
                        pkg.is_active ? 'border-white/[0.08]' : 'border-rose-500/30 opacity-75'
                      }`}
                    >
                      <div className="space-y-2.5">
                        <div className="flex items-center justify-between gap-2">
                          <h3 className="font-display text-base font-bold text-[#F5F2EB]">
                            {pkg.name}
                          </h3>
                          <span className="text-[11px] font-mono-tabular px-2 py-0.5 rounded bg-[#D4AF37]/15 text-[#E8C966]">
                            7 Gün
                          </span>
                        </div>
                        <div className="flex items-center justify-between">
                          <div className="font-mono-tabular text-2xl font-bold text-[#E8C966]">
                            {formatTL(pkg.price_tl)}
                          </div>
                          <span
                            className={`text-[11px] font-semibold ${
                              pkg.is_active ? 'text-emerald-400' : 'text-rose-400'
                            }`}
                          >
                            {pkg.is_active ? 'Aktif' : 'Pasif'}
                          </span>
                        </div>
                        <p className="text-xs text-[#9A958C]">{pkg.description}</p>
                        <ul className="space-y-1 text-[11px] text-[#B8B2A6]">
                          {pkg.features.map((f, i) => (
                            <li key={i}>• {f}</li>
                          ))}
                        </ul>
                      </div>

                      <div className="flex gap-2 pt-2">
                        <button
                          type="button"
                          onClick={() => {
                            setEditingPkg({ ...pkg, duration_days: 7 });
                            setPkgFeaturesText((pkg.features || []).join('\n'));
                          }}
                          className="flex-1 py-2 rounded-lg bg-[#161A24] border border-white/[0.1] text-xs font-medium text-[#E8E6E1] hover:border-[#D4AF37] cursor-pointer"
                        >
                          Düzenle
                        </button>
                        <button
                          type="button"
                          onClick={() => handleTogglePackageActive(pkg)}
                          className={`px-3 py-2 rounded-lg border text-xs font-medium cursor-pointer ${
                            pkg.is_active
                              ? 'bg-[#161A24] border-white/[0.1] text-amber-300 hover:border-amber-400'
                              : 'bg-emerald-600/20 border-emerald-500/30 text-emerald-300'
                          }`}
                        >
                          {pkg.is_active ? 'Pasifleştir' : 'Aktifleştir'}
                        </button>
                      </div>
                    </div>
                  ))}
                </div>

                {/* Package Editor Modal */}
                {editingPkg && (
                  <div className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4">
                    <form
                      onSubmit={handleSavePackage}
                      className="max-w-md w-full rounded-xl bg-[#101218] border border-white/[0.12] p-6 space-y-4 max-h-[90vh] overflow-y-auto"
                    >
                      <div className="flex items-center justify-between">
                        <h3 className="font-display text-lg font-bold text-[#F5F2EB]">
                          Paket Düzenle: {editingPkg.name}
                        </h3>
                        <button
                          type="button"
                          onClick={() => setEditingPkg(null)}
                          className="text-[#9A958C] hover:text-white cursor-pointer"
                        >
                          <X className="w-4 h-4" />
                        </button>
                      </div>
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
                          <label className="block text-xs text-[#9A958C] mb-1">Süre (Sabit)</label>
                          <div className="w-full rounded-lg bg-[#08090D] border border-white/[0.06] px-3 py-2 text-xs font-mono-tabular text-[#E8C966]">
                            7 Gün (Kilitli)
                          </div>
                        </div>
                      </div>
                      <div>
                        <label className="block text-xs text-[#9A958C] mb-1">Açıklama</label>
                        <textarea
                          rows={2}
                          value={editingPkg.description}
                          onChange={(e) =>
                            setEditingPkg({ ...editingPkg, description: e.target.value })
                          }
                          className="w-full rounded-lg bg-[#08090D] border border-white/[0.1] px-3 py-2 text-xs text-white"
                        />
                      </div>
                      <div>
                        <label className="block text-xs text-[#9A958C] mb-1">
                          Özellikler (Her satıra bir madde)
                        </label>
                        <textarea
                          rows={4}
                          value={pkgFeaturesText}
                          onChange={(e) => setPkgFeaturesText(e.target.value)}
                          className="w-full rounded-lg bg-[#08090D] border border-white/[0.1] px-3 py-2 text-xs text-white"
                        />
                      </div>
                      <label className="inline-flex items-center gap-2 text-xs text-[#D1CCC2] cursor-pointer">
                        <input
                          type="checkbox"
                          checked={editingPkg.is_active}
                          onChange={(e) =>
                            setEditingPkg({ ...editingPkg, is_active: e.target.checked })
                          }
                        />
                        <span>Paket aktif (satın almaya açık)</span>
                      </label>
                      <div className="flex justify-end gap-2 pt-2">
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

            {/* TAB 9: CANLI DESTEK */}
            {tab === 'support' && (
              <AdminSupportTab
                onOverviewChange={setSupportOverview}
                notify={notify}
              />
            )}
          </>
        )}
      </div>

      {/* In-App Rejection Reason Modal */}
      {rejectModal && (
        <div className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4">
          <form
            onSubmit={handleSubmitRejectModal}
            className="max-w-md w-full rounded-xl bg-[#101218] border border-white/[0.12] p-6 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-display text-base font-bold text-[#F5F2EB]">
                {rejectModal.title}
              </h3>
              <button
                type="button"
                onClick={() => setRejectModal(null)}
                className="text-[#9A958C] hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div>
              <label className="block text-xs text-[#9A958C] mb-1.5">
                Reddetme Nedeni (Kullanıcı panelinde gösterilir)
              </label>
              <textarea
                rows={3}
                required
                value={rejectModal.reason}
                onChange={(e) => setRejectModal({ ...rejectModal, reason: e.target.value })}
                placeholder="Örn: IBAN hesabına eşleşen transfer bulunamadı veya afiş görseli uygun değil."
                className="w-full rounded-lg bg-[#08090D] border border-white/[0.1] px-3 py-2 text-xs text-white"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setRejectModal(null)}
                className="px-4 py-2 rounded-lg bg-[#161A24] text-xs text-[#D1CCC2] cursor-pointer"
              >
                Vazgeç
              </button>
              <button
                type="submit"
                className="px-5 py-2 rounded-lg bg-rose-700 hover:bg-rose-600 text-white text-xs font-semibold cursor-pointer"
              >
                Reddi Onayla
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
