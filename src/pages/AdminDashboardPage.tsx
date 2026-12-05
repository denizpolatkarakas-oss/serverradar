import {
  Ban,
  Banknote,
  BarChart3,
  Building2,
  Check,
  CheckCheck,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  ClipboardCheck,
  Clock,
  Compass,
  CreditCard,
  Crown,
  Database,
  Eye,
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
  RefreshCw,
  Search,
  Server,
  ShieldAlert,
  ShoppingBag,
  Smartphone,
  Sparkles,
  Trash2,
  Users,
  X,
  XCircle,
} from 'lucide-react';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { buildServerSeoMetadata } from '../../shared/seo.ts';
import { AdminSupportTab } from '../components/AdminSupportTab.tsx';
import { AnalyticsCharts } from '../components/AnalyticsCharts.tsx';
import { DiscoveryCenterTab } from '../components/DiscoveryCenterTab.tsx';
import { ResilientImage } from '../components/ResilientImage.tsx';
import {
  AD_PRODUCT_ORDER,
  AD_PRODUCT_UI_CONFIGS,
  HOME_SLIDER_SLOT_CONFIGS,
  HOME_SLIDER_SLOT_KEYS,
  isGifEnabledSlotKey,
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
  inspectClientImageFile,
  isGifUrl,
  parseTimestampUtcMs,
  toIstanbulDateTimeLocal,
} from '../lib/api.ts';
import type {
  AdAreaKey,
  AdOrderStatus,
  AdPlacement,
  AdminAdOrder,
  AdminAdProduct,
  AdvertisingCampaign,
  AdvertisingPackage,
  AnalyticsOverview,
  Announcement,
  BankSettings,
  Category,
  EntityId,
  PaymentRecord,
  PlatformStats,
  SellableAdProductKey,
  ServerItem,
  ServerPackageTier,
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
  | 'expired_servers'
  | 'categories'
  | 'orders'
  | 'ad_prices'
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
  const [adProducts, setAdProducts] = useState<AdminAdProduct[]>([]);
  const [adOrders, setAdOrders] = useState<AdminAdOrder[]>([]);
  const [campaigns, setCampaigns] = useState<AdvertisingCampaign[]>([]);
  const [payments, setPayments] = useState<PaymentRecord[]>([]);
  const [placements, setPlacements] = useState<AdPlacement[]>([]);
  const [users, setUsers] = useState<UserProfile[]>([]);
  const [announcements, setAnnouncements] = useState<Announcement[]>([]);
  const [contactMessages, setContactMessages] = useState<
    Array<{ id: EntityId; name: string; email: string; subject: string; message: string; created_at: string }>
  >([]);

  // Server editor modal state
  const [editingServer, setEditingServer] = useState<
    (Partial<ServerItem> & { package_duration_days?: number | string }) | null
  >(null);

  // Expired servers tab state
  const [expiredServers, setExpiredServers] = useState<ServerItem[]>([]);
  const [expiredTotal, setExpiredTotal] = useState(0);
  const [expiredPage, setExpiredPage] = useState(1);
  const [expiredTotalPages, setExpiredTotalPages] = useState(1);
  const [expiredLoading, setExpiredLoading] = useState(false);
  const [expiredSearchInput, setExpiredSearchInput] = useState('');
  const [expiredSearch, setExpiredSearch] = useState('');
  const [expiredSort, setExpiredSort] = useState<
    'expired_desc' | 'expired_asc' | 'published_desc' | 'votes_desc' | 'views_desc' | 'name_asc'
  >('expired_desc');
  const [republishingServerId, setRepublishingServerId] = useState<EntityId | null>(null);
  const [deleteExpiredServerModal, setDeleteExpiredServerModal] = useState<{
    id: EntityId;
    name: string;
    server_type: string;
    votes: number;
    detail_views: number;
  } | null>(null);
  const [deletingExpiredServerId, setDeletingExpiredServerId] = useState<EntityId | null>(null);

  // Category form state
  const [catName, setCatName] = useState('');
  const [catDesc, setCatDesc] = useState('');

  // Package edit state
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

  // Ad Orders & Payments filters & schedule/title drafts
  const [orderFilter, setOrderFilter] = useState<'all' | AdOrderStatus>('all');
  const [orderSavingId, setOrderSavingId] = useState<number | null>(null);
  const [orderScheduleDrafts, setOrderScheduleDrafts] = useState<
    Record<number, { starts_at: string }>
  >({});
  const [orderTitleDrafts, setOrderTitleDrafts] = useState<Record<number, string>>({});
  const [orderTitleSavingId, setOrderTitleSavingId] = useState<number | null>(null);
  const [campaignTitleDrafts, setCampaignTitleDrafts] = useState<Record<string, string>>({});
  const [campaignSavingId, setCampaignSavingId] = useState<EntityId | null>(null);
  const [paymentFilter, setPaymentFilter] = useState<'all' | 'pending' | 'approved' | 'rejected' | 'cancelled'>('all');
  const [rejectModal, setRejectModal] = useState<{
    type: 'payment' | 'campaign' | 'ad_order';
    id: EntityId;
    title: string;
    reason: string;
  } | null>(null);
  const [deleteOrderModal, setDeleteOrderModal] = useState<{
    id: number;
    order_code: string;
    server_name: string;
  } | null>(null);
  const [deletingOrderId, setDeletingOrderId] = useState<number | null>(null);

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
  const [placementCardStatus, setPlacementCardStatus] = useState<
    Record<string, { type: 'ok' | 'err'; text: string }>
  >({});
  const [adFormatMetaByUrl, setAdFormatMetaByUrl] = useState<
    Record<
      string,
      {
        isGif: boolean;
        isAnimated: boolean;
        label: string;
        frameCount?: number;
        width?: number | null;
        height?: number | null;
      }
    >
  >({});

  // Independent Ad Pricing state
  const [priceDrafts, setPriceDrafts] = useState<Record<string, string>>({});
  const [priceSavingKey, setPriceSavingKey] = useState<string | null>(null);
  const [priceRowStatus, setPriceRowStatus] = useState<
    Record<string, { type: 'ok' | 'err'; text: string }>
  >({});

  // Announcement form state
  const [annTitle, setAnnTitle] = useState('');
  const [annCategory, setAnnCategory] = useState('Duyuru');
  const [annSummary, setAnnSummary] = useState('');

  useEffect(() => {
    setSeoMeta('Yönetici Paneli – Server Bul', 'Server Bul platform yönetim ve analitik merkezi.', {
      canonicalUrl: null,
      robots: 'noindex, nofollow',
      jsonLd: null,
    });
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
        adProductsRes,
        adOrdRes,
        cmpRes,
        payRes,
        bankRes,
        placementsRes,
        usrRes,
        annRes,
        msgRes,
      ] = await Promise.all([
        apiRequest<{ stats: PlatformStats }>('/api/home', { cache: 'no-store' }),
        apiRequest<AnalyticsOverview>('/api/admin/analytics'),
        apiRequest<{ submissions: ServerSubmission[] }>('/api/admin/submissions'),
        apiRequest<{ servers: ServerItem[] }>('/api/admin/servers'),
        apiRequest<{ categories: Category[] }>('/api/categories'),
        apiRequest<{ packages: AdvertisingPackage[] }>('/api/admin/packages'),
        apiRequest<{ products: AdminAdProduct[] }>('/api/admin/ad-products', { cache: 'no-store' }),
        apiRequest<{ orders: AdminAdOrder[] }>('/api/admin/ad-orders', { cache: 'no-store' }),
        apiRequest<{ campaigns: AdvertisingCampaign[] }>('/api/admin/campaigns'),
        apiRequest<{ payments: PaymentRecord[] }>('/api/admin/payments'),
        apiRequest<{ settings: BankSettings }>('/api/admin/bank-settings'),
        apiRequest<{ placements: AdPlacement[] }>('/api/admin/placements', { cache: 'no-store' }),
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
      const loadedAdProducts = adProductsRes.products || [];
      setAdProducts(loadedAdProducts);
      setPriceDrafts((prev) => {
        const next: Record<string, string> = { ...prev };
        for (const p of loadedAdProducts) {
          next[p.product_key] = String(p.price_tl);
        }
        return next;
      });
      const loadedOrders = adOrdRes.orders || [];
      const loadedCampaigns = cmpRes.campaigns || [];
      setAdOrders(loadedOrders);
      setOrderTitleDrafts(
        Object.fromEntries(loadedOrders.map((o) => [o.id, o.ad_title || '']))
      );
      setCampaigns(loadedCampaigns);
      setCampaignTitleDrafts(
        Object.fromEntries(loadedCampaigns.map((c) => [String(c.id), c.banner_title || '']))
      );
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

  const loadExpiredServers = useCallback(async () => {
    if (!user || user.role !== 'admin') return;
    setExpiredLoading(true);
    try {
      const params = new URLSearchParams();
      if (expiredSearch.trim()) {
        params.set('q', expiredSearch.trim());
      }
      params.set('sort', expiredSort);
      params.set('page', String(expiredPage));
      params.set('limit', '12');

      const res = await apiRequest<{
        servers: ServerItem[];
        pagination?: {
          page: number;
          limit: number;
          total: number;
          totalPages: number;
        };
      }>(`/api/admin/servers/expired?${params.toString()}`, { cache: 'no-store' });

      setExpiredServers(res.servers || []);
      setExpiredTotal(Number(res.pagination?.total ?? 0));
      setExpiredTotalPages(Math.max(1, Number(res.pagination?.totalPages ?? 1)));
    } catch (err) {
      setActionMsg({
        type: 'err',
        text: err instanceof Error ? err.message : 'Süresi dolan sunucular yüklenemedi.',
      });
    } finally {
      setExpiredLoading(false);
    }
  }, [user, expiredSearch, expiredSort, expiredPage]);

  useEffect(() => {
    loadAllAdminData();
  }, [loadAllAdminData]);

  useEffect(() => {
    loadExpiredServers();
  }, [loadExpiredServers]);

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

  const handleSetServerPackageTier = async (srv: ServerItem, tier: ServerPackageTier) => {
    try {
      await apiRequest(`/api/admin/servers/${srv.id}`, {
        method: 'PUT',
        body: JSON.stringify({ package_tier: tier }),
      });
      notify(
        'ok',
        tier === 'none'
          ? `${srv.name} sunucusunun paketi iptal edildi ve normal listelemeye döndürüldü.`
          : `${srv.name} sunucusu ${tier === 'premium' ? 'Premium' : 'Öne Çıkan'} paketine geçirildi.`
      );
      await loadAllAdminData();
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Paket durumu güncellenemedi.');
    }
  };

  const handleSaveServerModal = async (e: FormEvent) => {
    e.preventDefault();
    if (!editingServer) return;
    try {
      const normalizedOpening =
        fromIstanbulDateTimeLocal(editingServer.opening_date || '') || editingServer.opening_date;
      const tier: ServerPackageTier =
        editingServer.package_tier === 'premium' ||
        editingServer.package_tier === 'featured' ||
        editingServer.package_tier === 'none'
          ? editingServer.package_tier
          : editingServer.is_sponsored
            ? 'premium'
            : editingServer.is_featured
              ? 'featured'
              : 'none';
      const parsedDays =
        editingServer.package_duration_days !== undefined &&
        editingServer.package_duration_days !== ''
          ? Number(editingServer.package_duration_days)
          : undefined;
      const payload = {
        ...editingServer,
        opening_date: normalizedOpening,
        package_tier: tier,
        package_duration_days:
          tier === 'none' ? null : parsedDays && parsedDays > 0 ? Math.round(parsedDays) : undefined,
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
      await Promise.all([loadAllAdminData(), loadExpiredServers()]);
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Sunucu kaydedilemedi.');
    }
  };

  const handleDeleteServer = async (id: EntityId) => {
    try {
      await apiRequest(`/api/admin/servers/${id}`, { method: 'DELETE' });
      notify('ok', 'Sunucu silindi.');
      await Promise.all([loadAllAdminData(), loadExpiredServers()]);
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Silinemedi.');
    }
  };

  const handleRepublishExpiredServer = async (srv: ServerItem) => {
    setRepublishingServerId(srv.id);
    try {
      const res = await apiRequest<{ message: string; server: ServerItem }>(
        `/api/admin/servers/${srv.id}/republish`,
        { method: 'POST' }
      );
      notify(
        'ok',
        res.message || `${srv.name} sunucusu 14 günlük yeni yayın süresiyle yeniden yayına alındı.`
      );
      await Promise.all([loadAllAdminData(), loadExpiredServers()]);
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Sunucu yeniden yayına alınamadı.');
    } finally {
      setRepublishingServerId(null);
    }
  };

  const handleConfirmDeleteExpiredServer = async () => {
    if (!deleteExpiredServerModal) return;
    const target = deleteExpiredServerModal;
    setDeletingExpiredServerId(target.id);
    try {
      await apiRequest(`/api/admin/servers/${target.id}`, { method: 'DELETE' });
      setDeleteExpiredServerModal(null);
      notify('ok', `${target.name} sunucusu kalıcı olarak silindi.`);
      await Promise.all([loadAllAdminData(), loadExpiredServers()]);
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Sunucu kalıcı olarak silinemedi.');
    } finally {
      setDeletingExpiredServerId(null);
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
      const durationDays = Math.max(1, Math.min(3650, Math.round(Number(editingPkg.duration_days) || 1)));
      await apiRequest(`/api/admin/packages/${editingPkg.id}`, {
        method: 'PUT',
        body: JSON.stringify({
          name: editingPkg.name,
          price_tl: Number(editingPkg.price_tl),
          duration_days: durationDays,
          description: editingPkg.description,
          features: features.length > 0 ? features : editingPkg.features,
          is_active: editingPkg.is_active,
        }),
      });
      setEditingPkg(null);
      notify(
        'ok',
        'Sunucu paketi güncellendi. Yeni fiyat ve süre yalnızca bundan sonraki siparişlere uygulanacaktır.'
      );
      await loadAllAdminData();
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Paket güncellenemedi.');
    }
  };

  const handleTogglePackageActive = async (pkg: AdvertisingPackage) => {
    try {
      await apiRequest(`/api/admin/packages/${pkg.id}`, {
        method: 'PUT',
        body: JSON.stringify({ is_active: !pkg.is_active }),
      });
      notify('ok', `${pkg.name} ${!pkg.is_active ? 'satışa açıldı' : 'pasife alındı'}.`);
      await loadAllAdminData();
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Paket durumu değiştirilemedi.');
    }
  };

  const handleAdminBannerUpload = async (file: File | null) => {
    if (!file) return;
    const inspected = await inspectClientImageFile(file);
    if (
      file.type === 'image/gif' ||
      inspected.isGif ||
      file.name.toLowerCase().endsWith('.gif')
    ) {
      notify(
        'err',
        'GIF formatı yalnızca Üst Banner, Sol Sidebar ve Sağ Sidebar alanlarında kullanılabilir.'
      );
      return;
    }
    setBannerUploading(true);
    try {
      const res = await apiUploadFile<{ asset: { id: number; url: string } }>(
        '/api/admin/ad-uploads',
        file,
        { slot_key: 'homepage_banner' }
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
      notify('ok', 'Yeni reklam kampanyası yayına alındı.');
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

  const handleSaveCampaignTitle = async (campaign: AdvertisingCampaign) => {
    const nextTitle = (campaignTitleDrafts[String(campaign.id)] ?? campaign.banner_title ?? '').trim();
    if (nextTitle.length < 2) {
      notify('err', 'Reklam başlığı en az 2 karakter olmalıdır.');
      return;
    }
    setCampaignSavingId(campaign.id);
    try {
      await apiRequest(`/api/admin/campaigns/${campaign.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ banner_title: nextTitle }),
      });
      setCampaigns((prev) =>
        prev.map((c) => (c.id === campaign.id ? { ...c, banner_title: nextTitle } : c))
      );
      notify('ok', 'Kampanya reklam başlığı güncellendi.');
      window.dispatchEvent(new Event('serverradar:placements-updated'));
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Reklam başlığı güncellenemedi.');
    } finally {
      setCampaignSavingId(null);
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

  const handleReviewAdOrder = async (
    orderId: number,
    action: 'confirm_payment' | 'approve_and_activate' | 'reject' | 'pause' | 'cancel' | 'fail_payment',
    opts?: {
      confirm_payment?: boolean;
      reason?: string;
      admin_note?: string;
      starts_at?: string;
    }
  ) => {
    setOrderSavingId(orderId);
    try {
      const draft = orderScheduleDrafts[orderId];
      const startsAtIso = opts?.starts_at
        ? opts.starts_at
        : draft?.starts_at
          ? fromIstanbulDateTimeLocal(draft.starts_at) || draft.starts_at
          : undefined;

      const res = await apiRequest<{ message: string }>(`/api/admin/ad-orders/${orderId}/review`, {
        method: 'POST',
        body: JSON.stringify({
          action,
          confirm_payment: opts?.confirm_payment,
          reason: opts?.reason,
          admin_note: opts?.admin_note,
          starts_at: startsAtIso || undefined,
        }),
      });
      notify('ok', res.message);
      await loadAllAdminData();
      window.dispatchEvent(new Event('serverradar:placements-updated'));
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Reklam siparişi güncellenemedi.');
    } finally {
      setOrderSavingId(null);
    }
  };

  const handleReviewAdOrderItem = async (
    orderId: number,
    itemId: number,
    action: 'approve_and_activate' | 'pause' | 'unpublish' | 'reject',
    opts?: { reason?: string; starts_at?: string }
  ) => {
    setOrderSavingId(orderId);
    try {
      const res = await apiRequest<{ message: string }>(
        `/api/admin/ad-orders/${orderId}/items/${itemId}/review`,
        {
          method: 'POST',
          body: JSON.stringify({
            action,
            reason: opts?.reason,
            starts_at: opts?.starts_at,
          }),
        }
      );
      notify('ok', res.message);
      await loadAllAdminData();
      window.dispatchEvent(new Event('serverradar:placements-updated'));
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Alan reklamı güncellenemedi.');
    } finally {
      setOrderSavingId(null);
    }
  };

  const handleConfirmDeleteAdOrder = async () => {
    if (!deleteOrderModal) return;
    const target = deleteOrderModal;
    setDeletingOrderId(target.id);
    try {
      const res = await apiRequest<{ ok: boolean; deletedId: number; message?: string }>(
        `/api/admin/ad-orders/${target.id}`,
        { method: 'DELETE' }
      );
      setDeleteOrderModal(null);
      setAdOrders((prev) => prev.filter((o) => o.id !== target.id));
      notify('ok', res.message || 'Reddedilmiş reklam siparişi kalıcı olarak silindi.');
      await loadAllAdminData();
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Reddedilmiş reklam siparişi silinemedi.');
    } finally {
      setDeletingOrderId(null);
    }
  };

  const handleSaveAdOrderTitle = async (order: AdminAdOrder) => {
    const nextTitle = (orderTitleDrafts[order.id] ?? order.ad_title ?? '').trim();
    if (nextTitle.length < 2) {
      notify('err', 'Reklam başlığı en az 2 karakter olmalıdır.');
      return;
    }
    setOrderTitleSavingId(order.id);
    try {
      const res = await apiRequest<{ ok: boolean; order: AdminAdOrder; message: string }>(
        `/api/admin/ad-orders/${order.id}`,
        {
          method: 'PATCH',
          cache: 'no-store',
          body: JSON.stringify({ ad_title: nextTitle }),
        }
      );
      if (res.order) {
        setAdOrders((prev) => prev.map((o) => (o.id === order.id ? res.order : o)));
        setOrderTitleDrafts((prev) => ({ ...prev, [order.id]: res.order.ad_title || nextTitle }));
      }
      notify('ok', res.message || 'Reklam başlığı güncellendi.');
      window.dispatchEvent(new Event('serverradar:placements-updated'));
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Reklam başlığı güncellenemedi.');
    } finally {
      setOrderTitleSavingId(null);
    }
  };

  const updateLocalAdProduct = (productKey: string, patch: Partial<AdminAdProduct>) => {
    setAdProducts((prev) =>
      prev.map((p) => (p.product_key === productKey ? { ...p, ...patch } : p))
    );
  };

  const updateLocalAdProductBanner = (productKey: string, patch: Partial<AdPlacement>) => {
    setAdProducts((prev) =>
      prev.map((p) => {
        if (p.product_key !== productKey) return p;
        const nextDirect = p.direct_placement ? { ...p.direct_placement, ...patch } : null;
        const nextDirects = (p.direct_placements || []).map((dp) => ({ ...dp, ...patch }));
        return {
          ...p,
          direct_placement: nextDirect,
          direct_placements: nextDirects,
        };
      })
    );
  };

  const updateLocalAdProductAreaCreative = (
    productKey: string,
    areaKey: AdAreaKey,
    patch: Partial<AdPlacement>
  ) => {
    setAdProducts((prev) =>
      prev.map((p) => {
        if (p.product_key !== productKey) return p;
        const nextDirects = (p.direct_placements || []).map((dp) =>
          dp.area_key === areaKey ? { ...dp, ...patch } : dp
        );
        const nextDirect =
          p.direct_placement && p.direct_placement.area_key === areaKey
            ? { ...p.direct_placement, ...patch }
            : p.direct_placement;
        return {
          ...p,
          direct_placement: nextDirect,
          direct_placements: nextDirects,
        };
      })
    );
  };

  const updateLocalAdProductAreaImage = (
    productKey: string,
    areaKey: AdAreaKey,
    imageUrl: string
  ) => {
    updateLocalAdProductAreaCreative(productKey, areaKey, { image_url: imageUrl });
  };

  const handleSaveAdProduct = async (
    product: AdminAdProduct,
    overrideBody?: Record<string, unknown>,
    customSuccessMsg?: string
  ) => {
    setPlacementSavingKey(product.product_key);
    try {
      const direct = product.direct_placement;
      let body = overrideBody;
      if (!body) {
        const areaCreatives: Partial<Record<AdAreaKey, { image_url: string; title: string }>> = {};
        for (const dp of product.direct_placements || []) {
          if (dp.area_key) {
            areaCreatives[dp.area_key] = {
              image_url: dp.image_url || '',
              title: dp.title ?? '',
            };
          }
        }
        body = {
          name: product.name,
          description: product.description,
          is_active: Boolean(product.is_active),
          is_for_sale: Boolean(product.is_for_sale),
          max_concurrent_ads: Math.max(1, Math.round(Number(product.max_concurrent_ads) || 1)),
          banner_is_active: direct ? Boolean(direct.is_active) : false,
          status: direct?.is_active ? 'active' : 'inactive',
          title: direct?.title ?? '',
          subtitle: direct?.subtitle ?? '',
          image_url: direct?.image_url ?? '',
          target_url: direct?.target_url ?? '',
          starts_at: direct?.starts_at
            ? fromIstanbulDateTimeLocal(direct.starts_at) || direct.starts_at
            : null,
          area_creatives: Object.keys(areaCreatives).length > 0 ? areaCreatives : undefined,
        };
      }

      const res = await apiRequest<{ product: AdminAdProduct; message: string }>(
        `/api/admin/ad-products/${product.product_key}`,
        {
          method: 'PUT',
          cache: 'no-store',
          body: JSON.stringify(body),
        }
      );

      if (res.product) {
        setAdProducts((prev) =>
          prev.map((p) => (p.product_key === product.product_key ? res.product : p))
        );
      }
      setPlacementCardStatus((prev) => ({
        ...prev,
        [product.product_key]: { type: 'ok', text: customSuccessMsg || res.message },
      }));
      setActionMsg({ type: 'ok', text: customSuccessMsg || res.message });
      window.dispatchEvent(new Event('serverradar:placements-updated'));
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Reklam ürünü güncellenemedi.';
      setPlacementCardStatus((prev) => ({
        ...prev,
        [product.product_key]: { type: 'err', text: msg },
      }));
      setActionMsg({ type: 'err', text: msg });
    } finally {
      setPlacementSavingKey(null);
    }
  };

  const handleSaveAdProductPrice = async (product: AdminAdProduct) => {
    const rawDraft = (priceDrafts[product.product_key] ?? String(product.price_tl))
      .trim()
      .replace(',', '.');
    if (!rawDraft) {
      const errMsg = 'Lütfen geçerli bir TL fiyatı girin.';
      setPriceRowStatus((prev) => ({
        ...prev,
        [product.product_key]: { type: 'err', text: errMsg },
      }));
      return;
    }
    const parsedPrice = Number(rawDraft);
    if (!Number.isFinite(parsedPrice) || parsedPrice < 0) {
      const errMsg = 'Fiyat 0 veya daha büyük geçerli bir sayı olmalıdır.';
      setPriceRowStatus((prev) => ({
        ...prev,
        [product.product_key]: { type: 'err', text: errMsg },
      }));
      return;
    }

    const normalizedPrice = Math.round(parsedPrice * 100) / 100;
    setPriceSavingKey(product.product_key);
    setPriceRowStatus((prev) => {
      const next = { ...prev };
      delete next[product.product_key];
      return next;
    });

    try {
      const res = await apiRequest<{ product: AdminAdProduct; message: string }>(
        `/api/admin/ad-products/${product.product_key}`,
        {
          method: 'PATCH',
          cache: 'no-store',
          body: JSON.stringify({ price_tl: normalizedPrice }),
        }
      );

      if (res.product) {
        setAdProducts((prev) =>
          prev.map((p) => (p.product_key === product.product_key ? res.product : p))
        );
        setPriceDrafts((prev) => ({
          ...prev,
          [product.product_key]: String(res.product.price_tl),
        }));
      }

      const okText = `${product.name} satış fiyatı ${formatTL(res.product?.price_tl ?? normalizedPrice)} olarak güncellendi.`;
      setPriceRowStatus((prev) => ({
        ...prev,
        [product.product_key]: { type: 'ok', text: okText },
      }));
      setActionMsg({ type: 'ok', text: okText });
      window.dispatchEvent(new Event('serverradar:placements-updated'));
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : 'Fiyat güncellenemedi.';
      setPriceRowStatus((prev) => ({
        ...prev,
        [product.product_key]: { type: 'err', text: errMsg },
      }));
      setActionMsg({ type: 'err', text: errMsg });
    } finally {
      setPriceSavingKey(null);
    }
  };

  const resolveCreativeFormatBadge = (imageUrl: string | undefined | null) => {
    const cleanUrl = String(imageUrl || '').trim();
    if (!cleanUrl) return null;
    const recorded = adFormatMetaByUrl[cleanUrl];
    if (recorded) return recorded;
    if (isGifUrl(cleanUrl)) {
      return {
        isGif: true,
        isAnimated: true,
        label: 'GIF (Animasyonlu Döngü)',
      };
    }
    return {
      isGif: false,
      isAnimated: false,
      label: 'Statik Görsel (JPG / PNG / WebP)',
    };
  };

  const handleAdProductImageUpload = async (
    product: AdminAdProduct,
    file: File | null,
    targetAreaKey?: AdAreaKey
  ) => {
    if (!file) return;
    const isWide = product.product_key === 'wide_package';
    const inspected = await inspectClientImageFile(file);
    const isGifCandidate =
      file.type === 'image/gif' ||
      inspected.isGif ||
      file.name.toLowerCase().endsWith('.gif');

    if (isGifCandidate && !isWide) {
      const msg =
        'GIF / animasyonlu reklam formatı yalnızca Üst Banner, Sol Sidebar ve Sağ Sidebar alanlarını kapsayan Yan + Üst Reklam Paketi için kullanılabilir.';
      setPlacementCardStatus((prev) => ({
        ...prev,
        [product.product_key]: { type: 'err', text: msg },
      }));
      setActionMsg({ type: 'err', text: msg });
      return;
    }

    const allowedMimes = isWide
      ? new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif'])
      : new Set(['image/jpeg', 'image/png', 'image/webp']);
    const effectiveMime = inspected.mimeType || file.type;
    if (!effectiveMime || !allowedMimes.has(effectiveMime)) {
      const msg = isWide
        ? 'Yalnızca gerçek JPG, JPEG, PNG, WebP veya GIF görselleri yüklenebilir.'
        : 'Yalnızca gerçek JPG, JPEG, PNG veya WebP görselleri yüklenebilir.';
      setPlacementCardStatus((prev) => ({
        ...prev,
        [product.product_key]: { type: 'err', text: msg },
      }));
      setActionMsg({ type: 'err', text: msg });
      return;
    }

    const maxBytes = isGifCandidate ? 6 * 1024 * 1024 : 4 * 1024 * 1024;
    if (file.size > maxBytes) {
      const msg = isGifCandidate
        ? 'GIF reklam dosyası en fazla 6 MB olabilir.'
        : 'Görsel boyutu en fazla 4 MB olabilir.';
      setPlacementCardStatus((prev) => ({
        ...prev,
        [product.product_key]: { type: 'err', text: msg },
      }));
      setActionMsg({ type: 'err', text: msg });
      return;
    }

    const uploadKey = targetAreaKey ? `${product.product_key}:${targetAreaKey}` : product.product_key;
    setPlacementUploadingKey(uploadKey);
    try {
      const res = await apiUploadFile<{
        asset: {
          id: number;
          url: string;
          mime_type?: string;
          is_animated?: boolean;
          frame_count?: number;
          width?: number | null;
          height?: number | null;
        };
      }>('/api/admin/ad-uploads', file, {
        product_key: product.product_key,
        ...(targetAreaKey ? { area_key: targetAreaKey } : {}),
      });
      const resIsGif =
        res.asset.mime_type === 'image/gif' ||
        isGifUrl(res.asset.url) ||
        inspected.isGif;
      const resIsAnimated = resIsGif && (res.asset.is_animated ?? inspected.isAnimated);
      const formatLabel = resIsAnimated
        ? `Animasyonlu GIF (${res.asset.frame_count || inspected.frameCount} kare · Otomatik Döngü)`
        : resIsGif
          ? 'Statik GIF (Tek Kare)'
          : `Statik Görsel (${inspected.formatLabel})`;

      setAdFormatMetaByUrl((prev) => ({
        ...prev,
        [res.asset.url]: {
          isGif: resIsGif,
          isAnimated: resIsAnimated,
          label: formatLabel,
          frameCount: res.asset.frame_count ?? inspected.frameCount,
          width: res.asset.width ?? null,
          height: res.asset.height ?? null,
        },
      }));

      if (targetAreaKey) {
        updateLocalAdProductAreaImage(product.product_key, targetAreaKey, res.asset.url);
        await handleSaveAdProduct(
          product,
          { area_creatives: { [targetAreaKey]: { image_url: res.asset.url } } },
          resIsAnimated
            ? 'Animasyonlu GIF doğrulandı, alana yüklendi ve kaydedildi.'
            : 'Alan görseli yüklendi ve kaydedildi.'
        );
      } else {
        updateLocalAdProductBanner(product.product_key, { image_url: res.asset.url });
        await handleSaveAdProduct(
          product,
          { image_url: res.asset.url },
          resIsAnimated
            ? 'Animasyonlu GIF doğrulandı ve 3 alana uygulandı.'
            : 'Reklam görseli yüklendi ve ürüne uygulandı.'
        );
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Görsel yüklenemedi.';
      setPlacementCardStatus((prev) => ({
        ...prev,
        [product.product_key]: { type: 'err', text: msg },
      }));
      setActionMsg({ type: 'err', text: msg });
    } finally {
      setPlacementUploadingKey(null);
    }
  };

  const handleSubmitRejectModal = async (e: FormEvent) => {
    e.preventDefault();
    if (!rejectModal) return;
    const modal = rejectModal;
    setRejectModal(null);
    if (modal.type === 'payment') {
      await handleVerifyPayment(modal.id, 'reject', modal.reason.trim() || 'Ödeme doğrulanamadı.');
    } else if (modal.type === 'ad_order') {
      await handleReviewAdOrder(Number(modal.id), 'reject', {
        reason: modal.reason.trim() || 'Sipariş uygun görülmedi.',
      });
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

  const applySavedPlacementToState = (saved: AdPlacement) => {
    const pairedMobileSlot =
      saved.slot_key === 'desktop_top'
        ? 'mobile_top'
        : saved.slot_key === 'desktop_popup'
          ? 'mobile_popup'
          : null;

    setPlacements((prev) =>
      prev.map((p) => {
        if (p.slot_key === saved.slot_key) {
          return saved;
        }
        if (pairedMobileSlot && p.slot_key === pairedMobileSlot) {
          return {
            ...p,
            is_active: saved.is_active,
            status: saved.status,
            campaign_id: saved.campaign_id,
            title: saved.title,
            subtitle: saved.subtitle,
            image_url: saved.image_url,
            target_url: saved.target_url,
            starts_at: saved.starts_at,
            ends_at: saved.ends_at,
            popup_cooldown_hours: saved.popup_cooldown_hours,
            updated_at: saved.updated_at,
          };
        }
        return p;
      })
    );

    if (saved.slot_key === 'desktop_popup' || saved.slot_key === 'mobile_popup') {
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
  };

  const setPlacementNotice = (slotKey: string, type: 'ok' | 'err', text: string) => {
    setPlacementCardStatus((prev) => ({ ...prev, [slotKey]: { type, text } }));
    setActionMsg({ type, text });
  };

  const handlePlacementUpload = async (slotKey: string, file: File | null) => {
    if (!file) return;
    const slotSupportsGif = isGifEnabledSlotKey(slotKey);
    const inspected = await inspectClientImageFile(file);
    const isGifCandidate =
      file.type === 'image/gif' ||
      inspected.isGif ||
      file.name.toLowerCase().endsWith('.gif');
    if (isGifCandidate && !slotSupportsGif) {
      setPlacementNotice(
        slotKey,
        'err',
        'GIF formatı yalnızca Üst Banner, Sol Sidebar ve Sağ Sidebar alanlarında kullanılabilir.'
      );
      return;
    }

    setPlacementUploadingKey(slotKey);
    try {
      const res = await apiUploadFile<{ asset: { id: number; url: string } }>(
        '/api/admin/ad-uploads',
        file,
        { slot_key: slotKey }
      );
      updateLocalPlacement(slotKey, { image_url: res.asset.url });
      const patchRes = await apiRequest<{ message: string; placement: AdPlacement }>(
        `/api/admin/placements/${slotKey}`,
        {
          method: 'PATCH',
          cache: 'no-store',
          body: JSON.stringify({ image_url: res.asset.url }),
        }
      );
      if (patchRes.placement) {
        setPlacements((prev) =>
          prev.map((p) =>
            p.slot_key === slotKey
              ? {
                  ...p,
                  image_url: patchRes.placement.image_url,
                  updated_at: patchRes.placement.updated_at,
                }
              : p
          )
        );
        window.dispatchEvent(new Event('serverradar:placements-updated'));
      }
      setPlacementNotice(
        slotKey,
        'ok',
        'Görsel yüklendi ve kaydedildi. Aktif/Pasif durumu ile yayını hemen açıp kapatabilirsiniz.'
      );
    } catch (err) {
      setPlacementNotice(
        slotKey,
        'err',
        err instanceof Error ? err.message : 'Yerleşim görseli yüklenemedi.'
      );
    } finally {
      setPlacementUploadingKey(null);
    }
  };

  const formatPlacementScheduleInfo = (slot: AdPlacement): string => {
    if (slot.is_active && slot.status === 'active') {
      if (slot.ends_at) {
        const endsAtMs = parseTimestampUtcMs(slot.ends_at);
        if (endsAtMs !== null) {
          const remainingMs = endsAtMs - Date.now();
          if (remainingMs > 0) {
            const totalHours = Math.floor(remainingMs / 3600000);
            const days = Math.floor(totalHours / 24);
            const hours = totalHours % 24;
            return `Yayında · Kalan süre: ${days} gün ${hours} saat (Otomatik bitiş: ${formatDateTimeTr(slot.ends_at)})`;
          }
          return 'Yayında · Süresi dolmak üzere (otomatik pasife alınacak)';
        }
      }
      return 'Yayında · Otomatik 7 günlük yayın süresi aktif';
    }
    if (slot.status === 'expired') {
      return '7 günlük yayın süresi dolduğu için otomatik pasife alındı. Tekrar aktif edildiğinde yeni 7 günlük süre başlar.';
    }
    return 'Pasif · Aktif edildiğinde otomatik olarak 7 gün boyunca yayında kalır.';
  };

  const persistPlacement = async (
    placement: AdPlacement,
    nextActive?: boolean,
    customSuccessMsg?: string
  ): Promise<boolean> => {
    const targetIsActive = nextActive !== undefined ? nextActive : Boolean(placement.is_active);
    const targetStatus: 'active' | 'inactive' = targetIsActive ? 'active' : 'inactive';

    setPlacementSavingKey(placement.slot_key);
    try {
      const res = await apiRequest<{ message: string; placement: AdPlacement }>(
        `/api/admin/placements/${placement.slot_key}`,
        {
          method: 'PUT',
          cache: 'no-store',
          body: JSON.stringify({
            is_active: targetIsActive,
            title: placement.title,
            subtitle: placement.subtitle,
            image_url: placement.image_url,
            target_url: placement.target_url,
            status: targetStatus,
          }),
        }
      );
      if (res.placement) {
        applySavedPlacementToState(res.placement);
      }
      setPlacementNotice(placement.slot_key, 'ok', customSuccessMsg || res.message);
      return true;
    } catch (err) {
      setPlacementNotice(
        placement.slot_key,
        'err',
        err instanceof Error ? err.message : 'Yerleşim kaydedilemedi.'
      );
      return false;
    } finally {
      setPlacementSavingKey(null);
    }
  };

  const handleSavePlacement = async (placement: AdPlacement) => {
    await persistPlacement(placement);
  };

  const handleTogglePlacementActive = async (slot: AdPlacement, nextActive: boolean) => {
    const prevActive = Boolean(slot.is_active);
    const prevStatus = slot.status;
    const optimisticStatus: AdPlacement['status'] = nextActive ? 'active' : 'inactive';

    updateLocalPlacement(slot.slot_key, {
      is_active: nextActive,
      status: optimisticStatus,
    });

    const ok = await persistPlacement(
      { ...slot, is_active: nextActive, status: optimisticStatus },
      nextActive,
      nextActive
        ? 'Reklam aktif edildi ve otomatik 7 günlük yayın süresi başlatıldı.'
        : 'Reklam pasif hale getirildi ve kaydedildi.'
    );
    if (!ok) {
      updateLocalPlacement(slot.slot_key, {
        is_active: prevActive,
        status: prevStatus,
      });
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
  const pendingAdOrdersCount = adOrders.filter(
    (o) => o.order_status === 'pending_payment' || o.order_status === 'awaiting_approval'
  ).length;
  const pendingPaymentsCount = payments.filter((p) => p.status === 'pending').length;
  const supportBadgeCount = Math.max(supportOverview.waitingCount, supportOverview.unreadTotal);

  const sidebarItems: Array<{ id: AdminTab; label: string; icon: typeof BarChart3; count?: number }> = [
    { id: 'analytics', label: 'Analitik & Genel Bakış', icon: BarChart3 },
    { id: 'discovery', label: 'Sunucu Keşif Merkezi', icon: Compass, count: discoveryBadgeCount },
    { id: 'support', label: 'Canlı Destek', icon: Headset, count: supportBadgeCount },
    { id: 'submissions', label: 'Sunucu Başvuruları', icon: ClipboardCheck, count: pendingSubmissionsCount },
    { id: 'servers', label: 'Sunucular', icon: Server },
    { id: 'expired_servers', label: 'Süresi Dolan Sunucular', icon: Clock, count: expiredTotal },
    { id: 'categories', label: 'Kategoriler', icon: FolderTree },
    { id: 'orders', label: 'Reklam Siparişleri', icon: ShoppingBag, count: pendingAdOrdersCount },
    { id: 'ad_prices', label: 'Reklam Fiyatları', icon: Banknote },
    { id: 'placements', label: 'Reklam Ürünleri Yönetimi', icon: LayoutGrid },
    { id: 'campaigns', label: 'Reklam Kampanyaları', icon: Megaphone },
    { id: 'payments', label: 'Ödeme Yönetimi', icon: CreditCard, count: pendingPaymentsCount },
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
              Server Bul / Yönetim / {sidebarItems.find((s) => s.id === tab)?.label}
            </div>
            <h1 className="font-display text-2xl font-bold text-[#F5F2EB] mt-0.5">
              {sidebarItems.find((s) => s.id === tab)?.label}
            </h1>
          </div>
          <button
            type="button"
            onClick={() => {
              loadAllAdminData();
              loadExpiredServers();
            }}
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

                {/* 7 Ad Space Performance Table */}
                {analytics.adSpacePerformance && analytics.adSpacePerformance.length > 0 && (
                  <div className="rounded-xl bg-[#101218] border border-white/[0.08] overflow-hidden">
                    <div className="px-5 py-4 border-b border-white/[0.06]">
                      <h3 className="font-display text-base font-bold text-[#F5F2EB]">
                        Reklam Alanları Performans Özeti (7 Bağımsız Alan)
                      </h3>
                    </div>
                    <div className="overflow-x-auto">
                      <table className="w-full text-left text-xs">
                        <thead className="bg-[#0B0D13] text-[#9A958C]">
                          <tr>
                            <th className="px-4 py-2.5 font-medium">Reklam Alanı</th>
                            <th className="px-4 py-2.5 font-medium text-right">Aktif Reklam</th>
                            <th className="px-4 py-2.5 font-medium text-right">Gösterim</th>
                            <th className="px-4 py-2.5 font-medium text-right">Tıklama</th>
                            <th className="px-4 py-2.5 font-medium text-right">CTR</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-white/[0.05]">
                          {analytics.adSpacePerformance.map((sp) => (
                            <tr key={sp.area_key} className="hover:bg-white/[0.02]">
                              <td className="px-4 py-2.5 font-medium text-[#F5F2EB]">{sp.name}</td>
                              <td className="px-4 py-2.5 text-right font-mono-tabular text-[#D1CCC2]">
                                {sp.active_ads_count}
                              </td>
                              <td className="px-4 py-2.5 text-right font-mono-tabular text-[#D1CCC2]">
                                {sp.impressions}
                              </td>
                              <td className="px-4 py-2.5 text-right font-mono-tabular text-[#D1CCC2]">
                                {sp.clicks}
                              </td>
                              <td className="px-4 py-2.5 text-right font-mono-tabular text-[#E8C966]">
                                %{sp.ctr}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}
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
                        package_tier: 'none',
                        package_duration_days: '',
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
                        <th className="px-4 py-3 font-medium">Paket Durumu</th>
                        <th className="px-4 py-3 font-medium">Paket İşlemleri</th>
                        <th className="px-4 py-3 font-medium text-right">İşlem</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/[0.05]">
                      {servers.map((srv) => {
                        const tier: ServerPackageTier =
                          srv.package_tier ??
                          (srv.is_sponsored ? 'premium' : srv.is_featured ? 'featured' : 'none');
                        return (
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
                              {tier === 'premium' ? (
                                <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-[#D4AF37] text-[#08090D] text-[11px] font-bold">
                                  <Crown className="w-3 h-3" />
                                  <span>Premium</span>
                                </span>
                              ) : tier === 'featured' ? (
                                <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-amber-500/20 border border-amber-400/40 text-amber-300 text-[11px] font-semibold">
                                  <Sparkles className="w-3 h-3" />
                                  <span>Öne Çıkan</span>
                                </span>
                              ) : (
                                <span className="px-2.5 py-1 rounded bg-[#161A24] text-[#9A958C] text-[11px]">
                                  Normal
                                </span>
                              )}
                              {tier !== 'none' && srv.package_ends_at && (
                                <div className="text-[10px] font-mono-tabular text-[#9A958C] mt-1">
                                  Bitiş: {formatDateTimeTr(srv.package_ends_at)}
                                </div>
                              )}
                            </td>
                            <td className="px-4 py-3">
                              <div className="flex flex-wrap gap-1.5">
                                {tier !== 'premium' && (
                                  <button
                                    type="button"
                                    onClick={() => handleSetServerPackageTier(srv, 'premium')}
                                    className="px-2.5 py-1 rounded bg-[#D4AF37]/15 border border-[#D4AF37]/40 text-[#E8C966] text-[11px] font-medium hover:bg-[#D4AF37] hover:text-[#08090D] cursor-pointer"
                                  >
                                    Premium Yap
                                  </button>
                                )}
                                {tier !== 'featured' && (
                                  <button
                                    type="button"
                                    onClick={() => handleSetServerPackageTier(srv, 'featured')}
                                    className="px-2.5 py-1 rounded bg-amber-500/15 border border-amber-400/30 text-amber-300 text-[11px] font-medium hover:bg-amber-400 hover:text-[#08090D] cursor-pointer"
                                  >
                                    Öne Çıkan Yap
                                  </button>
                                )}
                                {tier !== 'none' && (
                                  <button
                                    type="button"
                                    onClick={() => handleSetServerPackageTier(srv, 'none')}
                                    className="px-2.5 py-1 rounded bg-rose-500/15 border border-rose-500/30 text-rose-300 text-[11px] font-medium hover:bg-rose-600 hover:text-white cursor-pointer"
                                  >
                                    Paketi İptal Et
                                  </button>
                                )}
                              </div>
                            </td>
                            <td className="px-4 py-3 text-right space-x-2">
                              <button
                                type="button"
                                onClick={() =>
                                  setEditingServer({
                                    ...srv,
                                    package_tier: tier,
                                    package_duration_days: '',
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
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {/* TAB 3B: EXPIRED SERVERS */}
            {tab === 'expired_servers' && (
              <div className="space-y-4">
                <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                  <div>
                    <h2 className="text-sm font-semibold text-[#F5F2EB]">
                      Süresi Dolan Sunucular ({expiredTotal})
                    </h2>
                    <p className="text-xs text-[#9A958C] mt-0.5">
                      14 günlük yayın süresi dolduğu için otomatik yayından kaldırılan sunucular. Tüm istatistikleri korunur.
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        setExpiredPage(1);
                        setExpiredSearch(expiredSearchInput.trim());
                      }}
                      className="flex items-center gap-1.5"
                    >
                      <div className="relative">
                        <Search className="w-3.5 h-3.5 text-[#7D786F] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                        <input
                          type="text"
                          value={expiredSearchInput}
                          onChange={(e) => setExpiredSearchInput(e.target.value)}
                          placeholder="Sunucu veya sahip ara..."
                          className="w-56 sm:w-64 rounded-lg bg-[#101218] border border-white/[0.1] pl-8 pr-3 py-2 text-xs text-white placeholder-[#7D786F] focus:outline-none focus:border-[#D4AF37]/60"
                        />
                      </div>
                      <button
                        type="submit"
                        className="px-3 py-2 rounded-lg bg-[#D4AF37] text-[#08090D] text-xs font-semibold cursor-pointer hover:bg-[#E8C966]"
                      >
                        Ara
                      </button>
                      {(expiredSearch || expiredSearchInput) && (
                        <button
                          type="button"
                          onClick={() => {
                            setExpiredSearchInput('');
                            setExpiredSearch('');
                            setExpiredPage(1);
                          }}
                          className="px-2.5 py-2 rounded-lg bg-[#161A24] border border-white/[0.08] text-xs text-[#D1CCC2] hover:text-white cursor-pointer"
                        >
                          Temizle
                        </button>
                      )}
                    </form>

                    <select
                      value={expiredSort}
                      onChange={(e) => {
                        setExpiredSort(
                          e.target.value as
                            | 'expired_desc'
                            | 'expired_asc'
                            | 'published_desc'
                            | 'votes_desc'
                            | 'views_desc'
                            | 'name_asc'
                        );
                        setExpiredPage(1);
                      }}
                      className="rounded-lg bg-[#101218] border border-white/[0.1] px-3 py-2 text-xs text-[#E8E6E1] focus:outline-none focus:border-[#D4AF37]/60"
                    >
                      <option value="expired_desc">En Son Süresi Dolanlar</option>
                      <option value="expired_asc">İlk Süresi Dolanlar</option>
                      <option value="published_desc">En Yeni Yayınlananlar</option>
                      <option value="votes_desc">En Çok Oy Alanlar</option>
                      <option value="views_desc">En Çok Görüntülenenler</option>
                      <option value="name_asc">Alfabetik (A-Z)</option>
                    </select>

                    <button
                      type="button"
                      onClick={loadExpiredServers}
                      disabled={expiredLoading}
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#161A24] border border-white/[0.08] text-xs text-[#D1CCC2] hover:border-white/20 cursor-pointer disabled:opacity-50"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${expiredLoading ? 'animate-spin' : ''}`} />
                      <span>Yenile</span>
                    </button>
                  </div>
                </div>

                <div className="rounded-xl bg-[#101218] border border-white/[0.08] overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-[#0B0D13] text-[#9A958C]">
                      <tr>
                        <th className="px-4 py-3 font-medium">Sunucu Adı</th>
                        <th className="px-4 py-3 font-medium">Sunucu Sahibi</th>
                        <th className="px-4 py-3 font-medium">İlk Yayın Tarihi</th>
                        <th className="px-4 py-3 font-medium">Yayın Bitiş Tarihi</th>
                        <th className="px-4 py-3 font-medium">Süresinin Dolduğu Tarih</th>
                        <th className="px-4 py-3 font-medium">Oy &amp; Görüntülenme</th>
                        <th className="px-4 py-3 font-medium">Sunucu Durumu</th>
                        <th className="px-4 py-3 font-medium text-right">İşlemler</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/[0.05]">
                      {expiredLoading && expiredServers.length === 0 ? (
                        <tr>
                          <td colSpan={8} className="px-4 py-10 text-center text-[#9A958C]">
                            Süresi dolan sunucular yükleniyor...
                          </td>
                        </tr>
                      ) : expiredServers.length === 0 ? (
                        <tr>
                          <td colSpan={8} className="px-4 py-10 text-center text-[#9A958C]">
                            {expiredSearch
                              ? 'Arama kriterinize uygun süresi dolmuş sunucu bulunamadı.'
                              : 'Şu anda 14 günlük yayın süresi dolmuş sunucu bulunmuyor.'}
                          </td>
                        </tr>
                      ) : (
                        expiredServers.map((srv) => {
                          const tier: ServerPackageTier =
                            srv.package_tier ??
                            (srv.is_sponsored ? 'premium' : srv.is_featured ? 'featured' : 'none');
                          const ownerPrimary =
                            srv.owner_full_name ||
                            (srv.owner_username ? `@${srv.owner_username}` : 'Sahip bilgisi yok');
                          const ownerSecondary =
                            srv.owner_username && srv.owner_full_name
                              ? `@${srv.owner_username}${srv.owner_email ? ` · ${srv.owner_email}` : ''}`
                              : srv.owner_email || null;

                          return (
                            <tr key={srv.id} className="hover:bg-white/[0.02]">
                              <td className="px-4 py-3">
                                <div className="font-medium text-[#F5F2EB]">{srv.name}</div>
                                <div className="text-[11px] text-[#7D786F]">
                                  {srv.server_type} · {srv.level_range}
                                </div>
                              </td>
                              <td className="px-4 py-3">
                                <div className="text-[#E8E6E1]">{ownerPrimary}</div>
                                {ownerSecondary && (
                                  <div className="text-[11px] text-[#7D786F] truncate max-w-[190px]">
                                    {ownerSecondary}
                                  </div>
                                )}
                              </td>
                              <td className="px-4 py-3 font-mono-tabular text-[#D1CCC2] whitespace-nowrap">
                                {srv.published_at ? formatDateTimeTr(srv.published_at) : '—'}
                              </td>
                              <td className="px-4 py-3 font-mono-tabular text-[#D1CCC2] whitespace-nowrap">
                                {srv.listing_ends_at ? formatDateTimeTr(srv.listing_ends_at) : '—'}
                              </td>
                              <td className="px-4 py-3 font-mono-tabular text-amber-300 whitespace-nowrap">
                                {srv.expired_at ? formatDateTimeTr(srv.expired_at) : '—'}
                              </td>
                              <td className="px-4 py-3 whitespace-nowrap">
                                <div className="font-mono-tabular text-[#F5F2EB]">
                                  {(srv.votes || 0).toLocaleString('tr-TR')} oy
                                </div>
                                <div className="font-mono-tabular text-[11px] text-[#9A958C]">
                                  {(srv.detail_views || 0).toLocaleString('tr-TR')} görüntülenme
                                </div>
                              </td>
                              <td className="px-4 py-3 whitespace-nowrap">
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-rose-500/15 border border-rose-500/30 text-rose-300 text-[11px] font-medium">
                                  Süresi Doldu
                                </span>
                                <div className="text-[11px] text-[#9A958C] mt-1">
                                  {getStatusLabel(srv.status)}
                                </div>
                              </td>
                              <td className="px-4 py-3 text-right">
                                <div className="flex flex-wrap items-center justify-end gap-1.5">
                                  <button
                                    type="button"
                                    disabled={republishingServerId === srv.id}
                                    onClick={() => handleRepublishExpiredServer(srv)}
                                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-semibold cursor-pointer disabled:opacity-50"
                                  >
                                    <RefreshCw
                                      className={`w-3 h-3 ${republishingServerId === srv.id ? 'animate-spin' : ''}`}
                                    />
                                    <span>
                                      {republishingServerId === srv.id
                                        ? 'Yayına Alınıyor...'
                                        : 'Yeniden Yayına Al'}
                                    </span>
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setEditingServer({
                                        ...srv,
                                        package_tier: tier,
                                        package_duration_days: '',
                                        opening_date: toIstanbulDateTimeLocal(srv.opening_date),
                                      })
                                    }
                                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded bg-[#161A24] border border-white/[0.1] text-[#E8C966] text-[11px] font-medium hover:border-[#D4AF37]/50 cursor-pointer"
                                  >
                                    <Eye className="w-3 h-3" />
                                    <span>Sunucuyu Görüntüle</span>
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setDeleteExpiredServerModal({
                                        id: srv.id,
                                        name: srv.name,
                                        server_type: srv.server_type,
                                        votes: srv.votes || 0,
                                        detail_views: srv.detail_views || 0,
                                      })
                                    }
                                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded bg-rose-500/15 border border-rose-500/30 text-rose-300 text-[11px] font-medium hover:bg-rose-600 hover:text-white cursor-pointer"
                                  >
                                    <Trash2 className="w-3 h-3" />
                                    <span>Kalıcı Sil</span>
                                  </button>
                                </div>
                              </td>
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                </div>

                {expiredTotalPages > 1 && (
                  <div className="flex items-center justify-between rounded-xl bg-[#101218] border border-white/[0.08] px-4 py-3 text-xs">
                    <span className="text-[#9A958C]">
                      Toplam <span className="font-mono-tabular text-[#F5F2EB]">{expiredTotal}</span> kayıt · Sayfa{' '}
                      <span className="font-mono-tabular text-[#E8C966]">{expiredPage}</span> /{' '}
                      <span className="font-mono-tabular">{expiredTotalPages}</span>
                    </span>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={expiredPage <= 1 || expiredLoading}
                        onClick={() => setExpiredPage((p) => Math.max(1, p - 1))}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#161A24] border border-white/[0.08] text-[#D1CCC2] hover:border-white/25 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                      >
                        <ChevronLeft className="w-3.5 h-3.5" />
                        <span>Önceki</span>
                      </button>
                      <button
                        type="button"
                        disabled={expiredPage >= expiredTotalPages || expiredLoading}
                        onClick={() => setExpiredPage((p) => Math.min(expiredTotalPages, p + 1))}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#161A24] border border-white/[0.08] text-[#D1CCC2] hover:border-white/25 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                      >
                        <span>Sonraki</span>
                        <ChevronRight className="w-3.5 h-3.5" />
                      </button>
                    </div>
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
                      Yeni Paket / Kampanya Oluştur
                    </h3>
                  </div>
                  <select
                    value={bannerPkgId}
                    onChange={(e) => setBannerPkgId(e.target.value)}
                    className="w-full rounded-lg bg-[#08090D] border border-white/[0.1] px-3 py-2 text-xs text-white"
                  >
                    {packages.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} — {formatTL(p.price_tl)} ({p.duration_days} Gün)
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
                  <div>
                    <label className="block text-[11px] text-[#9A958C] mb-1">
                      Reklam Başlığı
                    </label>
                    <input
                      type="text"
                      required
                      value={bannerTitle}
                      onChange={(e) => setBannerTitle(e.target.value)}
                      placeholder="Reklam Başlığı"
                      className="w-full rounded-lg bg-[#08090D] border border-white/[0.1] px-3 py-2 text-xs text-white"
                    />
                  </div>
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
                    Kampanyayı Yayınla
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
                              <div className="flex flex-wrap items-center gap-2">
                                <label className="text-[11px] text-[#9A958C] shrink-0">
                                  Reklam Başlığı:
                                </label>
                                <input
                                  type="text"
                                  value={campaignTitleDrafts[String(c.id)] ?? c.banner_title ?? ''}
                                  onChange={(e) =>
                                    setCampaignTitleDrafts((prev) => ({
                                      ...prev,
                                      [String(c.id)]: e.target.value,
                                    }))
                                  }
                                  placeholder="Reklam Başlığı"
                                  className="flex-1 min-w-[160px] rounded bg-[#08090D] border border-white/[0.1] px-2 py-1 text-xs text-[#F5F2EB]"
                                />
                                <button
                                  type="button"
                                  disabled={campaignSavingId === c.id}
                                  onClick={() => void handleSaveCampaignTitle(c)}
                                  className="px-2.5 py-1 rounded bg-[#161A24] border border-[#D4AF37]/40 text-[#E8C966] hover:bg-[#D4AF37] hover:text-[#08090D] text-[11px] font-semibold cursor-pointer disabled:opacity-50"
                                >
                                  {campaignSavingId === c.id ? 'Kaydediliyor...' : 'Başlığı Kaydet'}
                                </button>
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
                          <th className="px-4 py-3 font-medium">Paket &amp; Tutar</th>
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

            {/* TAB: REKLAM SİPARİŞLERİ (5 ÜRÜN & SABİT 7 GÜN YAYIN) */}
            {tab === 'orders' && (
              <div className="space-y-6">
                <div className="rounded-xl bg-[#101218] border border-white/[0.08] p-5 text-xs text-[#9A958C] space-y-1.5">
                  <div className="font-semibold text-[#F5F2EB]">
                    Reklam Siparişleri Yönetimi (Sabit 7 Gün Yayın · Paket Senkronizasyonu)
                  </div>
                  <p>
                    Kullanıcıların <span className="text-[#E8C966]">/reklam</span> sayfasından oluşturduğu
                    siparişler alanları 24 saat rezerve eder. Ödemeyi onaylayıp yayına aldığınızda
                    yayın süresi sistem tarafından otomatik olarak <strong className="text-[#E8C966]">7 gün</strong>{' '}
                    şeklinde hesaplanır ve süre dolduğunda reklam otomatik yayından kaldırılır.{' '}
                    <strong className="text-[#F5F2EB]">Yan + Üst Reklam Paketi</strong> kalemleri
                    (Üst Banner, Sol Sidebar, Sağ Sidebar) birlikte yönetilir.
                  </p>
                </div>

                <div className="flex flex-wrap gap-2">
                  {(
                    [
                      { key: 'all', label: `Tümü (${adOrders.length})` },
                      {
                        key: 'pending_payment',
                        label: `Ödeme Bekleyen (${adOrders.filter((o) => o.order_status === 'pending_payment').length})`,
                      },
                      {
                        key: 'awaiting_approval',
                        label: `Onay Bekleyen (${adOrders.filter((o) => o.order_status === 'awaiting_approval').length})`,
                      },
                      {
                        key: 'active',
                        label: `Yayında (${adOrders.filter((o) => o.order_status === 'active').length})`,
                      },
                      {
                        key: 'paused',
                        label: `Yayından Kaldırılan (${adOrders.filter((o) => o.order_status === 'paused').length})`,
                      },
                      {
                        key: 'rejected',
                        label: `Reddedilen (${adOrders.filter((o) => o.order_status === 'rejected').length})`,
                      },
                      {
                        key: 'cancelled',
                        label: `İptal (${adOrders.filter((o) => o.order_status === 'cancelled').length})`,
                      },
                      {
                        key: 'expired',
                        label: `Süresi Dolan (${adOrders.filter((o) => o.order_status === 'expired').length})`,
                      },
                    ] as const
                  ).map((f) => (
                    <button
                      key={f.key}
                      type="button"
                      onClick={() => setOrderFilter(f.key)}
                      className={`px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer border ${
                        orderFilter === f.key
                          ? 'bg-[#D4AF37] text-[#08090D] border-[#D4AF37] font-semibold'
                          : 'bg-[#101218] text-[#B8B2A6] border-white/[0.08] hover:border-white/[0.2]'
                      }`}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>

                {adOrders.filter((o) => orderFilter === 'all' || o.order_status === orderFilter).length === 0 ? (
                  <div className="rounded-xl bg-[#101218] border border-white/[0.08] p-10 text-center text-sm text-[#9A958C]">
                    Bu filtrede reklam siparişi bulunmuyor.
                  </div>
                ) : (
                  <div className="space-y-4">
                    {adOrders
                      .filter((o) => orderFilter === 'all' || o.order_status === orderFilter)
                      .map((order) => {
                        const busy = orderSavingId === order.id;
                        const canConfirmPayment =
                          order.payment_status === 'pending' &&
                          (order.order_status === 'pending_payment' ||
                            order.order_status === 'awaiting_approval');
                        const canActivateWithPaid =
                          order.payment_status === 'paid' &&
                          (order.order_status === 'pending_payment' ||
                            order.order_status === 'awaiting_approval' ||
                            order.order_status === 'paused');
                        const canPause = order.order_status === 'active';
                        const canRejectOrCancel =
                          order.order_status === 'pending_payment' ||
                          order.order_status === 'awaiting_approval' ||
                          order.order_status === 'active' ||
                          order.order_status === 'paused';

                        const orderStatusBadge =
                          order.order_status === 'active'
                            ? 'bg-emerald-500/15 text-emerald-300'
                            : order.order_status === 'awaiting_approval'
                              ? 'bg-amber-500/15 text-amber-300'
                              : order.order_status === 'pending_payment'
                                ? 'bg-[#D4AF37]/15 text-[#E8C966]'
                                : order.order_status === 'paused'
                                  ? 'bg-amber-500/15 text-amber-300'
                                  : order.order_status === 'rejected'
                                    ? 'bg-rose-500/15 text-rose-300'
                                    : 'bg-zinc-500/20 text-zinc-300';

                        const paymentBadge =
                          order.payment_status === 'paid'
                            ? 'bg-emerald-500/10 text-emerald-300'
                            : order.payment_status === 'failed' || order.payment_status === 'rejected'
                              ? 'bg-rose-500/10 text-rose-300'
                              : order.payment_status === 'cancelled'
                                ? 'bg-zinc-500/15 text-zinc-300'
                                : 'bg-amber-500/10 text-amber-300';

                        const draft = orderScheduleDrafts[order.id] ?? {
                          starts_at: order.starts_at ? toIstanbulDateTimeLocal(order.starts_at) : '',
                        };
                        const items = order.items ?? [];
                        const computedStartsMs = draft.starts_at
                          ? parseTimestampUtcMs(fromIstanbulDateTimeLocal(draft.starts_at) || draft.starts_at)
                          : null;
                        const previewEndsIso =
                          computedStartsMs !== null
                            ? new Date(computedStartsMs + 7 * 86400000).toISOString()
                            : order.ends_at;

                        return (
                          <div
                            key={order.id}
                            className="rounded-xl bg-[#101218] border border-white/[0.08] p-5 space-y-4"
                          >
                            <div className="flex flex-col lg:flex-row gap-5 justify-between">
                              <div className="flex flex-col sm:flex-row gap-4 min-w-0 flex-1">
                                <div className="w-full sm:w-44 h-28 rounded-lg overflow-hidden bg-[#08090D] border border-white/[0.08] shrink-0">
                                  <ResilientImage
                                    src={order.image_url}
                                    alt={order.ad_title || order.server_name}
                                    fallbackTitle={order.server_name}
                                    useBearerAuth
                                    className={`w-full h-full ${isGifUrl(order.image_url) ? 'object-contain' : 'object-cover'}`}
                                  />
                                </div>

                                <div className="space-y-2.5 min-w-0 flex-1">
                                  <div className="flex flex-wrap items-center gap-2 text-xs">
                                    <span className="font-mono-tabular font-bold text-[#E8C966]">
                                      {order.order_code}
                                    </span>
                                    <span className="font-display text-sm font-bold text-[#F5F2EB]">
                                      {order.server_name}
                                    </span>
                                    <span className="text-[#9A958C]">· {order.product_name_snapshot}</span>
                                    <span className="font-mono-tabular font-semibold text-[#E8C966]">
                                      {formatTL(order.price_tl)}
                                    </span>
                                    <span className="px-2 py-0.5 rounded bg-[#D4AF37]/15 text-[#E8C966] font-mono-tabular text-[10px] font-semibold">
                                      Sabit 7 Gün
                                    </span>
                                    {order.image_url && (
                                      <span
                                        className={`px-2 py-0.5 rounded text-[10px] font-semibold border ${
                                          isGifUrl(order.image_url)
                                            ? 'bg-[#D4AF37]/15 border-[#D4AF37]/35 text-[#E8C966]'
                                            : 'bg-[#161A24] border-white/[0.08] text-[#9A958C]'
                                        }`}
                                      >
                                        {isGifUrl(order.image_url) ? 'Animasyonlu GIF' : 'Statik Görsel'}
                                      </span>
                                    )}
                                  </div>

                                  <div className="flex flex-wrap items-center gap-2 text-[11px]">
                                    <span className={`px-2 py-0.5 rounded font-semibold ${orderStatusBadge}`}>
                                      Sipariş: {getStatusLabel(order.order_status)}
                                    </span>
                                    <span className={`px-2 py-0.5 rounded font-medium ${paymentBadge}`}>
                                      Ödeme: {getStatusLabel(order.payment_status)}
                                    </span>
                                    <span className="px-2 py-0.5 rounded bg-[#161A24] border border-white/[0.08] font-mono-tabular text-[#D1CCC2]">
                                      Gösterim: {order.impressions ?? 0} · Tık: {order.clicks ?? 0} · CTR: %{order.ctr ?? 0} · Aktif: {order.active_days ?? 0}g
                                    </span>
                                  </div>

                                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-1 text-[11px] text-[#9A958C]">
                                    <div>
                                      Müşteri: <span className="text-[#E8E6E1]">@{order.user_username || order.user_id}</span>{' '}
                                      {order.user_email ? `(${order.user_email})` : ''}
                                    </div>
                                    <div>
                                      İletişim:{' '}
                                      {order.contact_name ? (
                                        <>
                                          <span className="text-[#E8E6E1]">{order.contact_name}</span> ·{' '}
                                        </>
                                      ) : null}
                                      <span className="text-[#E8E6E1]">{order.contact_info}</span>
                                    </div>
                                    <div>
                                      Ödeme / Gönderen:{' '}
                                      <span className="text-[#E8E6E1]">
                                        {order.payment_method === 'eft' ? 'EFT' : 'Havale'} — {order.sender_name}
                                      </span>
                                    </div>
                                    <div>
                                      Hedef URL:{' '}
                                      <span className="text-[#D1CCC2] break-all">{order.target_url}</span>
                                    </div>
                                  </div>

                                  <div className="rounded-lg bg-[#08090D] border border-white/[0.06] p-2.5 space-y-1.5">
                                    <label className="block text-[10px] font-medium text-[#9A958C]">
                                      Reklam Başlığı
                                    </label>
                                    <div className="flex flex-wrap items-center gap-2">
                                      <input
                                        type="text"
                                        value={orderTitleDrafts[order.id] ?? order.ad_title ?? ''}
                                        onChange={(e) =>
                                          setOrderTitleDrafts((prev) => ({
                                            ...prev,
                                            [order.id]: e.target.value,
                                          }))
                                        }
                                        placeholder="Reklam Başlığı"
                                        className="flex-1 min-w-[180px] rounded bg-[#101218] border border-white/[0.1] px-2.5 py-1.5 text-xs text-[#F5F2EB] focus:outline-none focus:border-[#D4AF37]"
                                      />
                                      <button
                                        type="button"
                                        disabled={busy || orderTitleSavingId === order.id}
                                        onClick={() => void handleSaveAdOrderTitle(order)}
                                        className="px-3 py-1.5 rounded bg-[#D4AF37] hover:bg-[#E8C966] text-[#08090D] text-[11px] font-semibold cursor-pointer disabled:opacity-50 shrink-0"
                                      >
                                        {orderTitleSavingId === order.id ? 'Kaydediliyor...' : 'Başlığı Kaydet'}
                                      </button>
                                    </div>
                                    {order.ad_description && (
                                      <div className="text-[11px] text-[#9A958C]">
                                        {order.ad_description}
                                      </div>
                                    )}
                                  </div>

                                  {/* Itemized Areas inside Order */}
                                  {items.length > 0 && (
                                    <div className="rounded-lg bg-[#08090D] border border-white/[0.06] p-3 space-y-2">
                                      <div className="text-[11px] font-semibold text-[#E8C966]">
                                        Sipariş Alan Kalemleri ({items.length}) · Sabit 7 Gün
                                      </div>
                                      <div className="space-y-1.5">
                                        {items.map((item) => {
                                          const isWideItem =
                                            item.area_key === 'top_banner' ||
                                            item.area_key === 'left_sidebar' ||
                                            item.area_key === 'right_sidebar';
                                          const itemImg = (item.image_url || '').trim();
                                          const itemIsGif = isGifUrl(itemImg);
                                          return (
                                            <div
                                              key={item.id}
                                              className="flex flex-wrap items-center justify-between gap-2 bg-[#101218] border border-white/[0.05] rounded px-2.5 py-2 text-[11px]"
                                            >
                                              <div className="flex items-center gap-2.5 min-w-0">
                                                {itemImg && (
                                                  <div className="w-16 h-10 rounded overflow-hidden bg-[#08090D] border border-white/[0.08] shrink-0">
                                                    <ResilientImage
                                                      src={itemImg}
                                                      alt={item.area_name_snapshot}
                                                      fallbackTitle={item.area_name_snapshot}
                                                      useBearerAuth
                                                      className={`w-full h-full ${itemIsGif ? 'object-contain' : 'object-cover'}`}
                                                    />
                                                  </div>
                                                )}
                                                <div className="min-w-0 space-y-0.5">
                                                  <div className="flex flex-wrap items-center gap-2">
                                                    <span className="font-semibold text-[#F5F2EB]">
                                                      {item.area_name_snapshot}
                                                    </span>
                                                    {isWideItem && (
                                                      <span className="px-1.5 py-0.5 rounded bg-[#D4AF37]/15 text-[#E8C966] text-[10px]">
                                                        Yan + Üst Paket (Birlikte)
                                                      </span>
                                                    )}
                                                    {itemImg && (
                                                      <span
                                                        className={`px-1.5 py-0.5 rounded text-[10px] font-semibold border ${
                                                          itemIsGif
                                                            ? 'bg-[#D4AF37]/15 border-[#D4AF37]/35 text-[#E8C966]'
                                                            : 'bg-[#161A24] border-white/[0.08] text-[#9A958C]'
                                                        }`}
                                                      >
                                                        {itemIsGif ? 'Animasyonlu GIF' : 'Statik Görsel'}
                                                      </span>
                                                    )}
                                                    <span className="text-[#9A958C]">
                                                      7 Gün (Sabit) · {formatTL(item.unit_price_tl)}
                                                    </span>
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
                                                  <div className="font-mono-tabular text-[10px] text-[#9A958C]">
                                                    Gösterim: {item.impressions ?? 0} · Tık: {item.clicks ?? 0} · CTR: %{item.ctr ?? 0}
                                                    {item.starts_at && item.ends_at
                                                      ? ` · ${formatDateTimeTr(item.starts_at)} – ${formatDateTimeTr(item.ends_at)}`
                                                      : ''}
                                                  </div>
                                                </div>
                                              </div>

                                              <div className="flex items-center gap-1.5 shrink-0">
                                                {order.payment_status === 'paid' &&
                                                  item.item_status !== 'active' &&
                                                  item.item_status !== 'rejected' && (
                                                    <button
                                                      type="button"
                                                      disabled={busy}
                                                      onClick={() =>
                                                        handleReviewAdOrderItem(
                                                          order.id,
                                                          item.id,
                                                          'approve_and_activate'
                                                        )
                                                      }
                                                      className="px-2 py-1 rounded bg-emerald-600 hover:bg-emerald-500 text-white text-[10px] font-semibold cursor-pointer"
                                                    >
                                                      {isWideItem ? 'Paketi Yayına Al' : 'Alanı Yayına Al'}
                                                    </button>
                                                  )}
                                                {item.item_status === 'active' && (
                                                  <button
                                                    type="button"
                                                    disabled={busy}
                                                    onClick={() =>
                                                      handleReviewAdOrderItem(order.id, item.id, 'pause')
                                                    }
                                                    className="px-2 py-1 rounded bg-amber-600 hover:bg-amber-500 text-white text-[10px] font-semibold cursor-pointer"
                                                  >
                                                    {isWideItem ? 'Paketi Durdur' : 'Yayından Kaldır'}
                                                  </button>
                                                )}
                                                {item.item_status !== 'rejected' &&
                                                  item.item_status !== 'cancelled' && (
                                                    <button
                                                      type="button"
                                                      disabled={busy}
                                                      onClick={() =>
                                                        handleReviewAdOrderItem(order.id, item.id, 'reject')
                                                      }
                                                      className="px-2 py-1 rounded bg-rose-700 hover:bg-rose-600 text-white text-[10px] font-semibold cursor-pointer"
                                                    >
                                                      Reddet
                                                    </button>
                                                  )}
                                              </div>
                                            </div>
                                          );
                                        })}
                                      </div>
                                    </div>
                                  )}

                                  {/* Schedule Start Override + Automatic Fixed 7-Day End */}
                                  {(canConfirmPayment || canActivateWithPaid) && (
                                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1 items-end">
                                      <div>
                                        <label className="block text-[10px] text-[#9A958C] mb-1">
                                          Başlangıç Tarihi (Boş bırakılırsa onay anı)
                                        </label>
                                        <input
                                          type="datetime-local"
                                          value={draft.starts_at}
                                          onChange={(e) =>
                                            setOrderScheduleDrafts((prev) => ({
                                              ...prev,
                                              [order.id]: {
                                                starts_at: e.target.value,
                                              },
                                            }))
                                          }
                                          className="w-full rounded bg-[#08090D] border border-white/[0.1] px-2.5 py-1.5 text-[11px] font-mono-tabular text-white"
                                        />
                                      </div>
                                      <div className="rounded bg-[#08090D] border border-[#D4AF37]/25 px-3 py-1.5 text-[11px]">
                                        <div className="text-[10px] text-[#9A958C]">
                                          Otomatik Bitiş (Sabit +7 Gün)
                                        </div>
                                        <div className="font-mono-tabular font-semibold text-[#E8C966]">
                                          {previewEndsIso
                                            ? formatDateTimeTr(previewEndsIso)
                                            : 'Onaylandığı andan itibaren +7 gün'}
                                        </div>
                                      </div>
                                    </div>
                                  )}

                                  <div className="flex flex-wrap gap-x-4 gap-y-1 text-[11px] font-mono-tabular text-[#9A958C]">
                                    <span>Oluşturma: {formatDateTimeTr(order.created_at)}</span>
                                    {(order.order_status === 'pending_payment' ||
                                      order.order_status === 'awaiting_approval') &&
                                      order.reservation_expires_at && (
                                        <span className="text-[#E8C966]">
                                          24s Rezervasyon Sonu: {formatDateTimeTr(order.reservation_expires_at)}
                                        </span>
                                      )}
                                    {order.starts_at && order.ends_at && (
                                      <span className="text-emerald-300">
                                        Yayın ({order.duration_days} Gün): {formatDateTimeTr(order.starts_at)} –{' '}
                                        {formatDateTimeTr(order.ends_at)}
                                      </span>
                                    )}
                                  </div>

                                  {(order.rejection_reason || order.admin_note) && (
                                    <div className="rounded-lg bg-rose-950/30 border border-rose-500/25 px-3 py-1.5 text-[11px] text-rose-300">
                                      Not / Red Nedeni: {order.rejection_reason || order.admin_note}
                                    </div>
                                  )}
                                </div>
                              </div>

                              <div className="flex flex-wrap lg:flex-col items-end justify-start gap-2 shrink-0">
                                {canConfirmPayment && (
                                  <>
                                    <button
                                      type="button"
                                      disabled={busy}
                                      onClick={() => handleReviewAdOrder(order.id, 'confirm_payment')}
                                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#161A24] border border-emerald-500/40 text-emerald-300 hover:bg-emerald-600/20 text-xs font-semibold cursor-pointer disabled:opacity-50"
                                    >
                                      <CheckCheck className="w-3.5 h-3.5" />
                                      <span>Ödemeyi Onayla</span>
                                    </button>
                                    <button
                                      type="button"
                                      disabled={busy}
                                      onClick={() =>
                                        handleReviewAdOrder(order.id, 'approve_and_activate', {
                                          confirm_payment: true,
                                        })
                                      }
                                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
                                    >
                                      <PlayCircle className="w-3.5 h-3.5" />
                                      <span>Ödemeyi Onayla ve Yayına Al</span>
                                    </button>
                                    <button
                                      type="button"
                                      disabled={busy}
                                      onClick={() =>
                                        handleReviewAdOrder(order.id, 'fail_payment', {
                                          reason: 'Banka transferi doğrulanamadı.',
                                        })
                                      }
                                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#161A24] border border-rose-500/35 text-rose-300 hover:bg-rose-600/15 text-xs font-medium cursor-pointer disabled:opacity-50"
                                    >
                                      <ShieldAlert className="w-3.5 h-3.5" />
                                      <span>Ödeme Başarısız</span>
                                    </button>
                                  </>
                                )}

                                {canActivateWithPaid && (
                                  <button
                                    type="button"
                                    disabled={busy}
                                    onClick={() => handleReviewAdOrder(order.id, 'approve_and_activate')}
                                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
                                  >
                                    <PlayCircle className="w-3.5 h-3.5" />
                                    <span>
                                      {order.order_status === 'paused' ? 'Tekrar Yayına Al' : 'Onayla ve Yayına Al'}
                                    </span>
                                  </button>
                                )}

                                {canPause && (
                                  <button
                                    type="button"
                                    disabled={busy}
                                    onClick={() => handleReviewAdOrder(order.id, 'pause')}
                                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-500 text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
                                  >
                                    <PauseCircle className="w-3.5 h-3.5" />
                                    <span>Yayından Kaldır</span>
                                  </button>
                                )}

                                {canRejectOrCancel && (
                                  <div className="flex items-center gap-1.5">
                                    <button
                                      type="button"
                                      disabled={busy}
                                      onClick={() =>
                                        setRejectModal({
                                          type: 'ad_order',
                                          id: order.id,
                                          title: `${order.order_code} (${order.server_name}) Siparişini Reddet`,
                                          reason: '',
                                        })
                                      }
                                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-rose-700 hover:bg-rose-600 text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
                                    >
                                      <XCircle className="w-3.5 h-3.5" />
                                      <span>Reddet</span>
                                    </button>
                                    <button
                                      type="button"
                                      disabled={busy}
                                      onClick={() =>
                                        handleReviewAdOrder(order.id, 'cancel', {
                                          reason: 'Yönetici tarafından iptal edildi.',
                                        })
                                      }
                                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#161A24] border border-white/[0.1] text-[#D1CCC2] hover:border-white/30 text-xs cursor-pointer disabled:opacity-50"
                                    >
                                      <Ban className="w-3.5 h-3.5" />
                                      <span>İptal Et</span>
                                    </button>
                                  </div>
                                )}

                                {order.order_status === 'rejected' && (
                                  <button
                                    type="button"
                                    disabled={busy || deletingOrderId === order.id}
                                    onClick={() =>
                                      setDeleteOrderModal({
                                        id: order.id,
                                        order_code: order.order_code,
                                        server_name: order.server_name,
                                      })
                                    }
                                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                    <span>Sil</span>
                                  </button>
                                )}
                              </div>
                            </div>
                          </div>
                        );
                      })}
                  </div>
                )}
              </div>
            )}

            {/* TAB: REKLAM FİYATLARI (BAĞIMSIZ FİYAT YÖNETİMİ) */}
            {tab === 'ad_prices' && (
              <div className="space-y-6">
                <div className="rounded-xl bg-[#101218] border border-white/[0.08] p-5 space-y-1.5">
                  <div className="flex items-center gap-2 font-display text-base font-bold text-[#F5F2EB]">
                    <Banknote className="w-4 h-4 text-[#E8C966]" />
                    <span>Reklam Fiyatları Yönetimi</span>
                  </div>
                  <p className="text-xs text-[#9A958C] leading-relaxed">
                    Bu sayfadan yalnızca 5 reklam ürününün satış fiyatlarını (TL) yönetebilirsiniz.
                    Güncellenen fiyatlar veritabanına kaydedilir ve satın alma ekranı ile yeni
                    siparişlerde anında geçerli olur; daha önce oluşturulmuş siparişlerin tutarları
                    değişmez.
                  </p>
                </div>

                <div className="space-y-3">
                  {AD_PRODUCT_ORDER.map((productKey) =>
                    adProducts.find((p) => p.product_key === productKey)
                  )
                    .filter((p): p is AdminAdProduct => Boolean(p))
                    .map((product) => {
                      const pk = product.product_key as SellableAdProductKey;
                      const uiCfg = AD_PRODUCT_UI_CONFIGS[pk];
                      const draftValue = priceDrafts[product.product_key] ?? String(product.price_tl);
                      const isSaving = priceSavingKey === product.product_key;
                      const rowStatus = priceRowStatus[product.product_key];
                      const parsedDraft = Number(draftValue.trim().replace(',', '.'));
                      const isDirty =
                        draftValue.trim() !== '' &&
                        Number.isFinite(parsedDraft) &&
                        Math.round(parsedDraft * 100) / 100 !== Number(product.price_tl);

                      return (
                        <div
                          key={product.product_key}
                          className="rounded-xl bg-[#101218] border border-white/[0.08] p-4 sm:px-5 sm:py-4 space-y-3"
                        >
                          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                            {/* Left: Product Name & Scope Summary */}
                            <div className="lg:w-[40%] min-w-0 space-y-0.5">
                              <div className="font-display text-base font-bold text-[#F5F2EB]">
                                {product.name}
                              </div>
                              <div className="text-xs text-[#9A958C]">
                                {uiCfg?.locationSummary || product.product_key} · Sabit 7 Gün
                              </div>
                            </div>

                            {/* Center: Current Saved Selling Price */}
                            <div className="lg:w-[24%] flex items-center lg:flex-col lg:items-start justify-between gap-1 border-y lg:border-y-0 lg:border-x border-white/[0.06] py-2.5 lg:py-0 lg:px-5">
                              <span className="text-[11px] text-[#9A958C]">
                                Mevcut Satış Fiyatı
                              </span>
                              <span className="font-mono-tabular text-base sm:text-lg font-bold text-[#E8C966]">
                                {formatTL(product.price_tl)}
                              </span>
                            </div>

                            {/* Right: Price Input + Save Action */}
                            <form
                              onSubmit={(e) => {
                                e.preventDefault();
                                void handleSaveAdProductPrice(product);
                              }}
                              className="lg:flex-1 flex flex-col sm:flex-row sm:items-center justify-end gap-2.5"
                            >
                              <div className="relative flex-1 sm:max-w-[190px]">
                                <input
                                  type="number"
                                  min={0}
                                  step="any"
                                  required
                                  aria-label={`${product.name} yeni satış fiyatı (TL)`}
                                  value={draftValue}
                                  disabled={isSaving}
                                  onChange={(e) => {
                                    const val = e.target.value;
                                    setPriceDrafts((prev) => ({
                                      ...prev,
                                      [product.product_key]: val,
                                    }));
                                  }}
                                  className="w-full min-h-[40px] rounded-lg bg-[#08090D] border border-white/[0.12] focus:border-[#D4AF37] focus:outline-none pl-3 pr-10 py-2 text-sm font-mono-tabular text-[#F5F2EB]"
                                />
                                <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-xs font-semibold text-[#9A958C]">
                                  TL
                                </span>
                              </div>

                              <button
                                type="submit"
                                disabled={isSaving}
                                className={`min-h-[40px] px-4 py-2 rounded-lg text-xs font-semibold inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 transition-colors cursor-pointer disabled:opacity-50 ${
                                  isDirty
                                    ? 'bg-[#D4AF37] text-[#08090D] hover:bg-[#E8C966]'
                                    : 'bg-[#161A24] border border-[#D4AF37]/50 text-[#E8C966] hover:bg-[#D4AF37] hover:text-[#08090D]'
                                }`}
                              >
                                <Check className="w-3.5 h-3.5" />
                                <span>{isSaving ? 'Kaydediliyor...' : 'Kaydet'}</span>
                              </button>
                            </form>
                          </div>

                          {rowStatus && (
                            <div
                              className={`rounded-lg px-3 py-2 text-xs border ${
                                rowStatus.type === 'ok'
                                  ? 'bg-emerald-950/35 border-emerald-500/35 text-emerald-300'
                                  : 'bg-rose-950/35 border-rose-500/35 text-rose-300'
                              }`}
                            >
                              {rowStatus.text}
                            </div>
                          )}
                        </div>
                      );
                    })}
                </div>
              </div>
            )}

            {/* TAB 7: REKLAM ÜRÜNLERİ YÖNETİMİ (5 ÜRÜN · SABİT 7 GÜN) */}
            {tab === 'placements' && (
              <div className="space-y-6">
                <div className="rounded-xl bg-[#101218] border border-white/[0.08] p-5 text-xs text-[#9A958C] space-y-1.5">
                  <div className="font-semibold text-[#F5F2EB]">
                    Reklam Ürünleri Yönetimi (5 Satılabilir Ürün · Sabit 7 Günlük Yayın)
                  </div>
                  <p>
                    <strong className="text-[#E8C966]">Yan + Üst Reklam Paketi</strong> tek bir ürün
                    olarak yönetilir ve Üst Banner, Sol Sidebar ile Sağ Sidebar alanlarını birlikte
                    kontrol eder. Diğer 4 reklam ürünü bağımsız olarak yönetilir. Her ürünün
                    aktif/satış durumunu, kapasitesini ve doğrudan banner yayınını buradan
                    düzenleyebilir; fiyat güncellemeleri için sol menüdeki{' '}
                    <strong className="text-[#E8C966]">Reklam Fiyatları</strong> sekmesini
                    kullanabilirsiniz.
                  </p>
                </div>

                <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
                  {adProducts.map((product) => {
                    const direct = product.direct_placement;
                    const pk = product.product_key as SellableAdProductKey;
                    const uiCfg = AD_PRODUCT_UI_CONFIGS[pk];
                    const busy = placementSavingKey === product.product_key;
                    const occupancy = product.active_ads_count + product.reserved_ads_count;
                    const isWideBundle = pk === 'wide_package';

                    const startMs = direct?.starts_at ? parseTimestampUtcMs(direct.starts_at) : null;
                    const autoEndIso =
                      direct?.ends_at ||
                      (startMs !== null ? new Date(startMs + 7 * 86400000).toISOString() : null);

                    return (
                      <div
                        key={product.product_key}
                        className={`rounded-xl bg-[#101218] border p-5 space-y-4 ${
                          !product.is_active
                            ? 'border-rose-500/30 opacity-90'
                            : isWideBundle
                              ? 'border-[#D4AF37]/40 xl:col-span-2'
                              : 'border-white/[0.08]'
                        }`}
                      >
                        {/* Header & Toggles */}
                        <div className="flex flex-wrap items-start justify-between gap-3 pb-3 border-b border-white/[0.06]">
                          <div className="space-y-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="font-display text-base font-bold text-[#F5F2EB]">
                                {product.name}
                              </span>
                              {isWideBundle && (
                                <span className="px-2 py-0.5 rounded bg-[#D4AF37]/20 text-[#E8C966] text-[10px] font-semibold">
                                  3 Alan Birlikte Kontrol (Üst + Sol + Sağ)
                                </span>
                              )}
                              <span
                                className={`px-2 py-0.5 rounded text-[10px] font-semibold ${
                                  product.availability_status === 'Müsait'
                                    ? 'bg-emerald-500/15 text-emerald-300'
                                    : product.availability_status === 'Dolu'
                                      ? 'bg-rose-500/15 text-rose-300'
                                      : 'bg-zinc-500/20 text-zinc-300'
                                }`}
                              >
                                {product.availability_status} ({occupancy}/{product.max_concurrent_ads})
                              </span>
                            </div>
                            <div className="font-mono-tabular text-[11px] text-[#7D786F]">
                              {uiCfg?.locationSummary || product.product_key} · {product.dimensions_text} · Sabit 7 Gün
                            </div>
                          </div>

                          <div className="flex flex-wrap items-center gap-3 text-xs">
                            <label className="inline-flex items-center gap-1.5 cursor-pointer">
                              <input
                                type="checkbox"
                                checked={Boolean(product.is_active)}
                                disabled={busy}
                                onChange={(e) => {
                                  const next = e.target.checked;
                                  updateLocalAdProduct(product.product_key, { is_active: next });
                                  void handleSaveAdProduct(
                                    product,
                                    { is_active: next },
                                    `${product.name} ${next ? 'aktif edildi' : 'pasif yapıldı'}.`
                                  );
                                }}
                              />
                              <span className={product.is_active ? 'text-emerald-400 font-semibold' : 'text-rose-400'}>
                                {product.is_active ? 'Ürün Aktif' : 'Ürün Pasif'}
                              </span>
                            </label>

                            <label className="inline-flex items-center gap-1.5 cursor-pointer">
                              <input
                                type="checkbox"
                                checked={Boolean(product.is_for_sale)}
                                disabled={busy}
                                onChange={(e) => {
                                  const next = e.target.checked;
                                  updateLocalAdProduct(product.product_key, { is_for_sale: next });
                                  void handleSaveAdProduct(
                                    product,
                                    { is_for_sale: next },
                                    `${product.name} ${next ? 'satışa açıldı' : 'satışa kapatıldı'}.`
                                  );
                                }}
                              />
                              <span className={product.is_for_sale ? 'text-[#E8C966] font-semibold' : 'text-[#9A958C]'}>
                                {product.is_for_sale ? 'Satışa Açık' : 'Satış Kapalı'}
                              </span>
                            </label>
                          </div>
                        </div>

                        {placementCardStatus[product.product_key] && (
                          <div
                            className={`rounded-lg px-3 py-2 text-[11px] border ${
                              placementCardStatus[product.product_key].type === 'ok'
                                ? 'bg-emerald-950/35 border-emerald-500/35 text-emerald-300'
                                : 'bg-rose-950/35 border-rose-500/35 text-rose-300'
                            }`}
                          >
                            {placementCardStatus[product.product_key].text}
                          </div>
                        )}

                        {/* Live Product Stats */}
                        <div className="grid grid-cols-3 gap-2 text-xs">
                          <div className="rounded-lg bg-[#08090D] border border-white/[0.06] px-3 py-2">
                            <div className="text-[10px] text-[#9A958C]">Gösterim</div>
                            <div className="font-mono-tabular font-bold text-[#F5F2EB]">
                              {product.stats.impressions}
                            </div>
                          </div>
                          <div className="rounded-lg bg-[#08090D] border border-white/[0.06] px-3 py-2">
                            <div className="text-[10px] text-[#9A958C]">Tıklama</div>
                            <div className="font-mono-tabular font-bold text-[#F5F2EB]">
                              {product.stats.clicks}
                            </div>
                          </div>
                          <div className="rounded-lg bg-[#08090D] border border-white/[0.06] px-3 py-2">
                            <div className="text-[10px] text-[#9A958C]">CTR</div>
                            <div className="font-mono-tabular font-bold text-[#E8C966]">
                              %{product.stats.ctr}
                            </div>
                          </div>
                        </div>

                        {/* Fixed 7-Day Price (Read-only link to Pricing Tab) + Capacity */}
                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 items-end">
                          <div>
                            <label className="block text-[10px] text-[#9A958C] mb-1">
                              7 Günlük Satış Fiyatı
                            </label>
                            <div className="rounded-lg bg-[#08090D] border border-white/[0.06] px-2.5 py-1.5 flex items-center justify-between gap-2">
                              <span className="text-xs font-mono-tabular font-semibold text-[#E8C966]">
                                {formatTL(product.price_tl)}
                              </span>
                              <button
                                type="button"
                                onClick={() => setTab('ad_prices')}
                                className="text-[10px] text-[#D4AF37] hover:underline cursor-pointer whitespace-nowrap"
                              >
                                Fiyatı Değiştir
                              </button>
                            </div>
                          </div>
                          <div>
                            <label className="block text-[10px] text-[#9A958C] mb-1">
                              Sabit Yayın Süresi
                            </label>
                            <div className="rounded-lg bg-[#08090D] border border-white/[0.06] px-2.5 py-1.5 text-xs font-mono-tabular text-[#E8C966]">
                              7 Gün (Değiştirilemez)
                            </div>
                          </div>
                          <div>
                            <label className="block text-[10px] text-[#9A958C] mb-1">
                              Maks. Eşzamanlı Reklam
                            </label>
                            <input
                              type="number"
                              min={1}
                              max={20}
                              value={product.max_concurrent_ads}
                              onChange={(e) =>
                                updateLocalAdProduct(product.product_key, {
                                  max_concurrent_ads: Math.max(1, Number(e.target.value) || 1),
                                })
                              }
                              className="w-full rounded-lg bg-[#08090D] border border-white/[0.1] px-2.5 py-1.5 text-xs font-mono-tabular text-white"
                            />
                          </div>
                        </div>

                        {/* Active Order-backed Ads currently occupying this Product */}
                        {product.active_ads.length > 0 && (
                          <div className="rounded-lg bg-[#08090D] border border-[#D4AF37]/25 p-3 space-y-2">
                            <div className="text-[11px] font-semibold text-[#E8C966]">
                              Bu Üründeki Sipariş / Rezervasyonlar ({product.active_ads.length})
                            </div>
                            <div className="space-y-1.5">
                              {product.active_ads.map((ad) => (
                                <div
                                  key={`${ad.source}-${ad.id}`}
                                  className="flex flex-wrap items-center justify-between gap-2 rounded bg-[#101218] border border-white/[0.05] px-2.5 py-1.5 text-[11px]"
                                >
                                  <div className="min-w-0">
                                    <span className="font-semibold text-[#F5F2EB]">
                                      {ad.order_code ? `${ad.order_code} · ` : ''}
                                      {ad.server_name || ad.title}
                                    </span>
                                    <span className="text-[#9A958C] ml-1.5">({ad.status})</span>
                                    <div className="font-mono-tabular text-[10px] text-[#7D786F]">
                                      {ad.impressions} göst. · {ad.clicks} tık · %{ad.ctr}
                                      {ad.ends_at ? ` · Bitiş: ${formatDateTimeTr(ad.ends_at)}` : ''}
                                    </div>
                                  </div>
                                  {ad.source === 'order_item' && ad.order_id && (
                                    <div className="flex items-center gap-1.5">
                                      {ad.status === 'active' ? (
                                        <button
                                          type="button"
                                          onClick={() =>
                                            handleReviewAdOrderItem(ad.order_id!, ad.id, 'pause')
                                          }
                                          className="px-2 py-1 rounded bg-amber-600/20 border border-amber-500/40 text-amber-300 hover:bg-amber-600 hover:text-white text-[10px] font-semibold cursor-pointer"
                                        >
                                          Yayından Kaldır
                                        </button>
                                      ) : (
                                        <button
                                          type="button"
                                          onClick={() =>
                                            handleReviewAdOrderItem(
                                              ad.order_id!,
                                              ad.id,
                                              'approve_and_activate'
                                            )
                                          }
                                          className="px-2 py-1 rounded bg-emerald-600/20 border border-emerald-500/40 text-emerald-300 hover:bg-emerald-600 hover:text-white text-[10px] font-semibold cursor-pointer"
                                        >
                                          Tekrar Yayına Al
                                        </button>
                                      )}
                                    </div>
                                  )}
                                </div>
                              ))}
                            </div>
                          </div>
                        )}

                        {/* Direct Admin Banner & 7-Day Schedule Control */}
                        {direct && (
                          <div className="space-y-3 pt-2 border-t border-white/[0.06]">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span className="text-xs font-semibold text-[#D1CCC2]">
                                Doğrudan Yönetici Reklamı
                                {isWideBundle ? ' (3 Alana Birlikte Uygulanır)' : ''}
                              </span>
                              <div className="flex items-center gap-2">
                                <label className="inline-flex items-center gap-1.5 text-xs cursor-pointer">
                                  <input
                                    type="checkbox"
                                    checked={Boolean(direct.is_active)}
                                    onChange={(e) => {
                                      const nextActive = e.target.checked;
                                      updateLocalAdProductBanner(product.product_key, {
                                        is_active: nextActive,
                                        status: nextActive ? 'active' : 'inactive',
                                      });
                                    }}
                                  />
                                  <span className={direct.is_active ? 'text-emerald-400 font-semibold' : 'text-[#9A958C]'}>
                                    {direct.is_active ? 'Banner Yayında' : 'Banner Pasif'}
                                  </span>
                                </label>
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => {
                                    const nextActive = !direct.is_active;
                                    updateLocalAdProductBanner(product.product_key, {
                                      is_active: nextActive,
                                      status: nextActive ? 'active' : 'inactive',
                                    });
                                    const areaCreatives: Partial<
                                      Record<AdAreaKey, { image_url: string; title: string }>
                                    > = {};
                                    for (const dp of product.direct_placements || []) {
                                      if (dp.area_key) {
                                        areaCreatives[dp.area_key] = {
                                          image_url: dp.image_url || '',
                                          title: dp.title ?? '',
                                        };
                                      }
                                    }
                                    void handleSaveAdProduct(
                                      product,
                                      {
                                        banner_is_active: nextActive,
                                        status: nextActive ? 'active' : 'inactive',
                                        title: direct.title ?? '',
                                        subtitle: direct.subtitle ?? '',
                                        image_url: direct.image_url ?? '',
                                        target_url: direct.target_url ?? '',
                                        area_creatives:
                                          Object.keys(areaCreatives).length > 0
                                            ? areaCreatives
                                            : undefined,
                                      },
                                      nextActive
                                        ? `${product.name} 7 gün süreyle yayına alındı.`
                                        : `${product.name} yayından kaldırıldı.`
                                    );
                                  }}
                                  className={`px-2.5 py-1 rounded text-[11px] font-semibold cursor-pointer ${
                                    direct.is_active
                                      ? 'bg-amber-600/20 border border-amber-500/40 text-amber-300 hover:bg-amber-600 hover:text-white'
                                      : 'bg-emerald-600/20 border border-emerald-500/40 text-emerald-300 hover:bg-emerald-600 hover:text-white'
                                  }`}
                                >
                                  {direct.is_active ? 'Yayından Kaldır' : 'Tekrar Yayına Al (7 Gün)'}
                                </button>
                              </div>
                            </div>

                            {/* For wide_package show all 3 bundled area images; for single products show one image upload */}
                            {isWideBundle && (product.direct_placements?.length ?? 0) > 0 ? (
                              <div className="space-y-3">
                                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#9A958C]">
                                  <div>
                                    <div>Pakete Dahil 3 Alan Görselleri (Üst Banner + Sol Sidebar + Sağ Sidebar)</div>
                                    <div className="text-[10px] text-[#7D786F]">
                                      Desteklenen formatlar: JPG, PNG, WebP (maks. 4 MB) ve GIF / Animasyonlu GIF (maks. 6 MB)
                                    </div>
                                  </div>
                                  <label className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded bg-[#161A24] border border-white/[0.1] text-[#E8C966] cursor-pointer hover:border-[#D4AF37]">
                                    <ImagePlus className="w-3.5 h-3.5" />
                                    <span>
                                      {placementUploadingKey === product.product_key
                                        ? 'Yükleniyor...'
                                        : 'Üç Alana Ortak Görsel Yükle'}
                                    </span>
                                    <input
                                      type="file"
                                      accept=".jpg,.jpeg,.png,.webp,.gif,image/jpeg,image/png,image/webp,image/gif"
                                      className="hidden"
                                      onChange={(e) => {
                                        const f = e.target.files?.[0] ?? null;
                                        e.target.value = '';
                                        void handleAdProductImageUpload(product, f);
                                      }}
                                    />
                                  </label>
                                </div>
                                <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                                  {(product.direct_placements || []).map((dp) => {
                                    const ak = (dp.area_key || 'top_banner') as AdAreaKey;
                                    const areaDetail = product.area_details?.find((a) => a.area_key === ak);
                                    const upKey = `${product.product_key}:${ak}`;
                                    const fmtBadge = resolveCreativeFormatBadge(dp.image_url);
                                    return (
                                      <div
                                        key={dp.slot_key}
                                        className="rounded-lg bg-[#08090D] border border-white/[0.08] p-3 space-y-2"
                                      >
                                        <div className="flex items-center justify-between gap-2 text-[11px]">
                                          <span className="font-semibold text-[#F5F2EB]">
                                            {areaDetail?.name || dp.name}
                                          </span>
                                          <span className="font-mono-tabular text-[10px] text-[#9A958C]">
                                            {areaDetail?.dimensions_text || ''}
                                          </span>
                                        </div>
                                        {dp.image_url ? (
                                          <div className="space-y-1.5">
                                            <div className="w-full h-24 rounded border border-white/[0.08] bg-[#101218] overflow-hidden p-1">
                                              <ResilientImage
                                                src={dp.image_url}
                                                alt={areaDetail?.name || dp.name}
                                                useBearerAuth
                                                className="w-full h-full object-contain"
                                              />
                                            </div>
                                            {fmtBadge && (
                                              <div className="flex items-center justify-between gap-1.5">
                                                <span
                                                  className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-semibold border ${
                                                    fmtBadge.isAnimated
                                                      ? 'bg-[#D4AF37]/15 border-[#D4AF37]/40 text-[#E8C966]'
                                                      : 'bg-[#161A24] border-white/[0.08] text-[#9A958C]'
                                                  }`}
                                                >
                                                  {fmtBadge.label}
                                                </span>
                                              </div>
                                            )}
                                          </div>
                                        ) : (
                                          <div className="w-full h-20 rounded border border-dashed border-white/[0.1] bg-[#101218] flex items-center justify-center text-[10px] text-[#7D786F]">
                                            Görsel yok
                                          </div>
                                        )}
                                        <div>
                                          <label className="block text-[10px] text-[#9A958C] mb-1">
                                            Reklam Başlığı
                                          </label>
                                          <input
                                            type="text"
                                            value={dp.title || ''}
                                            onChange={(e) =>
                                              updateLocalAdProductAreaCreative(
                                                product.product_key,
                                                ak,
                                                { title: e.target.value }
                                              )
                                            }
                                            placeholder="Örn: Sezon Açılışı"
                                            className="w-full rounded bg-[#101218] border border-white/[0.1] px-2 py-1 text-[11px] text-white"
                                          />
                                        </div>
                                        <div className="flex items-center justify-between gap-2">
                                          <label className="inline-flex items-center gap-1 px-2 py-1 rounded bg-[#161A24] border border-white/[0.1] text-[10px] text-[#E8C966] cursor-pointer">
                                            <ImagePlus className="w-3 h-3" />
                                            <span>
                                              {placementUploadingKey === upKey
                                                ? 'Yükleniyor...'
                                                : dp.image_url
                                                  ? 'Değiştir'
                                                  : 'Görsel Yükle'}
                                            </span>
                                            <input
                                              type="file"
                                              accept=".jpg,.jpeg,.png,.webp,.gif,image/jpeg,image/png,image/webp,image/gif"
                                              className="hidden"
                                              onChange={(e) => {
                                                const f = e.target.files?.[0] ?? null;
                                                e.target.value = '';
                                                void handleAdProductImageUpload(product, f, ak);
                                              }}
                                            />
                                          </label>
                                          {dp.image_url && (
                                            <button
                                              type="button"
                                              onClick={() =>
                                                updateLocalAdProductAreaImage(product.product_key, ak, '')
                                              }
                                              className="px-2 py-1 rounded bg-[#161A24] border border-white/[0.08] text-[10px] text-rose-300 cursor-pointer"
                                            >
                                              Kaldır
                                            </button>
                                          )}
                                        </div>
                                      </div>
                                    );
                                  })}
                                </div>
                              </div>
                            ) : (
                              <div className="space-y-2">
                                <div className="flex items-center justify-between gap-2 text-[11px] text-[#9A958C]">
                                  <span>Reklam Görseli (JPG / PNG / WebP)</span>
                                  <div className="flex items-center gap-2">
                                    {direct.image_url && (
                                      <button
                                        type="button"
                                        onClick={() =>
                                          updateLocalAdProductBanner(product.product_key, { image_url: '' })
                                        }
                                        className="px-2 py-1 rounded bg-[#161A24] border border-white/[0.08] text-rose-300 hover:border-rose-400/50 cursor-pointer"
                                      >
                                        Görseli Kaldır
                                      </button>
                                    )}
                                    <label className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded bg-[#161A24] border border-white/[0.1] text-[#E8C966] cursor-pointer hover:border-[#D4AF37]">
                                      <ImagePlus className="w-3.5 h-3.5" />
                                      <span>
                                        {placementUploadingKey === product.product_key
                                          ? 'Yükleniyor...'
                                          : direct.image_url
                                            ? 'Görseli Değiştir'
                                            : 'Görsel Yükle'}
                                      </span>
                                      <input
                                        type="file"
                                        accept=".jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp"
                                        className="hidden"
                                        onChange={(e) => {
                                          const f = e.target.files?.[0] ?? null;
                                          e.target.value = '';
                                          void handleAdProductImageUpload(product, f);
                                        }}
                                      />
                                    </label>
                                  </div>
                                </div>

                                {direct.image_url ? (
                                  <div className="space-y-1.5">
                                    <div className="w-full h-28 rounded-lg border border-white/[0.08] bg-[#0B0D13] overflow-hidden p-1.5">
                                      <ResilientImage
                                        src={direct.image_url}
                                        alt={product.name}
                                        useBearerAuth
                                        className="w-full h-full object-contain"
                                      />
                                    </div>
                                    <span className="inline-block px-2 py-0.5 rounded text-[10px] font-medium bg-[#161A24] border border-white/[0.08] text-[#9A958C]">
                                      Statik Görsel (JPG / PNG / WebP)
                                    </span>
                                  </div>
                                ) : (
                                  <div className="w-full h-16 rounded-lg border border-dashed border-white/[0.1] bg-[#08090D] flex items-center justify-center text-[11px] text-[#7D786F]">
                                    Doğrudan banner görseli yok.
                                  </div>
                                )}
                              </div>
                            )}

                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                              <div>
                                <label className="block text-[10px] text-[#9A958C] mb-1">
                                  Reklam Başlığı
                                </label>
                                <input
                                  type="text"
                                  value={direct.title}
                                  onChange={(e) =>
                                    updateLocalAdProductBanner(product.product_key, {
                                      title: e.target.value,
                                    })
                                  }
                                  placeholder="Örn: Sezon Açılışı"
                                  className="w-full rounded-lg bg-[#08090D] border border-white/[0.1] px-2.5 py-1.5 text-xs text-white"
                                />
                              </div>
                              <div>
                                <label className="block text-[10px] text-[#9A958C] mb-1">
                                  Yönlendirme URL
                                </label>
                                <input
                                  type="text"
                                  value={direct.target_url}
                                  onChange={(e) =>
                                    updateLocalAdProductBanner(product.product_key, {
                                      target_url: e.target.value,
                                    })
                                  }
                                  placeholder="https://..."
                                  className="w-full rounded-lg bg-[#08090D] border border-white/[0.1] px-2.5 py-1.5 text-xs text-white"
                                />
                              </div>
                              <div>
                                <label className="block text-[10px] text-[#9A958C] mb-1">
                                  Başlangıç Tarihi
                                </label>
                                <input
                                  type="datetime-local"
                                  value={
                                    direct.starts_at
                                      ? toIstanbulDateTimeLocal(direct.starts_at)
                                      : ''
                                  }
                                  onChange={(e) =>
                                    updateLocalAdProductBanner(product.product_key, {
                                      starts_at: e.target.value || null,
                                    })
                                  }
                                  className="w-full rounded-lg bg-[#08090D] border border-white/[0.1] px-2.5 py-1.5 text-[11px] font-mono-tabular text-white"
                                />
                              </div>
                              <div>
                                <label className="block text-[10px] text-[#9A958C] mb-1">
                                  Otomatik Bitiş (Sabit +7 Gün)
                                </label>
                                <div className="rounded-lg bg-[#08090D] border border-white/[0.06] px-2.5 py-1.5 text-[11px] font-mono-tabular text-[#E8C966]">
                                  {autoEndIso ? formatDateTimeTr(autoEndIso) : 'Yayına alındığında +7 gün'}
                                </div>
                              </div>
                            </div>
                          </div>
                        )}

                        <div className="flex items-center justify-end pt-2 border-t border-white/[0.06]">
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleSaveAdProduct(product)}
                            className="px-4 py-2 rounded-lg bg-[#D4AF37] text-[#08090D] text-xs font-semibold cursor-pointer disabled:opacity-50"
                          >
                            {busy ? 'Kaydediliyor...' : 'Ürün Ayarlarını Kaydet'}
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
                      Her sayfa için görsel yükleyip başlık, açıklama ve hedef bağlantıyı girerek
                      kaydedebilirsiniz. Aktif edilen slider reklamları otomatik olarak 7 gün
                      yayında kalır ve süresi dolduğunda otomatik olarak pasife alınır.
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
                                  {cfg.recommendedSizeText}
                                </div>
                              </div>
                            </div>

                            <label className="inline-flex items-center gap-2 text-xs cursor-pointer">
                              <input
                                type="checkbox"
                                checked={Boolean(slot.is_active)}
                                disabled={placementSavingKey === slot.slot_key}
                                onChange={(e) =>
                                  void handleTogglePlacementActive(slot, e.target.checked)
                                }
                              />
                              <span
                                className={
                                  slot.is_active
                                    ? 'text-emerald-400 font-semibold'
                                    : 'text-[#9A958C]'
                                }
                              >
                                {placementSavingKey === slot.slot_key
                                  ? 'Kaydediliyor...'
                                  : slot.is_active
                                    ? 'Aktif'
                                    : 'Pasif'}
                              </span>
                            </label>
                          </div>

                          {placementCardStatus[slot.slot_key] && (
                            <div
                              className={`rounded-lg px-3 py-2 text-[11px] border ${
                                placementCardStatus[slot.slot_key].type === 'ok'
                                  ? 'bg-emerald-950/35 border-emerald-500/35 text-emerald-300'
                                  : 'bg-rose-950/35 border-rose-500/35 text-rose-300'
                              }`}
                            >
                              {placementCardStatus[slot.slot_key].text}
                            </div>
                          )}

                          {(slot.order_code || slot.reservation_status) && (
                            <div className="rounded-lg bg-[#08090D] border border-[#D4AF37]/30 px-3 py-2 text-[11px] space-y-0.5">
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <span className="font-mono-tabular font-semibold text-[#E8C966]">
                                  Sipariş: {slot.order_code || '—'} · {slot.order_server_name || ''}
                                </span>
                                <span className="text-[#D1CCC2]">
                                  {slot.reservation_status === 'reserved'
                                    ? '24s Ön Rezervasyon'
                                    : 'Aktif Sipariş'}
                                  {slot.order_payment_status
                                    ? ` · Ödeme: ${getStatusLabel(slot.order_payment_status)}`
                                    : ''}
                                </span>
                              </div>
                              <div className="text-[#9A958C]">
                                Müşteri: @{slot.order_username || '—'} · İletişim:{' '}
                                {slot.order_contact_info || '—'}
                                {slot.reservation_status === 'reserved' && slot.reservation_expires_at
                                  ? ` · Rezervasyon sonu: ${formatDateTimeTr(slot.reservation_expires_at)}`
                                  : ''}
                              </div>
                            </div>
                          )}

                          <p className="text-[11px] text-[#9A958C]">{cfg.description}</p>

                          <div className="space-y-2">
                            <div className="flex items-center justify-between gap-2 text-[11px] text-[#9A958C]">
                              <span>Slider Görseli</span>
                              <div className="flex items-center gap-2">
                                {slot.image_url && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      updateLocalPlacement(slot.slot_key, { image_url: '' })
                                    }
                                    className="px-2 py-1 rounded bg-[#161A24] border border-white/[0.08] text-rose-300 hover:border-rose-400/50 cursor-pointer"
                                  >
                                    Görseli Kaldır
                                  </button>
                                )}
                                <label className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded bg-[#161A24] border border-white/[0.1] text-[#E8C966] cursor-pointer hover:border-[#D4AF37]">
                                  <ImagePlus className="w-3.5 h-3.5" />
                                  <span>
                                    {placementUploadingKey === slot.slot_key
                                      ? 'Yükleniyor...'
                                      : slot.image_url
                                        ? 'Görseli Değiştir'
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
                            </div>
                            {slot.image_url ? (
                              <div className="w-full h-32 rounded-lg border border-white/[0.08] bg-[#0B0D13] overflow-hidden p-1.5">
                                <ResilientImage
                                  src={slot.image_url}
                                  alt={cfg.label}
                                  useBearerAuth
                                  className="w-full h-full object-contain"
                                />
                              </div>
                            ) : (
                              <div className="w-full h-20 rounded-lg border border-dashed border-white/[0.1] bg-[#08090D] flex items-center justify-center text-[11px] text-[#7D786F]">
                                Henüz görsel yüklenmedi.
                              </div>
                            )}
                          </div>

                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                            <div>
                              <label className="block text-[11px] text-[#9A958C] mb-1">
                                Reklam Başlığı
                              </label>
                              <input
                                type="text"
                                value={slot.title}
                                onChange={(e) =>
                                  updateLocalPlacement(slot.slot_key, { title: e.target.value })
                                }
                                placeholder="Örn: Kış Sezonu Açılışı"
                                className="w-full rounded-lg bg-[#08090D] border border-white/[0.1] px-3 py-2 text-xs text-white"
                              />
                            </div>
                            <div>
                              <label className="block text-[11px] text-[#9A958C] mb-1">
                                Hedef Bağlantı URL&apos;si
                              </label>
                              <input
                                type="text"
                                value={slot.target_url}
                                onChange={(e) =>
                                  updateLocalPlacement(slot.slot_key, { target_url: e.target.value })
                                }
                                placeholder="https://..."
                                className="w-full rounded-lg bg-[#08090D] border border-white/[0.1] px-3 py-2 text-xs text-white"
                              />
                            </div>
                          </div>

                          <div>
                            <label className="block text-[11px] text-[#9A958C] mb-1">
                              Açıklama (Opsiyonel)
                            </label>
                            <input
                              type="text"
                              value={slot.subtitle}
                              onChange={(e) =>
                                updateLocalPlacement(slot.slot_key, { subtitle: e.target.value })
                              }
                              placeholder="Kısa tanıtım açıklaması"
                              className="w-full rounded-lg bg-[#08090D] border border-white/[0.1] px-3 py-2 text-xs text-white"
                            />
                          </div>

                          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                            <div className="text-[11px] text-[#9A958C]">
                              {formatPlacementScheduleInfo(slot)}
                            </div>

                            <button
                              type="button"
                              disabled={placementSavingKey === slot.slot_key}
                              onClick={() => handleSavePlacement(slot)}
                              className="px-4 py-2 rounded-lg bg-[#D4AF37] text-[#08090D] text-xs font-semibold cursor-pointer disabled:opacity-50 shrink-0"
                            >
                              {placementSavingKey === slot.slot_key ? 'Kaydediliyor...' : 'Kaydet'}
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

            {/* TAB 9: SUNUCU PAKETLERİ & REKLAM ÜRÜNÜ YÖNETİMİ */}
            {tab === 'packages' && (
              <div className="space-y-8">
                {/* 2 Sunucu Listeleme Paketi (Öne Çıkan & Premium) */}
                <div className="space-y-4">
                  <div className="rounded-xl bg-[#101218] border border-[#D4AF37]/25 p-4 text-xs text-[#9A958C]">
                    <strong className="text-[#F5F2EB]">
                      Sunucu Listeleme Paketleri (Öne Çıkan ve Premium)
                    </strong>
                    <p className="mt-1">
                      Bu alandan <span className="text-amber-300 font-medium">Öne Çıkan</span> ve{' '}
                      <span className="text-[#E8C966] font-medium">Premium</span> sunucu paketlerinin
                      fiyatını, yayın süresini (gün), özelliklerini ve aktif satış durumunu
                      yönetebilirsiniz. Yapılan değişiklikler yalnızca yeni siparişlere uygulanır;
                      geçmiş sipariş ve ödeme tutarları korunur.
                    </p>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                    {packages
                      .filter((p) => p.slug === 'one-cikan' || p.slug === 'premium')
                      .map((pkg) => {
                        const isPremium = pkg.slug === 'premium';
                        return (
                          <div
                            key={pkg.id}
                            className={`rounded-xl p-5 space-y-4 flex flex-col justify-between border ${
                              !pkg.is_active
                                ? 'bg-[#101218] border-rose-500/35 opacity-80'
                                : isPremium
                                  ? 'bg-gradient-to-b from-[#17140D] to-[#101218] border-[#D4AF37]/60'
                                  : 'bg-[#101218] border-amber-500/30'
                            }`}
                          >
                            <div className="space-y-3">
                              <div className="flex items-center justify-between gap-2">
                                <div className="inline-flex items-center gap-2">
                                  {isPremium ? (
                                    <Crown className="w-4 h-4 text-[#D4AF37]" />
                                  ) : (
                                    <Sparkles className="w-4 h-4 text-amber-400" />
                                  )}
                                  <h3 className="font-display text-lg font-bold text-[#F5F2EB]">
                                    {pkg.name}
                                  </h3>
                                </div>
                                <span className="text-[11px] font-mono-tabular px-2.5 py-0.5 rounded bg-[#D4AF37]/15 text-[#E8C966] font-semibold">
                                  {pkg.duration_days} Gün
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
                                  {pkg.is_active ? 'Satışa Açık (Aktif)' : 'Satışa Kapalı (Pasif)'}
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
                                  setEditingPkg({ ...pkg });
                                  setPkgFeaturesText((pkg.features || []).join('\n'));
                                }}
                                className="flex-1 py-2 rounded-lg bg-[#161A24] border border-white/[0.1] text-xs font-medium text-[#E8E6E1] hover:border-[#D4AF37] cursor-pointer"
                              >
                                Fiyat / Süre Düzenle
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
                        );
                      })}
                  </div>
                </div>

                {/* 5 Reklam Ürünü Kısayolu */}
                <div className="pt-4 border-t border-white/[0.08]">
                  <div className="rounded-xl bg-[#101218] border border-[#D4AF37]/30 p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                    <div className="space-y-1">
                      <div className="font-display text-base font-bold text-[#F5F2EB]">
                        Görsel Reklam Ürünleri (5 Ürün · Sabit 7 Gün Yayın)
                      </div>
                      <p className="text-xs text-[#9A958C]">
                        Yan + Üst Reklam Paketi (Üst Banner, Sol Sidebar ve Sağ Sidebar birlikte),
                        Giriş Popup, Orta Alan, Liste İçi ve Footer Üstü reklam ürünlerinin 7 günlük
                        fiyatlarını, aktif/pasif durumlarını ve kapasitelerini Reklam Ürünleri
                        Yönetimi sekmesinden yönetebilirsiniz.
                      </p>
                    </div>
                    <div className="flex flex-wrap gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => setTab('ad_prices')}
                        className="px-4 py-2.5 rounded-lg bg-[#161A24] border border-[#D4AF37]/50 text-[#E8C966] hover:bg-[#D4AF37] hover:text-[#08090D] text-xs font-semibold whitespace-nowrap cursor-pointer transition-colors"
                      >
                        Reklam Fiyatları
                      </button>
                      <button
                        type="button"
                        onClick={() => setTab('placements')}
                        className="px-4 py-2.5 rounded-lg bg-[#D4AF37] text-[#08090D] text-xs font-semibold whitespace-nowrap cursor-pointer"
                      >
                        Reklam Ürünlerini Yönet
                      </button>
                    </div>
                  </div>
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
                          <label className="block text-xs text-[#9A958C] mb-1">
                            Yayın Süresi (Gün)
                          </label>
                          <input
                            type="number"
                            min={1}
                            max={3650}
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

      {/* Server Edit/Add Modal (accessible from both active Servers and Expired Servers tabs) */}
      {editingServer && (
        <div className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4">
          <form
            onSubmit={handleSaveServerModal}
            className="max-w-xl w-full rounded-xl bg-[#101218] border border-white/[0.12] p-6 space-y-4 max-h-[90vh] overflow-y-auto"
          >
            <div className="flex items-center justify-between gap-2">
              <h3 className="font-display text-lg font-bold text-[#F5F2EB]">
                {editingServer.id ? 'Sunucu Detayı / Düzenle' : 'Yeni Sunucu Ekle'}
              </h3>
              <button
                type="button"
                onClick={() => setEditingServer(null)}
                className="text-[#9A958C] hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {editingServer.listing_status === 'expired' && (
              <div className="rounded-lg bg-amber-500/10 border border-amber-500/30 p-3 space-y-1.5 text-xs">
                <div className="font-semibold text-amber-300">
                  Bu sunucunun 14 günlük yayın süresi dolmuş (yayından kaldırıldı).
                </div>
                <div className="text-[#D1CCC2] grid grid-cols-1 sm:grid-cols-3 gap-1.5 text-[11px] font-mono-tabular">
                  <div>
                    İlk Yayın: {editingServer.published_at ? formatDateTimeTr(editingServer.published_at) : '—'}
                  </div>
                  <div>
                    Bitiş: {editingServer.listing_ends_at ? formatDateTimeTr(editingServer.listing_ends_at) : '—'}
                  </div>
                  <div>
                    Dolum: {editingServer.expired_at ? formatDateTimeTr(editingServer.expired_at) : '—'}
                  </div>
                </div>
                <div className="text-[11px] text-[#9A958C]">
                  Değişiklikleri kaydetmek sunucuyu otomatik yayına almaz. Yeniden yayınlamak için &quot;Yeniden Yayına Al&quot; işlemini kullanın.
                </div>
              </div>
            )}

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
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1 border-t border-white/[0.06]">
              <div>
                <label className="block text-[11px] text-[#9A958C] mb-1">
                  Sunucu Paketi
                </label>
                <select
                  value={editingServer.package_tier || 'none'}
                  onChange={(e) =>
                    setEditingServer({
                      ...editingServer,
                      package_tier: e.target.value as ServerPackageTier,
                    })
                  }
                  className="w-full rounded-lg bg-[#08090D] border border-white/[0.1] px-3 py-2 text-xs text-white"
                >
                  <option value="none">Normal (Paketsiz)</option>
                  <option value="featured">Öne Çıkan</option>
                  <option value="premium">Premium</option>
                </select>
              </div>
              {(editingServer.package_tier === 'featured' ||
                editingServer.package_tier === 'premium') && (
                <div>
                  <label className="block text-[11px] text-[#9A958C] mb-1">
                    Süre (Gün · Boş bırakılırsa paket varsayılanı)
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={3650}
                    placeholder="Örn: 14"
                    value={editingServer.package_duration_days ?? ''}
                    onChange={(e) =>
                      setEditingServer({
                        ...editingServer,
                        package_duration_days: e.target.value,
                      })
                    }
                    className="w-full rounded-lg bg-[#08090D] border border-white/[0.1] px-3 py-2 text-xs font-mono-tabular text-white"
                  />
                </div>
              )}
            </div>
            {(() => {
              const openingIso =
                fromIstanbulDateTimeLocal(editingServer.opening_date || '') ||
                editingServer.opening_date ||
                null;
              const autoSeo = buildServerSeoMetadata({
                name: editingServer.name || 'Yeni Sunucu',
                slug: editingServer.slug || null,
                server_type: editingServer.server_type || 'Emek',
                level_range: editingServer.level_range || null,
                opening_date: openingIso,
                short_description: editingServer.short_description || null,
                cover_image: editingServer.cover_image || null,
                website_url: editingServer.website_url || null,
              });
              return (
                <div className="rounded-lg border border-[#D4AF37]/25 bg-[#08090D]/90 p-3 space-y-1.5 text-[11px]">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-[#E8C966]">Otomatik SEO Önizlemesi</span>
                    <span className="text-[#7D786F]">Kaydedildiğinde otomatik uygulanır</span>
                  </div>
                  <div className="font-mono-tabular text-emerald-400/90 truncate">
                    {autoSeo.canonicalUrl}
                  </div>
                  <div className="font-medium text-[#F5F2EB] leading-snug">{autoSeo.title}</div>
                  <div className="text-[#9A958C] leading-relaxed line-clamp-2">
                    {autoSeo.description}
                  </div>
                </div>
              );
            })()}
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

      {/* In-App Delete Rejected Ad Order Confirmation Modal */}
      {deleteOrderModal && (
        <div className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4">
          <div className="max-w-md w-full rounded-xl bg-[#101218] border border-rose-500/25 p-6 space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-rose-400">
                <Trash2 className="w-4 h-4" />
                <h3 className="font-display text-base font-bold text-[#F5F2EB]">
                  Reddedilen Siparişi Sil
                </h3>
              </div>
              <button
                type="button"
                disabled={deletingOrderId === deleteOrderModal.id}
                onClick={() => setDeleteOrderModal(null)}
                className="text-[#9A958C] hover:text-white cursor-pointer disabled:opacity-50"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="space-y-2">
              <p className="text-sm text-[#E8E6E1]">
                Bu reddedilmiş reklam siparişini kalıcı olarak silmek istediğinize emin misiniz?
              </p>
              <div className="rounded-lg bg-[#08090D] border border-white/[0.08] px-3 py-2 text-xs text-[#9A958C]">
                <span className="font-mono-tabular text-[#E8C966] font-semibold">
                  {deleteOrderModal.order_code}
                </span>{' '}
                — {deleteOrderModal.server_name}
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                disabled={deletingOrderId === deleteOrderModal.id}
                onClick={() => setDeleteOrderModal(null)}
                className="px-4 py-2 rounded-lg bg-[#161A24] border border-white/[0.08] text-xs text-[#D1CCC2] hover:border-white/25 cursor-pointer disabled:opacity-50"
              >
                İptal
              </button>
              <button
                type="button"
                disabled={deletingOrderId === deleteOrderModal.id}
                onClick={handleConfirmDeleteAdOrder}
                className="inline-flex items-center gap-1.5 px-5 py-2 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>{deletingOrderId === deleteOrderModal.id ? 'Siliniyor...' : 'Sil'}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* In-App Permanent Delete Expired Server Confirmation Modal */}
      {deleteExpiredServerModal && (
        <div className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4">
          <div className="max-w-md w-full rounded-xl bg-[#101218] border border-rose-500/30 p-6 space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-rose-400">
                <Trash2 className="w-4 h-4" />
                <h3 className="font-display text-base font-bold text-[#F5F2EB]">
                  Sunucuyu Kalıcı Olarak Sil
                </h3>
              </div>
              <button
                type="button"
                disabled={deletingExpiredServerId === deleteExpiredServerModal.id}
                onClick={() => setDeleteExpiredServerModal(null)}
                className="text-[#9A958C] hover:text-white cursor-pointer disabled:opacity-50"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="space-y-2">
              <p className="text-sm text-[#E8E6E1]">
                Bu süresi dolmuş sunucuyu ve tüm kayıtlı istatistiklerini veritabanından kalıcı olarak silmek istediğinize emin misiniz? Bu işlem geri alınamaz.
              </p>
              <div className="rounded-lg bg-[#08090D] border border-white/[0.08] px-3 py-2.5 text-xs text-[#9A958C] space-y-1">
                <div className="font-semibold text-[#E8C966]">{deleteExpiredServerModal.name}</div>
                <div className="font-mono-tabular text-[11px]">
                  {deleteExpiredServerModal.server_type} ·{' '}
                  {deleteExpiredServerModal.votes.toLocaleString('tr-TR')} oy ·{' '}
                  {deleteExpiredServerModal.detail_views.toLocaleString('tr-TR')} görüntülenme
                </div>
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                disabled={deletingExpiredServerId === deleteExpiredServerModal.id}
                onClick={() => setDeleteExpiredServerModal(null)}
                className="px-4 py-2 rounded-lg bg-[#161A24] border border-white/[0.08] text-xs text-[#D1CCC2] hover:border-white/25 cursor-pointer disabled:opacity-50"
              >
                İptal
              </button>
              <button
                type="button"
                disabled={deletingExpiredServerId === deleteExpiredServerModal.id}
                onClick={handleConfirmDeleteExpiredServer}
                className="inline-flex items-center gap-1.5 px-5 py-2 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>
                  {deletingExpiredServerId === deleteExpiredServerModal.id
                    ? 'Siliniyor...'
                    : 'Kalıcı Olarak Sil'}
                </span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
