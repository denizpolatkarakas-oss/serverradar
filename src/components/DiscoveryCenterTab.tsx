import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Compass,
  ExternalLink,
  Eye,
  FileText,
  GitMerge,
  Globe,
  Pause,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Settings,
  ShieldAlert,
  Sparkles,
  Trash2,
  X,
  XCircle,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { useRouter } from '../context/RouterContext.tsx';
import { apiRequest, formatDateTimeTr } from '../lib/api.ts';
import type {
  DiscoveryCandidate,
  DiscoveryConfidenceTier,
  DiscoveryOpeningStatus,
  DiscoveryOverviewStats,
  DiscoveryScan,
  DiscoveryScanLog,
  DiscoverySettings,
  DiscoverySource,
  DiscoverySourceType,
} from '../types/index.ts';

type SubTab =
  | 'overview'
  | 'candidates'
  | 'pending_approval'
  | 'published'
  | 'rejected'
  | 'sources'
  | 'scans';

type SmartCandidateFilter =
  | 'all'
  | 'new'
  | 'strong'
  | 'review'
  | 'conflicted'
  | 'duplicates'
  | 'upcoming'
  | 'opened'
  | 'past_opened'
  | 'non_server';

const SMART_FILTER_LABELS: Array<{ id: SmartCandidateFilter; label: string }> = [
  { id: 'all', label: 'Tüm adaylar' },
  { id: 'new', label: 'Yeni bulunanlar' },
  { id: 'strong', label: 'Güçlü doğrulananlar' },
  { id: 'review', label: 'İnceleme gerekenler' },
  { id: 'conflicted', label: 'Çelişkili veriler' },
  { id: 'duplicates', label: 'Olası mükerrerler' },
  { id: 'upcoming', label: 'Açılacak sunucular' },
  { id: 'opened', label: 'Açılmış sunucular' },
  { id: 'past_opened', label: 'Geçmiş tarihli kayıtlar' },
  { id: 'non_server', label: 'Gerçek sunucu olmadığı düşünülenler' },
];

const SERVER_TAG_OPTIONS = [
  'Emek',
  'Orta Emek',
  'Farm',
  'PvP',
  'PvM',
  'Kolay',
  'Zor',
  'Global',
  'Diğer',
];

const SOURCE_TYPE_LABELS: Record<DiscoverySourceType, string> = {
  listing_site: 'Listeleme Sitesi',
  forum: 'Forum',
  rss: 'RSS / Atom',
  sitemap: 'Sitemap XML',
  announcement: 'Duyuru Sayfası',
  blog: 'Blog',
  discord_directory: 'Discord Tanıtım',
  search_discovery: 'Arama Keşfi',
};

function getConfidenceTierBadge(tier: DiscoveryConfidenceTier): { text: string; cls: string } {
  switch (tier) {
    case 'strong':
      return { text: 'Güçlü Doğrulandı', cls: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30' };
    case 'high':
      return { text: 'Yüksek Güven', cls: 'bg-sky-500/15 text-sky-300 border-sky-500/30' };
    case 'review':
      return { text: 'İnceleme Gerekli', cls: 'bg-amber-500/15 text-amber-300 border-amber-500/30' };
    default:
      return { text: 'Düşük Güven', cls: 'bg-white/[0.06] text-[#9A958C] border-white/[0.12]' };
  }
}

function getOpeningStatusBadge(status: DiscoveryOpeningStatus): { text: string; cls: string } {
  switch (status) {
    case 'upcoming':
      return { text: 'Yakında Açılıyor', cls: 'bg-sky-500/15 text-sky-300 border-sky-500/30' };
    case 'opening_today':
      return { text: 'Bugün Açılıyor', cls: 'bg-[#D4AF37]/20 text-[#E8C966] border-[#D4AF37]/40' };
    case 'opened':
      return { text: 'Açıldı', cls: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30' };
    case 'past_opened':
      return { text: 'Daha Önce Açılmış', cls: 'bg-white/[0.06] text-[#9A958C] border-white/[0.12]' };
    case 'date_conflict':
      return { text: 'Tarih Çelişkisi', cls: 'bg-rose-500/15 text-rose-300 border-rose-500/30' };
    default:
      return { text: 'Açılış Tarihi Belirsiz', cls: 'bg-white/[0.04] text-[#858077] border-white/[0.08]' };
  }
}

function getVerificationLabel(status: DiscoveryCandidate['verification_status']): {
  text: string;
  cls: string;
} {
  switch (status) {
    case 'verified':
      return { text: 'Doğrulandı', cls: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30' };
    case 'partial':
      return { text: 'Kısmi Doğrulandı', cls: 'bg-sky-500/15 text-sky-300 border-sky-500/30' };
    case 'conflicted':
      return { text: 'Çelişkili Veri', cls: 'bg-amber-500/15 text-amber-300 border-amber-500/30' };
    default:
      return { text: 'Doğrulanmadı', cls: 'bg-white/[0.06] text-[#9A958C] border-white/[0.12]' };
  }
}

function getScanStatusBadge(status: DiscoveryScan['status']): { text: string; cls: string } {
  switch (status) {
    case 'completed':
      return { text: 'Tamamlandı', cls: 'bg-emerald-500/15 text-emerald-300' };
    case 'running':
      return { text: 'Çalışıyor', cls: 'bg-[#D4AF37]/20 text-[#E8C966]' };
    case 'paused':
      return { text: 'Duraklatıldı / Kuyrukta', cls: 'bg-amber-500/15 text-amber-300' };
    case 'failed':
      return { text: 'Hata Aldı', cls: 'bg-rose-500/15 text-rose-300' };
    default:
      return { text: 'Sırada', cls: 'bg-white/[0.08] text-[#9A958C]' };
  }
}

interface DiscoveryCenterTabProps {
  onPublishedServer?: () => Promise<void> | void;
  onBadgeCountChange?: (count: number) => void;
}

export function DiscoveryCenterTab({
  onPublishedServer,
  onBadgeCountChange,
}: DiscoveryCenterTabProps) {
  const { navigate } = useRouter();
  const [subTab, setSubTab] = useState<SubTab>('overview');
  const [smartFilter, setSmartFilter] = useState<SmartCandidateFilter>('all');
  const [loading, setLoading] = useState(true);
  const [schemaReady, setSchemaReady] = useState(true);
  const [schemaDiagnostic, setSchemaDiagnostic] = useState<string | null>(null);
  const [bannerMsg, setBannerMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const [overview, setOverview] = useState<DiscoveryOverviewStats | null>(null);
  const [settings, setSettings] = useState<DiscoverySettings | null>(null);
  const [candidates, setCandidates] = useState<DiscoveryCandidate[]>([]);
  const [sources, setSources] = useState<DiscoverySource[]>([]);
  const [scans, setScans] = useState<DiscoveryScan[]>([]);

  const [searchQuery, setSearchQuery] = useState('');
  const [minConfidenceFilter, setMinConfidenceFilter] = useState(0);

  // Active scan loop state
  const [scanBusy, setScanBusy] = useState(false);
  const [activeScan, setActiveScan] = useState<DiscoveryScan | null>(null);
  const pauseRequestedRef = useRef(false);

  // V2 Chunked reclassification state
  const [reclassifyBusy, setReclassifyBusy] = useState(false);
  const [reclassifyProgress, setReclassifyProgress] = useState<{ done: number; total: number } | null>(null);

  // Bulk selection & confirmation
  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const [bulkBusy, setBulkBusy] = useState(false);
  const [bulkConfirmState, setBulkConfirmState] = useState<{
    action: 'publish' | 'reject';
    ids: number[];
  } | null>(null);
  const [bulkRejectReason, setBulkRejectReason] = useState('Yönetici tarafından toplu işlemle reddedildi.');

  // Candidate detail modal
  const [selectedCandidate, setSelectedCandidate] = useState<DiscoveryCandidate | null>(null);
  const [editForm, setEditForm] = useState<Partial<DiscoveryCandidate>>({});
  const [savingCandidate, setSavingCandidate] = useState(false);
  const [mergingId, setMergingId] = useState<number | null>(null);
  const [manualMergeTargetId, setManualMergeTargetId] = useState<string>('');
  const [recheckingId, setRecheckingId] = useState<number | null>(null);

  // Inline Reject modal
  const [rejectTarget, setRejectTarget] = useState<DiscoveryCandidate | null>(null);
  const [rejectReason, setRejectReason] = useState('Doğrulanamayan veya gerçek Metin2 sunucusu niteliği taşımayan kayıt.');

  // Add/Edit Source form
  const [newSourceName, setNewSourceName] = useState('');
  const [newSourceUrl, setNewSourceUrl] = useState('');
  const [newSourceType, setNewSourceType] = useState<DiscoverySourceType>('listing_site');
  const [newSourceReliability, setNewSourceReliability] = useState(75);
  const [newSourceNotes, setNewSourceNotes] = useState('');
  const [editingSource, setEditingSource] = useState<DiscoverySource | null>(null);

  // Scan logs drawer
  const [selectedScanForLogs, setSelectedScanForLogs] = useState<DiscoveryScan | null>(null);
  const [scanLogs, setScanLogs] = useState<DiscoveryScanLog[]>([]);
  const [logsLoading, setLogsLoading] = useState(false);

  // Settings form state
  const [settingsDraft, setSettingsDraft] = useState<Partial<DiscoverySettings>>({});
  const [searchPatternsText, setSearchPatternsText] = useState('');
  const [savingSettings, setSavingSettings] = useState(false);

  const loadDiscoveryData = useCallback(async () => {
    setLoading(true);
    try {
      const ov = await apiRequest<{
        schemaReady: boolean;
        diagnostic?: string;
        stats: DiscoveryOverviewStats | null;
        settings: DiscoverySettings | null;
      }>('/api/admin/discovery/overview');

      if (!ov.schemaReady) {
        setSchemaReady(false);
        setSchemaDiagnostic(
          ov.diagnostic ||
            'Keşif tabloları henüz veritabanında oluşturulmamış. Lütfen supabase/migration_discovery.sql dosyasını Supabase SQL Editor içinde çalıştırın.'
        );
        setLoading(false);
        return;
      }

      setSchemaReady(true);
      setSchemaDiagnostic(null);
      setOverview(ov.stats);
      setSettings(ov.settings);
      if (ov.settings) {
        setSettingsDraft(ov.settings);
        setSearchPatternsText((ov.settings.search_patterns || []).join('\n'));
      }

      if (ov.stats && onBadgeCountChange) {
        onBadgeCountChange(
          ov.stats.newCount + ov.stats.pendingApprovalCount + ov.stats.pendingSourcesCount
        );
      }

      const [candRes, srcRes, scanRes] = await Promise.all([
        apiRequest<{ candidates: DiscoveryCandidate[] }>('/api/admin/discovery/candidates?status=all&limit=200'),
        apiRequest<{ sources: DiscoverySource[] }>('/api/admin/discovery/sources'),
        apiRequest<{ scans: DiscoveryScan[] }>('/api/admin/discovery/scans'),
      ]);

      setCandidates(candRes.candidates);
      setSources(srcRes.sources);
      setScans(scanRes.scans);

      const runningOrPaused =
        scanRes.scans.find(
          (s) =>
            s.status === 'running' ||
            (s.status === 'paused' &&
              ((s.cursor_state?.queue?.length || 0) > 0 ||
                (s.cursor_state?.pending_signals?.length || 0) > 0))
        ) || null;
      setActiveScan(runningOrPaused);
    } catch (err) {
      setBannerMsg({
        type: 'err',
        text: err instanceof Error ? err.message : 'Keşif verileri yüklenemedi.',
      });
    } finally {
      setLoading(false);
    }
  }, [onBadgeCountChange]);

  useEffect(() => {
    loadDiscoveryData();
  }, [loadDiscoveryData]);

  const syncScanInLists = (updated: DiscoveryScan) => {
    setActiveScan(updated);
    setScans((prev) => {
      const exists = prev.some((s) => s.id === updated.id);
      return exists ? prev.map((s) => (s.id === updated.id ? updated : s)) : [updated, ...prev];
    });
    setOverview((prev) =>
      prev && (!prev.lastScan || prev.lastScan.id === updated.id)
        ? { ...prev, lastScan: updated }
        : prev
    );
  };

  const runChunkLoop = async (initialScan: DiscoveryScan, autoContinue = true) => {
    let current = initialScan;
    syncScanInLists(current);
    pauseRequestedRef.current = false;
    let safetySteps = 0;

    while (
      autoContinue &&
      !pauseRequestedRef.current &&
      current.status === 'paused' &&
      ((current.cursor_state?.queue?.length || 0) > 0 ||
        (current.cursor_state?.pending_signals?.length || 0) > 0) &&
      safetySteps < 30
    ) {
      safetySteps += 1;
      const stepRes = await apiRequest<{ scan: DiscoveryScan; message: string }>(
        `/api/admin/discovery/scans/${current.id}/step`,
        { method: 'POST' }
      );
      current = stepRes.scan;
      syncScanInLists(current);
    }
    return current;
  };

  const handlePauseScan = async (scanId: number) => {
    setBannerMsg(null);
    try {
      const res = await apiRequest<{ scan: DiscoveryScan; message: string }>(
        `/api/admin/discovery/scans/${scanId}/pause`,
        { method: 'POST' }
      );
      syncScanInLists(res.scan);
      setBannerMsg({ type: 'ok', text: res.message });
      await loadDiscoveryData();
    } catch (err) {
      setBannerMsg({
        type: 'err',
        text: err instanceof Error ? err.message : 'Tarama duraklatılamadı.',
      });
    }
  };

  const handleStartScan = async (
    scanType: 'manual' | 'source' | 'retry_failed' | 'search' | 'resume',
    targetSourceId?: number,
    resumeScanId?: number
  ) => {
    setScanBusy(true);
    setBannerMsg(null);
    pauseRequestedRef.current = false;
    try {
      const res = await apiRequest<{ scan: DiscoveryScan; message: string }>(
        '/api/admin/discovery/scans',
        {
          method: 'POST',
          body: JSON.stringify({
            scan_type: scanType,
            target_source_id: targetSourceId,
            resume_scan_id: resumeScanId,
          }),
        }
      );

      const finalScan = await runChunkLoop(res.scan, true);
      setBannerMsg({
        type: finalScan.status === 'failed' ? 'err' : 'ok',
        text: finalScan.summary || res.message,
      });
      await loadDiscoveryData();
    } catch (err) {
      setBannerMsg({
        type: 'err',
        text: err instanceof Error ? err.message : 'Tarama çalıştırılamadı.',
      });
      await loadDiscoveryData();
    } finally {
      setScanBusy(false);
    }
  };

  const handleReclassifyV2 = async () => {
    setReclassifyBusy(true);
    setBannerMsg(null);
    setReclassifyProgress({ done: 0, total: overview?.totalCandidates || 0 });
    try {
      let offset = 0;
      let hasMore = true;
      let total = 0;
      const totals = {
        realServerCount: 0,
        nonServerCount: 0,
        duplicateWarnedCount: 0,
        conflictedCount: 0,
        pastOpenedCount: 0,
        strongCount: 0,
      };
      let safetyBatches = 0;
      while (hasMore && safetyBatches < 60) {
        safetyBatches += 1;
        const batch = await apiRequest<{
          processed: number;
          total: number;
          nextOffset: number;
          hasMore: boolean;
          summary: typeof totals;
        }>('/api/admin/discovery/candidates/reclassify', {
          method: 'POST',
          body: JSON.stringify({ offset, limit: 8 }),
        });
        total = batch.total;
        offset = batch.nextOffset;
        hasMore = batch.hasMore;
        totals.realServerCount += batch.summary.realServerCount;
        totals.nonServerCount += batch.summary.nonServerCount;
        totals.duplicateWarnedCount += batch.summary.duplicateWarnedCount;
        totals.conflictedCount += batch.summary.conflictedCount;
        totals.pastOpenedCount += batch.summary.pastOpenedCount;
        totals.strongCount += batch.summary.strongCount;
        setReclassifyProgress({ done: Math.min(offset, total), total });
      }
      setBannerMsg({
        type: 'ok',
        text: `Mevcut ${total} kayıt V2 ile güncellendi: ${totals.realServerCount} gerçek sunucu (${totals.strongCount} güçlü doğrulama), ${totals.nonServerCount} sunucu dışı aday, ${totals.duplicateWarnedCount} mükerrer uyarısı, ${totals.pastOpenedCount} geçmiş tarihli kayıt işaretlendi. Hiçbir kayıt silinmedi veya otomatik yayınlanmadı.`,
      });
      await loadDiscoveryData();
    } catch (err) {
      setBannerMsg({
        type: 'err',
        text: err instanceof Error ? err.message : 'V2 yeniden sınıflandırma başarısız oldu.',
      });
    } finally {
      setReclassifyBusy(false);
      setReclassifyProgress(null);
    }
  };

  const handleTriggerCronTest = async () => {
    setScanBusy(true);
    setBannerMsg(null);
    try {
      const res = await apiRequest<{ skipped?: boolean; reason?: string; scan?: DiscoveryScan }>(
        '/api/admin/discovery/cron/trigger',
        { method: 'POST' }
      );
      if (res.skipped) {
        setBannerMsg({ type: 'err', text: res.reason || 'Cron taraması atlandı.' });
      } else if (res.scan) {
        const finalScan = await runChunkLoop(res.scan, true);
        setBannerMsg({
          type: 'ok',
          text: finalScan.summary || 'Otomatik tarama görevi tamamlandı.',
        });
      }
      await loadDiscoveryData();
    } catch (err) {
      setBannerMsg({
        type: 'err',
        text: err instanceof Error ? err.message : 'Cron tetiklenemedi.',
      });
    } finally {
      setScanBusy(false);
    }
  };

  const handleMarkNotificationRead = async () => {
    try {
      await apiRequest('/api/admin/discovery/notifications/read', { method: 'POST' });
      await loadDiscoveryData();
    } catch {
      // ignore
    }
  };

  const openCandidateModal = (cand: DiscoveryCandidate) => {
    setSelectedCandidate(cand);
    setManualMergeTargetId('');
    setEditForm({
      server_name: cand.server_name,
      website_url: cand.website_url || '',
      discord_url: cand.discord_url || '',
      opening_date: cand.opening_date || '',
      opening_time: cand.opening_time || '',
      max_level: cand.max_level || '',
      server_tags: [...cand.server_tags],
      server_type: cand.server_type || cand.server_tags[0] || 'Emek',
      description: cand.description || '',
      logo_url: cand.logo_url || '',
    });
  };

  const handleRecheckCandidate = async (candidateId: number) => {
    setRecheckingId(candidateId);
    try {
      const res = await apiRequest<{ candidate: DiscoveryCandidate; notes: string }>(
        `/api/admin/discovery/candidates/${candidateId}/recheck`,
        { method: 'POST' }
      );
      setBannerMsg({ type: 'ok', text: res.notes });
      if (selectedCandidate?.id === candidateId) {
        openCandidateModal(res.candidate);
      }
      await loadDiscoveryData();
    } catch (err) {
      setBannerMsg({
        type: 'err',
        text: err instanceof Error ? err.message : 'Yeniden doğrulama başarısız.',
      });
    } finally {
      setRecheckingId(null);
    }
  };

  const handleSaveCandidateDraft = async (moveToPending = false) => {
    if (!selectedCandidate) return;
    setSavingCandidate(true);
    try {
      const res = await apiRequest<{ candidate: DiscoveryCandidate }>(
        `/api/admin/discovery/candidates/${selectedCandidate.id}`,
        {
          method: 'PATCH',
          body: JSON.stringify({
            ...editForm,
            status: moveToPending ? 'pending_approval' : selectedCandidate.status,
            clear_conflicts: true,
          }),
        }
      );
      setBannerMsg({
        type: 'ok',
        text: moveToPending
          ? 'Aday bilgileri güncellendi ve Sonradan İncele / Onay Bekleyenler listesine alındı.'
          : 'Aday bilgileri V2 kurallarıyla yeniden hesaplanarak kaydedildi.',
      });
      setSelectedCandidate(res.candidate);
      await loadDiscoveryData();
    } catch (err) {
      setBannerMsg({
        type: 'err',
        text: err instanceof Error ? err.message : 'Aday kaydedilemedi.',
      });
    } finally {
      setSavingCandidate(false);
    }
  };

  const handleQuickMarkPending = async (cand: DiscoveryCandidate) => {
    setSavingCandidate(true);
    try {
      await apiRequest(`/api/admin/discovery/candidates/${cand.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ status: 'pending_approval' }),
      });
      setBannerMsg({
        type: 'ok',
        text: `${cand.server_name} sonradan incelenmek üzere Onay Bekleyenler listesine alındı.`,
      });
      await loadDiscoveryData();
    } catch (err) {
      setBannerMsg({
        type: 'err',
        text: err instanceof Error ? err.message : 'Durum güncellenemedi.',
      });
    } finally {
      setSavingCandidate(false);
    }
  };

  const handleMergeDuplicate = async (primaryId: number, duplicateId: number) => {
    setMergingId(duplicateId);
    try {
      const res = await apiRequest<{ message: string; candidate: DiscoveryCandidate }>(
        `/api/admin/discovery/candidates/${primaryId}/merge`,
        {
          method: 'POST',
          body: JSON.stringify({ duplicateIds: [duplicateId] }),
        }
      );
      setBannerMsg({ type: 'ok', text: res.message });
      openCandidateModal(res.candidate);
      await loadDiscoveryData();
    } catch (err) {
      setBannerMsg({
        type: 'err',
        text: err instanceof Error ? err.message : 'Mükerrer birleştirme başarısız oldu.',
      });
    } finally {
      setMergingId(null);
    }
  };

  const handleApproveAndPublish = async (cand: DiscoveryCandidate, useModalForm = false) => {
    setSavingCandidate(true);
    try {
      const payload = useModalForm ? editForm : {};
      const res = await apiRequest<{ message: string; serverId: number; slug: string }>(
        `/api/admin/discovery/candidates/${cand.id}/approve`,
        {
          method: 'POST',
          body: JSON.stringify(payload),
        }
      );
      setBannerMsg({ type: 'ok', text: res.message });
      setSelectedCandidate(null);
      await loadDiscoveryData();
      if (onPublishedServer) await onPublishedServer();
    } catch (err) {
      setBannerMsg({
        type: 'err',
        text: err instanceof Error ? err.message : 'Sunucu yayına alınamadı.',
      });
    } finally {
      setSavingCandidate(false);
    }
  };

  const handleConfirmReject = async (e: FormEvent) => {
    e.preventDefault();
    if (!rejectTarget) return;
    setSavingCandidate(true);
    try {
      const res = await apiRequest<{ message: string }>(
        `/api/admin/discovery/candidates/${rejectTarget.id}/reject`,
        {
          method: 'POST',
          body: JSON.stringify({ reason: rejectReason }),
        }
      );
      setBannerMsg({ type: 'ok', text: res.message });
      setRejectTarget(null);
      setSelectedCandidate(null);
      await loadDiscoveryData();
    } catch (err) {
      setBannerMsg({
        type: 'err',
        text: err instanceof Error ? err.message : 'Reddetme işlemi başarısız.',
      });
    } finally {
      setSavingCandidate(false);
    }
  };

  const handleExecuteBulkAction = async (
    action: 'mark_pending' | 'reject' | 'publish',
    ids: number[],
    confirmBulkAction = false,
    reason?: string
  ) => {
    const uniqueIds = [...new Set(ids)].filter((id) => Number.isInteger(id) && id > 0);
    if (uniqueIds.length === 0) return;

    setBulkBusy(true);
    const BATCH_SIZE = 8;
    let totalSucceeded = 0;
    const allSkipped: Array<{ id: number; serverName?: string; reason: string }> = [];
    const allFailed: Array<{ id: number; serverName?: string; reason: string }> = [];

    try {
      for (let i = 0; i < uniqueIds.length; i += BATCH_SIZE) {
        const chunkIds = uniqueIds.slice(i, i + BATCH_SIZE);
        try {
          const res = await apiRequest<{
            succeeded?: number;
            skipped?: Array<{ id: number; serverName?: string; reason: string }>;
            failed?: Array<{ id: number; serverName?: string; reason: string }>;
            message: string;
          }>('/api/admin/discovery/candidates/bulk-action', {
            method: 'POST',
            body: JSON.stringify({
              ids: chunkIds,
              action,
              confirmBulkAction,
              reason,
            }),
          });
          totalSucceeded += Number(res.succeeded ?? 0);
          if (Array.isArray(res.skipped)) allSkipped.push(...res.skipped);
          if (Array.isArray(res.failed)) allFailed.push(...res.failed);
        } catch (chunkErr) {
          const errMsg =
            chunkErr instanceof Error ? chunkErr.message : 'Toplu işlem parçası başarısız oldu.';
          for (const cid of chunkIds) {
            allFailed.push({ id: cid, reason: errMsg });
          }
        }
      }

      const actionLabel =
        action === 'publish'
          ? 'yayınlandı'
          : action === 'reject'
            ? 'reddedildi'
            : 'beklemeye alındı';
      const summaryParts = [`${totalSucceeded} aday ${actionLabel}`];
      if (allSkipped.length > 0) summaryParts.push(`${allSkipped.length} aday atlandı`);
      if (allFailed.length > 0) summaryParts.push(`${allFailed.length} aday başarısız`);

      const detailNotes: string[] = [];
      if (allFailed.length > 0) {
        const firstFail = allFailed[0];
        detailNotes.push(
          `Hata (${firstFail.serverName || `#${firstFail.id}`}): ${firstFail.reason}`
        );
      } else if (allSkipped.length > 0 && totalSucceeded === 0) {
        const firstSkip = allSkipped[0];
        detailNotes.push(
          `Atlama nedeni (${firstSkip.serverName || `#${firstSkip.id}`}): ${firstSkip.reason}`
        );
      }

      const fullText = `${summaryParts.join(', ')}.${detailNotes.length ? ` ${detailNotes.join(' ')}` : ''}`;
      setBannerMsg({
        type: allFailed.length > 0 && totalSucceeded === 0 ? 'err' : 'ok',
        text: fullText,
      });
      setSelectedIds([]);
      setBulkConfirmState(null);
      await loadDiscoveryData();
      if (action === 'publish' && totalSucceeded > 0 && onPublishedServer) {
        await onPublishedServer();
      }
    } catch (err) {
      setBannerMsg({
        type: 'err',
        text: err instanceof Error ? err.message : 'Toplu işlem başarısız oldu.',
      });
    } finally {
      setBulkBusy(false);
    }
  };

  const handleAddSource = async (e: FormEvent) => {
    e.preventDefault();
    try {
      await apiRequest('/api/admin/discovery/sources', {
        method: 'POST',
        body: JSON.stringify({
          name: newSourceName,
          base_url: newSourceUrl,
          source_type: newSourceType,
          reliability_score: newSourceReliability,
          notes: newSourceNotes || null,
        }),
      });
      setNewSourceName('');
      setNewSourceUrl('');
      setNewSourceNotes('');
      setBannerMsg({ type: 'ok', text: 'Yeni keşif kaynağı eklendi.' });
      await loadDiscoveryData();
    } catch (err) {
      setBannerMsg({
        type: 'err',
        text: err instanceof Error ? err.message : 'Kaynak eklenemedi.',
      });
    }
  };

  const handleSaveEditedSource = async (e: FormEvent) => {
    e.preventDefault();
    if (!editingSource) return;
    try {
      await apiRequest(`/api/admin/discovery/sources/${editingSource.id}`, {
        method: 'PATCH',
        body: JSON.stringify(editingSource),
      });
      setEditingSource(null);
      setBannerMsg({ type: 'ok', text: 'Kaynak ayarları güncellendi.' });
      await loadDiscoveryData();
    } catch (err) {
      setBannerMsg({
        type: 'err',
        text: err instanceof Error ? err.message : 'Kaynak güncellenemedi.',
      });
    }
  };

  const handleUpdateSourceStatus = async (
    src: DiscoverySource,
    patch: Partial<DiscoverySource>
  ) => {
    try {
      await apiRequest(`/api/admin/discovery/sources/${src.id}`, {
        method: 'PATCH',
        body: JSON.stringify(patch),
      });
      await loadDiscoveryData();
    } catch (err) {
      setBannerMsg({
        type: 'err',
        text: err instanceof Error ? err.message : 'Kaynak güncellenemedi.',
      });
    }
  };

  const handleDeleteSource = async (src: DiscoverySource) => {
    try {
      const res = await apiRequest<{ message?: string }>(`/api/admin/discovery/sources/${src.id}`, {
        method: 'DELETE',
      });
      setBannerMsg({
        type: 'ok',
        text: res.message || 'Kaynak kaldırıldı; mevcut aday kayıtları korundu.',
      });
      await loadDiscoveryData();
    } catch (err) {
      setBannerMsg({
        type: 'err',
        text: err instanceof Error ? err.message : 'Kaynak silinemedi.',
      });
    }
  };

  const handleOpenScanLogs = async (scan: DiscoveryScan) => {
    setSelectedScanForLogs(scan);
    setLogsLoading(true);
    try {
      const res = await apiRequest<{ logs: DiscoveryScanLog[] }>(
        `/api/admin/discovery/scans/${scan.id}/logs`
      );
      setScanLogs(res.logs);
    } catch {
      setScanLogs([]);
    } finally {
      setLogsLoading(false);
    }
  };

  const handleSaveSettings = async (e: FormEvent) => {
    e.preventDefault();
    setSavingSettings(true);
    try {
      const patterns = searchPatternsText
        .split('\n')
        .map((line) => line.trim())
        .filter(Boolean);
      const res = await apiRequest<{ settings: DiscoverySettings }>(
        '/api/admin/discovery/settings',
        {
          method: 'PUT',
          body: JSON.stringify({
            ...settingsDraft,
            search_patterns: patterns,
          }),
        }
      );
      setSettings(res.settings);
      setBannerMsg({ type: 'ok', text: 'Tarama ve zamanlama (Cron) ayarları kaydedildi.' });
    } catch (err) {
      setBannerMsg({
        type: 'err',
        text: err instanceof Error ? err.message : 'Ayarlar kaydedilemedi.',
      });
    } finally {
      setSavingSettings(false);
    }
  };

  const smartFilterCounts = useMemo(() => {
    const counts: Record<SmartCandidateFilter, number> = {
      all: candidates.length,
      new: 0,
      strong: 0,
      review: 0,
      conflicted: 0,
      duplicates: 0,
      upcoming: 0,
      opened: 0,
      past_opened: 0,
      non_server: 0,
    };
    for (const c of candidates) {
      if (c.status === 'new') counts.new += 1;
      if (c.status !== 'rejected') {
        if (!c.is_real_server) {
          counts.non_server += 1;
        } else {
          if (c.confidence_tier === 'strong' && c.verification_status !== 'conflicted') {
            counts.strong += 1;
          }
          if (
            c.status !== 'published' &&
            (c.confidence_tier === 'review' ||
              c.confidence_tier === 'low' ||
              c.missing_fields.length > 0 ||
              c.verification_status === 'partial' ||
              c.verification_status === 'unverified')
          ) {
            counts.review += 1;
          }
        }
        if (c.verification_status === 'conflicted' || c.conflicts.length > 0) counts.conflicted += 1;
        if (c.duplicate_warnings.length > 0) counts.duplicates += 1;
        if (c.opening_status === 'upcoming' || c.opening_status === 'opening_today') counts.upcoming += 1;
        if (c.opening_status === 'opened') counts.opened += 1;
        if (c.opening_status === 'past_opened') counts.past_opened += 1;
      }
    }
    return counts;
  }, [candidates]);

  const filterCandidates = (mode: 'smart' | 'pending_approval' | 'published' | 'rejected') => {
    const q = searchQuery.trim().toLowerCase();
    return candidates.filter((c) => {
      if (mode === 'pending_approval' && c.status !== 'pending_approval') return false;
      if (mode === 'published' && c.status !== 'published') return false;
      if (mode === 'rejected' && c.status !== 'rejected') return false;

      if (mode === 'smart') {
        if (smartFilter === 'new' && c.status !== 'new') return false;
        if (smartFilter === 'strong') {
          if (c.status === 'rejected' || !c.is_real_server || c.confidence_tier !== 'strong' || c.verification_status === 'conflicted') {
            return false;
          }
        }
        if (smartFilter === 'review') {
          if (
            c.status === 'rejected' ||
            c.status === 'published' ||
            !c.is_real_server ||
            (c.confidence_tier !== 'review' &&
              c.confidence_tier !== 'low' &&
              c.missing_fields.length === 0 &&
              c.verification_status !== 'partial' &&
              c.verification_status !== 'unverified')
          ) {
            return false;
          }
        }
        if (smartFilter === 'conflicted') {
          if (c.status === 'rejected' || (c.verification_status !== 'conflicted' && c.conflicts.length === 0)) {
            return false;
          }
        }
        if (smartFilter === 'duplicates') {
          if (c.status === 'rejected' || c.duplicate_warnings.length === 0) return false;
        }
        if (smartFilter === 'upcoming') {
          if (c.status === 'rejected' || (c.opening_status !== 'upcoming' && c.opening_status !== 'opening_today')) {
            return false;
          }
        }
        if (smartFilter === 'opened') {
          if (c.status === 'rejected' || c.opening_status !== 'opened') return false;
        }
        if (smartFilter === 'past_opened') {
          if (c.status === 'rejected' || c.opening_status !== 'past_opened') return false;
        }
        if (smartFilter === 'non_server') {
          if (c.status === 'rejected' || c.is_real_server) return false;
        }
      }

      if (c.confidence_score < minConfidenceFilter) return false;
      if (!q) return true;
      return (
        c.server_name.toLowerCase().includes(q) ||
        (c.canonical_domain || '').toLowerCase().includes(q) ||
        (c.server_tags || []).some((t) => t.toLowerCase().includes(q)) ||
        (c.non_server_reason || '').toLowerCase().includes(q)
      );
    });
  };

  if (loading && !overview && schemaReady) {
    return (
      <div className="rounded-xl bg-[#101218] border border-white/[0.08] p-8 text-center text-sm text-[#9A958C]">
        Sunucu Keşif Merkezi yükleniyor...
      </div>
    );
  }

  if (!schemaReady) {
    return (
      <div className="rounded-xl bg-[#101218] border border-amber-500/30 p-6 space-y-4">
        <div className="flex items-start gap-3">
          <ShieldAlert className="w-6 h-6 text-amber-400 shrink-0 mt-0.5" />
          <div className="space-y-2">
            <h2 className="font-display text-lg font-bold text-[#F5F2EB]">
              Keşif Altyapısı Veritabanı Kurulumu Bekleniyor
            </h2>
            <p className="text-sm text-[#C8C3BA] leading-relaxed">{schemaDiagnostic}</p>
            <p className="text-xs text-[#9A958C]">
              Projedeki <code className="text-[#E8C966]">supabase/migration_discovery.sql</code> dosyasını
              Supabase SQL Editor üzerinde çalıştırdıktan sonra aşağıdaki buton ile bağlantıyı yeniden
              kontrol edebilirsiniz.
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={loadDiscoveryData}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#D4AF37] text-[#08090D] text-xs font-semibold cursor-pointer"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          <span>Bağlantıyı Yeniden Kontrol Et</span>
        </button>
      </div>
    );
  }

  const pendingSources = sources.filter((s) => s.approval_status === 'pending');
  const approvedSources = sources.filter((s) => s.approval_status !== 'pending');

  const subTabs: Array<{ id: SubTab; label: string; count?: number }> = [
    { id: 'overview', label: 'Genel Bakış' },
    { id: 'candidates', label: 'Aday Keşif Havuzu', count: overview?.realCandidatesCount ?? overview?.totalCandidates },
    { id: 'pending_approval', label: 'Onay Bekleyenler', count: overview?.pendingApprovalCount },
    { id: 'published', label: 'Yayınlananlar', count: overview?.publishedCount },
    { id: 'rejected', label: 'Reddedilenler', count: overview?.rejectedCount },
    { id: 'sources', label: 'Kaynaklar', count: pendingSources.length },
    { id: 'scans', label: 'Tarama Geçmişi & Cron' },
  ];

  const renderCandidateTable = (
    items: DiscoveryCandidate[],
    mode: 'smart' | 'pending_approval' | 'published' | 'rejected'
  ) => {
    const selectableIds = items.filter((i) => i.status !== 'published').map((i) => i.id);
    const allSelected =
      selectableIds.length > 0 && selectableIds.every((id) => selectedIds.includes(id));

    return (
      <div className="space-y-4">
        {/* 10 Smart Filters Bar (in candidates mode) */}
        {mode === 'smart' && (
          <div className="flex flex-wrap gap-1.5 rounded-xl bg-[#101218] border border-white/[0.08] p-3">
            {SMART_FILTER_LABELS.map((f) => {
              const active = smartFilter === f.id;
              const cnt = smartFilterCounts[f.id];
              return (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => {
                    setSmartFilter(f.id);
                    setSelectedIds([]);
                  }}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11px] font-medium transition-colors cursor-pointer ${
                    active
                      ? 'bg-[#D4AF37] text-[#08090D] font-semibold'
                      : f.id === 'non_server' && cnt > 0
                        ? 'bg-rose-500/10 border border-rose-500/25 text-rose-200 hover:border-rose-400/50'
                        : 'bg-[#08090D] border border-white/[0.08] text-[#B8B2A6] hover:text-white'
                  }`}
                >
                  <span>{f.label}</span>
                  <span
                    className={`font-mono-tabular px-1.5 py-0.2 rounded text-[10px] ${
                      active ? 'bg-[#08090D]/20 text-[#08090D]' : 'bg-white/[0.07] text-[#E8C966]'
                    }`}
                  >
                    {cnt}
                  </span>
                </button>
              );
            })}
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="relative flex-1 min-w-[220px] max-w-md">
            <Search className="w-4 h-4 text-[#9A958C] absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Sunucu adı, domain, tür veya uyarı ara..."
              className="w-full pl-9 pr-3 py-2 rounded-lg bg-[#08090D] border border-white/[0.1] text-xs text-[#F5F2EB] placeholder:text-[#6E6A63]"
            />
          </div>
          <div className="flex items-center gap-2 text-xs text-[#9A958C]">
            <span>Min. Güven:</span>
            <select
              value={minConfidenceFilter}
              onChange={(e) => setMinConfidenceFilter(Number(e.target.value))}
              className="px-2.5 py-2 rounded-lg bg-[#08090D] border border-white/[0.1] text-xs text-[#F5F2EB]"
            >
              <option value={0}>Tümü (0+)</option>
              <option value={40}>40+ (İnceleme & Üstü)</option>
              <option value={65}>65+ (Yüksek Güven)</option>
              <option value={85}>85+ (Güçlü Doğrulama)</option>
            </select>
          </div>
        </div>

        {/* Bulk Action Toolbar */}
        {selectedIds.length > 0 && (
          <div className="rounded-xl bg-[#161A24] border border-[#D4AF37]/40 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
            <div className="text-xs text-[#F5F2EB] font-medium">
              <span className="font-mono-tabular font-bold text-[#E8C966]">{selectedIds.length}</span> aday
              seçildi
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={bulkBusy}
                onClick={() => handleExecuteBulkAction('mark_pending', selectedIds, true)}
                className="px-3 py-1.5 rounded-lg bg-sky-500/15 border border-sky-500/30 text-sky-300 text-xs font-medium cursor-pointer"
              >
                Sonradan İncele (Beklemeye Al)
              </button>
              <button
                type="button"
                disabled={bulkBusy}
                onClick={() => setBulkConfirmState({ action: 'reject', ids: selectedIds })}
                className="px-3 py-1.5 rounded-lg bg-rose-500/15 border border-rose-500/30 text-rose-300 text-xs font-medium cursor-pointer"
              >
                Seçilenleri Reddet
              </button>
              <button
                type="button"
                disabled={bulkBusy}
                onClick={() => setBulkConfirmState({ action: 'publish', ids: selectedIds })}
                className="px-3 py-1.5 rounded-lg bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 text-xs font-semibold cursor-pointer"
              >
                Seçilenleri Yayınla
              </button>
              <button
                type="button"
                onClick={() => setSelectedIds([])}
                className="px-2.5 py-1.5 rounded-lg bg-white/[0.06] text-xs text-[#9A958C] cursor-pointer"
              >
                Seçimi Temizle
              </button>
            </div>
          </div>
        )}

        {items.length === 0 ? (
          <div className="rounded-xl bg-[#101218] border border-white/[0.08] p-8 text-center text-sm text-[#9A958C]">
            Bu filtre altında listelenecek sunucu adayı bulunmuyor.
          </div>
        ) : (
          <div className="rounded-xl bg-[#101218] border border-white/[0.08] overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-white/[0.08] text-[11px] uppercase tracking-wider text-[#9A958C]">
                  <th className="py-3 pl-4 pr-2 w-8">
                    {selectableIds.length > 0 && (
                      <input
                        type="checkbox"
                        checked={allSelected}
                        onChange={(e) => {
                          if (e.target.checked) setSelectedIds(selectableIds);
                          else setSelectedIds([]);
                        }}
                        className="accent-[#D4AF37] cursor-pointer"
                      />
                    )}
                  </th>
                  <th className="py-3 px-3">Sunucu & Kanıtlar</th>
                  <th className="py-3 px-3">Tür / Seviye</th>
                  <th className="py-3 px-3">Açılış Durumu (TRT)</th>
                  <th className="py-3 px-3">V2 Güven & Doğrulama</th>
                  <th className="py-3 px-3">Kaynaklar</th>
                  <th className="py-3 px-4 text-right">İşlemler</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.06] text-xs">
                {items.map((cand) => {
                  const tierBadge = getConfidenceTierBadge(cand.confidence_tier);
                  const openBadge = getOpeningStatusBadge(cand.opening_status);
                  const verBadge = getVerificationLabel(cand.verification_status);
                  const isChecked = selectedIds.includes(cand.id);
                  return (
                    <tr key={cand.id} className="hover:bg-white/[0.02]">
                      <td className="py-3 pl-4 pr-2 align-top">
                        {cand.status !== 'published' && (
                          <input
                            type="checkbox"
                            checked={isChecked}
                            onChange={(e) => {
                              setSelectedIds((prev) =>
                                e.target.checked
                                  ? [...prev, cand.id]
                                  : prev.filter((x) => x !== cand.id)
                              );
                            }}
                            className="accent-[#D4AF37] cursor-pointer mt-1"
                          />
                        )}
                      </td>
                      <td className="py-3 px-3 align-top">
                        <div className="font-semibold text-[#F5F2EB] flex flex-wrap items-center gap-1.5">
                          <span>{cand.server_name}</span>
                          {!cand.is_real_server && (
                            <span
                              title={cand.non_server_reason || 'Gerçek sunucu dışı kayıt şüphesi'}
                              className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-rose-500/15 text-rose-300 border border-rose-500/30 text-[10px]"
                            >
                              <ShieldAlert className="w-3 h-3" />
                              Sunucu Dışı
                            </span>
                          )}
                          {cand.conflicts.length > 0 && (
                            <span
                              title="Kaynaklar arasında çelişkili veri tespit edildi"
                              className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-300 text-[10px]"
                            >
                              <AlertTriangle className="w-3 h-3" />
                              Çelişki
                            </span>
                          )}
                          {cand.duplicate_warnings.length > 0 && (
                            <span
                              title={cand.duplicate_warnings.map((w) => w.reason).join(' | ')}
                              className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-sky-500/15 text-sky-300 text-[10px]"
                            >
                              Mükerrer Uyarısı
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] text-[#9A958C] mt-0.5 flex flex-wrap items-center gap-2">
                          {cand.website_url ? (
                            <a
                              href={cand.website_url}
                              target="_blank"
                              rel="noreferrer"
                              className="text-[#E8C966] hover:underline inline-flex items-center gap-1"
                            >
                              <span>{cand.canonical_domain || cand.website_url}</span>
                              <ExternalLink className="w-3 h-3" />
                            </a>
                          ) : (
                            <span>Resmi web sitesi henüz çıkarılamadı</span>
                          )}
                          {cand.discord_url && (
                            <a
                              href={cand.discord_url}
                              target="_blank"
                              rel="noreferrer"
                              className="text-indigo-300 hover:underline"
                            >
                              Discord
                            </a>
                          )}
                        </div>
                        {!cand.is_real_server && cand.non_server_reason && (
                          <div className="text-[11px] text-rose-300/90 mt-1">
                            Neden: {cand.non_server_reason}
                          </div>
                        )}
                        {cand.status === 'rejected' && cand.rejection_reason && (
                          <div className="text-[11px] text-rose-300 mt-1">
                            Red nedeni: {cand.rejection_reason}
                            {cand.rejected_count > 0 ? ` (Tekrar görülme: ${cand.rejected_count})` : ''}
                          </div>
                        )}
                      </td>

                      <td className="py-3 px-3 align-top">
                        <div className="text-[#E8E6E1] font-medium">
                          {cand.server_tags.join(', ') || cand.server_type || 'Belirtilmedi'}
                        </div>
                        <div className="text-[11px] text-[#9A958C] mt-0.5 font-mono-tabular">
                          {cand.max_level || 'Seviye belirtilmedi'}
                        </div>
                      </td>

                      <td className="py-3 px-3 align-top">
                        <div className="font-mono-tabular text-[#E8E6E1]">
                          {cand.opening_date || 'Belirsiz'}
                          {cand.opening_time ? ` • ${cand.opening_time}` : ''}
                        </div>
                        <span
                          className={`inline-block mt-1 px-1.5 py-0.5 rounded border text-[10px] ${openBadge.cls}`}
                        >
                          {openBadge.text}
                        </span>
                      </td>

                      <td className="py-3 px-3 align-top">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-mono-tabular font-bold text-[#E8C966]">
                            %{cand.confidence_score}
                          </span>
                          <span className={`px-1.5 py-0.5 rounded border text-[10px] ${tierBadge.cls}`}>
                            {tierBadge.text}
                          </span>
                        </div>
                        <div className="mt-1 flex flex-wrap items-center gap-1.5">
                          <span className={`px-1.5 py-0.5 rounded border text-[10px] ${verBadge.cls}`}>
                            {verBadge.text}
                          </span>
                        </div>
                        {cand.missing_fields.length > 0 && (
                          <div className="text-[10px] text-[#9A958C] mt-1">
                            Eksik: {cand.missing_fields.slice(0, 3).join(', ')}
                            {cand.missing_fields.length > 3 ? '...' : ''}
                          </div>
                        )}
                      </td>

                      <td className="py-3 px-3 align-top">
                        <div className="font-mono-tabular text-[#E8E6E1]">
                          {cand.independent_source_count || 1} bağımsız / {cand.source_count} toplam
                        </div>
                        <div className="text-[10px] text-[#9A958C] mt-0.5">
                          {formatDateTimeTr(cand.last_seen_at)}
                        </div>
                      </td>

                      <td className="py-3 px-4 align-top text-right">
                        <div className="inline-flex flex-wrap justify-end gap-1.5">
                          <button
                            type="button"
                            onClick={() => openCandidateModal(cand)}
                            className="px-2.5 py-1.5 rounded bg-[#161A24] border border-white/[0.1] text-[#E8E6E1] hover:border-[#D4AF37] cursor-pointer"
                          >
                            İncele / Düzenle
                          </button>
                          <button
                            type="button"
                            disabled={recheckingId === cand.id}
                            onClick={() => handleRecheckCandidate(cand.id)}
                            title="Kaynak sayfasını ve web sitesi erişimini V2 ile yeniden araştır"
                            className="p-1.5 rounded bg-[#161A24] border border-white/[0.1] text-[#9A958C] hover:text-white cursor-pointer disabled:opacity-50"
                          >
                            <RefreshCw className={`w-3.5 h-3.5 ${recheckingId === cand.id ? 'animate-spin' : ''}`} />
                          </button>
                          {cand.status !== 'published' && cand.status !== 'rejected' && (
                            <>
                              {cand.status === 'new' && (
                                <button
                                  type="button"
                                  disabled={savingCandidate}
                                  onClick={() => handleQuickMarkPending(cand)}
                                  title="Sonradan İncele (Onay Bekleyenlere Al)"
                                  className="px-2.5 py-1.5 rounded bg-sky-500/15 border border-sky-500/30 text-sky-300 hover:bg-sky-500/25 cursor-pointer"
                                >
                                  Sonradan İncele
                                </button>
                              )}
                              <button
                                type="button"
                                disabled={savingCandidate}
                                onClick={() =>
                                  cand.is_real_server
                                    ? handleApproveAndPublish(cand, false)
                                    : openCandidateModal(cand)
                                }
                                title={
                                  cand.is_real_server
                                    ? 'Onayla ve Server Bul vitrininde yayınla'
                                    : 'Sunucu dışı uyarısı var — önce inceleyerek yayınlayın'
                                }
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 hover:bg-emerald-500/25 cursor-pointer"
                              >
                                <CheckCircle2 className="w-3.5 h-3.5" />
                                <span>Yayınla</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => setRejectTarget(cand)}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded bg-rose-500/15 border border-rose-500/30 text-rose-300 hover:bg-rose-500/25 cursor-pointer"
                              >
                                <XCircle className="w-3.5 h-3.5" />
                                <span>Reddet</span>
                              </button>
                            </>
                          )}
                          {cand.status === 'published' && cand.published_server_slug && (
                            <button
                              type="button"
                              onClick={() => navigate(`/sunucular/${cand.published_server_slug}`)}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded bg-[#D4AF37]/15 border border-[#D4AF37]/30 text-[#E8C966] cursor-pointer"
                            >
                              <Eye className="w-3.5 h-3.5" />
                              <span>Sayfayı Aç</span>
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="space-y-6">
      {/* Status Banner */}
      {bannerMsg && (
        <div
          className={`rounded-xl px-4 py-3 text-xs border flex items-center justify-between gap-3 ${
            bannerMsg.type === 'ok'
              ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
              : 'bg-rose-500/10 border-rose-500/30 text-rose-300'
          }`}
        >
          <span>{bannerMsg.text}</span>
          <button type="button" onClick={() => setBannerMsg(null)} className="cursor-pointer opacity-70 hover:opacity-100">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Unread Scan Notification */}
      {overview?.unreadScanNotification && (
        <div className="rounded-xl bg-[#D4AF37]/10 border border-[#D4AF37]/30 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 text-xs text-[#F5F2EB]">
            <Compass className="w-4 h-4 text-[#E8C966] shrink-0" />
            <span>
              <strong>Tarama Bildirimi:</strong>{' '}
              {overview.unreadScanNotification.summary ||
                `Son taramada ${overview.unreadScanNotification.candidates_found} yeni sunucu adayı keşfedildi.`}
            </span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                setSubTab('candidates');
                setSmartFilter('new');
                handleMarkNotificationRead();
              }}
              className="px-3 py-1.5 rounded bg-[#D4AF37] text-[#08090D] text-xs font-semibold cursor-pointer"
            >
              Yeni Adayları İncele
            </button>
            <button
              type="button"
              onClick={handleMarkNotificationRead}
              className="px-2.5 py-1.5 rounded bg-white/[0.06] text-xs text-[#C8C3BA] cursor-pointer"
            >
              Okundu
            </button>
          </div>
        </div>
      )}

      {/* Active / Paused Chunked Scan Bar */}
      {(scanBusy || activeScan) && (
        <div className="rounded-xl bg-[#101218] border border-[#D4AF37]/30 p-4 flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-1">
            <div className="text-xs font-semibold text-[#E8C966] flex flex-wrap items-center gap-2">
              <RefreshCw className={`w-3.5 h-3.5 ${scanBusy || activeScan?.status === 'running' ? 'animate-spin' : ''}`} />
              <span>
                {scanBusy
                  ? `Parçalı keşif taraması çalışıyor (${activeScan ? `#${activeScan.id}` : 'yeni'})...`
                  : activeScan?.status === 'running'
                    ? `Aktif Tarama (#${activeScan.id})`
                    : `Duraklatılmış Tarama (#${activeScan?.id})`}
              </span>
              {activeScan && (
                <span
                  className={`px-2 py-0.5 rounded text-[11px] font-medium ${
                    getScanStatusBadge(scanBusy ? 'running' : activeScan.status).cls
                  }`}
                >
                  {getScanStatusBadge(scanBusy ? 'running' : activeScan.status).text}
                </span>
              )}
            </div>
            {activeScan && (
              <div className="text-xs text-[#9A958C] font-mono-tabular">
                {activeScan.pages_checked} sayfa işlendi • {activeScan.sources_checked} kaynak •{' '}
                {activeScan.candidates_found} yeni aday • {activeScan.candidates_updated} güncelleme •{' '}
                {activeScan.cursor_state?.queue?.length || 0} sayfa kuyrukta
                {(activeScan.cursor_state?.pending_signals?.length || 0) > 0
                  ? ` • ${activeScan.cursor_state?.pending_signals?.length} aday sinyali sırada`
                  : ''}
              </div>
            )}
          </div>
          {scanBusy ? (
            <button
              type="button"
              onClick={() => {
                pauseRequestedRef.current = true;
              }}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-amber-500/15 border border-amber-500/30 text-amber-300 text-xs font-semibold cursor-pointer"
            >
              <Pause className="w-3.5 h-3.5" />
              <span>Bu Adımdan Sonra Duraklat</span>
            </button>
          ) : activeScan?.status === 'running' ? (
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => handlePauseScan(activeScan.id)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-amber-500/15 border border-amber-500/30 text-amber-300 text-xs font-semibold cursor-pointer"
              >
                <Pause className="w-3.5 h-3.5" />
                <span>Güvenli Duraklat</span>
              </button>
              <button
                type="button"
                onClick={loadDiscoveryData}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#161A24] border border-white/[0.1] text-xs text-[#E8E6E1] cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>Yenile</span>
              </button>
            </div>
          ) : (
            activeScan &&
            activeScan.status === 'paused' && (
              <button
                type="button"
                onClick={() => handleStartScan('resume', undefined, activeScan.id)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#D4AF37] text-[#08090D] text-xs font-semibold cursor-pointer"
              >
                <Play className="w-3.5 h-3.5" />
                <span>Taramayı Sürdür</span>
              </button>
            )
          )}
        </div>
      )}

      {/* Sub-tabs */}
      <div className="flex flex-wrap gap-1.5 border-b border-white/[0.08] pb-3">
        {subTabs.map((t) => {
          const active = subTab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => {
                setSubTab(t.id);
                setSelectedIds([]);
              }}
              className={`inline-flex items-center gap-2 px-3 py-2 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                active
                  ? 'bg-[#D4AF37] text-[#08090D] font-semibold'
                  : 'bg-[#101218] border border-white/[0.08] text-[#B8B2A6] hover:text-white'
              }`}
            >
              <span>{t.label}</span>
              {t.count !== undefined && t.count > 0 && (
                <span
                  className={`font-mono-tabular text-[11px] px-1.5 py-0.5 rounded ${
                    active ? 'bg-[#08090D]/20 text-[#08090D]' : 'bg-white/[0.08] text-[#E8C966]'
                  }`}
                >
                  {t.count}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {/* TAB 1: OVERVIEW */}
      {subTab === 'overview' && overview && (
        <div className="space-y-6">
          <div className="rounded-xl bg-[#101218] border border-white/[0.08] p-5 flex flex-wrap items-center justify-between gap-4">
            <div className="space-y-1 max-w-2xl">
              <h2 className="font-display text-lg font-bold text-[#F5F2EB]">
                Akıllı Metin2 Sunucu Keşif ve Doğrulama Sistemi V2
              </h2>
              <p className="text-xs text-[#9A958C]">
                Rehber, server files, script ve kostüm içeriklerini eleyerek yalnızca gerçek Metin2 PvP
                sunucularını çoklu bağımsız kaynak kanıtlarıyla doğrular, Türkiye saatine (TRT UTC+3)
                göre açılış durumunu sınıflandırır ve mükerrer kayıtları yakalar.
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              {!scanBusy &&
                activeScan &&
                activeScan.status === 'paused' &&
                ((activeScan.cursor_state?.queue?.length || 0) > 0 ||
                  (activeScan.cursor_state?.pending_signals?.length || 0) > 0) && (
                  <button
                    type="button"
                    onClick={() => handleStartScan('resume', undefined, activeScan.id)}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-amber-500/20 border border-amber-500/40 text-amber-200 text-xs font-semibold hover:bg-amber-500/30 cursor-pointer"
                  >
                    <Play className="w-3.5 h-3.5" />
                    <span>Kaldığı Yerden Sürdür (#{activeScan.id})</span>
                  </button>
                )}
              <button
                type="button"
                disabled={scanBusy}
                onClick={() => handleStartScan('manual')}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#D4AF37] text-[#08090D] text-xs font-semibold hover:bg-[#E8C966] cursor-pointer disabled:opacity-50"
              >
                <Play className="w-3.5 h-3.5" />
                <span>Hemen Tarama Başlat</span>
              </button>
              <button
                type="button"
                disabled={scanBusy}
                onClick={() => handleStartScan('search')}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#161A24] border border-white/[0.1] text-xs text-[#E8E6E1] hover:border-[#D4AF37] cursor-pointer disabled:opacity-50"
              >
                <Search className="w-3.5 h-3.5" />
                <span>Arama Desenlerini Tara</span>
              </button>
              <button
                type="button"
                disabled={reclassifyBusy || scanBusy}
                onClick={handleReclassifyV2}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#161A24] border border-[#D4AF37]/30 text-xs text-[#E8C966] hover:border-[#D4AF37] cursor-pointer disabled:opacity-50"
              >
                <Sparkles className={`w-3.5 h-3.5 ${reclassifyBusy ? 'animate-spin' : ''}`} />
                <span>
                  {reclassifyProgress
                    ? `V2 Güncelleniyor (${reclassifyProgress.done}/${reclassifyProgress.total})`
                    : 'Mevcut Kayıtları V2 ile Güncelle'}
                </span>
              </button>
              <button
                type="button"
                disabled={scanBusy || overview.errorSourcesCount === 0}
                onClick={() => handleStartScan('retry_failed')}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#161A24] border border-white/[0.1] text-xs text-[#E8E6E1] hover:border-[#D4AF37] cursor-pointer disabled:opacity-40"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Hatalı Kaynakları Yenile ({overview.errorSourcesCount})</span>
              </button>
            </div>
          </div>

          {/* V2 KPI Grid */}
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            <button
              type="button"
              onClick={() => {
                setSubTab('candidates');
                setSmartFilter('new');
              }}
              className="text-left rounded-xl bg-[#101218] border border-white/[0.08] hover:border-[#D4AF37]/40 p-4 cursor-pointer"
            >
              <div className="text-[11px] text-[#9A958C]">Bugün Bulunan Gerçek Aday</div>
              <div className="font-mono-tabular text-2xl font-bold text-[#E8C966] mt-1">
                {overview.todayFound}
              </div>
              <div className="text-[11px] text-[#6E6A63] mt-1">
                Son 7 gün: {overview.weekFound} • Yeni: {overview.newCount}
              </div>
            </button>

            <button
              type="button"
              onClick={() => {
                setSubTab('candidates');
                setSmartFilter('all');
              }}
              className="text-left rounded-xl bg-[#101218] border border-white/[0.08] hover:border-[#D4AF37]/40 p-4 cursor-pointer"
            >
              <div className="text-[11px] text-[#9A958C]">Gerçek Sunucu / Toplam Kayıt</div>
              <div className="font-mono-tabular text-2xl font-bold text-[#F5F2EB] mt-1">
                {overview.realCandidatesCount}
              </div>
              <div className="text-[11px] text-[#6E6A63] mt-1">
                Toplam havuz: {overview.totalCandidates}
              </div>
            </button>

            <button
              type="button"
              onClick={() => {
                setSubTab('candidates');
                setSmartFilter('strong');
              }}
              className="text-left rounded-xl bg-[#101218] border border-white/[0.08] hover:border-emerald-500/40 p-4 cursor-pointer"
            >
              <div className="text-[11px] text-[#9A958C]">Güçlü Doğrulanan (85+)</div>
              <div className="font-mono-tabular text-2xl font-bold text-emerald-300 mt-1">
                {overview.strongVerifiedCount}
              </div>
              <div className="text-[11px] text-[#6E6A63] mt-1">Çelişkisiz çoklu kanıt</div>
            </button>

            <button
              type="button"
              onClick={() => {
                setSubTab('candidates');
                setSmartFilter('review');
              }}
              className="text-left rounded-xl bg-[#101218] border border-white/[0.08] hover:border-amber-500/40 p-4 cursor-pointer"
            >
              <div className="text-[11px] text-[#9A958C]">İnceleme Bekleyenler</div>
              <div className="font-mono-tabular text-2xl font-bold text-sky-300 mt-1">
                {overview.reviewNeededCount}
              </div>
              <div className="text-[11px] text-[#6E6A63] mt-1">
                Onay bekleyen: {overview.pendingApprovalCount}
              </div>
            </button>

            <button
              type="button"
              onClick={() => {
                setSubTab('candidates');
                setSmartFilter('conflicted');
              }}
              className="text-left rounded-xl bg-[#101218] border border-white/[0.08] hover:border-amber-500/40 p-4 cursor-pointer"
            >
              <div className="text-[11px] text-[#9A958C]">Çelişkili Kayıtlar</div>
              <div className="font-mono-tabular text-2xl font-bold text-amber-300 mt-1">
                {overview.conflictedCount}
              </div>
              <div className="text-[11px] text-[#6E6A63] mt-1">Tarih/URL uyuşmazlığı</div>
            </button>

            <button
              type="button"
              onClick={() => {
                setSubTab('candidates');
                setSmartFilter('duplicates');
              }}
              className="text-left rounded-xl bg-[#101218] border border-white/[0.08] hover:border-sky-500/40 p-4 cursor-pointer"
            >
              <div className="text-[11px] text-[#9A958C]">Olası Mükerrerler</div>
              <div className="font-mono-tabular text-2xl font-bold text-sky-200 mt-1">
                {overview.duplicateCount}
              </div>
              <div className="text-[11px] text-[#6E6A63] mt-1">Birleştirme / inceleme uyarısı</div>
            </button>

            <button
              type="button"
              onClick={() => {
                setSubTab('candidates');
                setSmartFilter('non_server');
              }}
              className="text-left rounded-xl bg-[#101218] border border-white/[0.08] hover:border-rose-500/40 p-4 cursor-pointer"
            >
              <div className="text-[11px] text-[#9A958C]">Sunucu Dışı / Geçmiş Tarihli</div>
              <div className="font-mono-tabular text-2xl font-bold text-rose-300 mt-1">
                {overview.nonServerCount}
              </div>
              <div className="text-[11px] text-[#6E6A63] mt-1">
                Daha önce açılmış: {overview.pastOpenedCount}
              </div>
            </button>

            <div className="rounded-xl bg-[#101218] border border-white/[0.08] p-4">
              <div className="text-[11px] text-[#9A958C]">Yayın / Red & Hata Özeti</div>
              <div className="font-mono-tabular text-2xl font-bold text-emerald-300 mt-1">
                {overview.publishedCount}
                <span className="text-sm font-normal text-[#6E6A63]"> / {overview.rejectedCount} red</span>
              </div>
              <div className="text-[11px] text-[#6E6A63] mt-1">
                Aktif kaynak: {overview.activeSourcesCount} • Tarama hatası: {overview.scanErrorsCount}
              </div>
            </div>
          </div>

          {/* Last Scan Summary Card */}
          {overview.lastScan && (
            <div className="rounded-xl bg-[#101218] border border-white/[0.08] p-5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs font-semibold text-[#F5F2EB]">
                  <Clock className="w-4 h-4 text-[#E8C966]" />
                  <span>Son Tarama Özeti (#{overview.lastScan.id})</span>
                  <span className={`px-2 py-0.5 rounded text-[11px] ${getScanStatusBadge(overview.lastScan.status).cls}`}>
                    {getScanStatusBadge(overview.lastScan.status).text}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => handleOpenScanLogs(overview.lastScan!)}
                  className="text-xs text-[#E8C966] hover:underline cursor-pointer"
                >
                  Log Kayıtlarını Gör
                </button>
              </div>
              <p className="text-xs text-[#C8C3BA]">{overview.lastScan.summary || 'Özet yok.'}</p>
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 pt-1 text-xs font-mono-tabular text-[#9A958C]">
                <div>Kaynak: {overview.lastScan.sources_checked}</div>
                <div>Sayfa: {overview.lastScan.pages_checked}</div>
                <div>Yeni Aday: {overview.lastScan.candidates_found}</div>
                <div>Atlanan / Elenen: {overview.lastScan.duplicates_skipped}</div>
                <div>Hata: {overview.lastScan.errors_count}</div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* CANDIDATE LIST TABS */}
      {subTab === 'candidates' && renderCandidateTable(filterCandidates('smart'), 'smart')}
      {subTab === 'pending_approval' &&
        renderCandidateTable(filterCandidates('pending_approval'), 'pending_approval')}
      {subTab === 'published' && renderCandidateTable(filterCandidates('published'), 'published')}
      {subTab === 'rejected' && renderCandidateTable(filterCandidates('rejected'), 'rejected')}

      {/* TAB 6: SOURCES MANAGEMENT */}
      {subTab === 'sources' && (
        <div className="space-y-6">
          {/* Pending Discovered Sources Queue */}
          {pendingSources.length > 0 && (
            <div className="rounded-xl bg-[#101218] border border-amber-500/30 p-5 space-y-3">
              <h3 className="font-display text-sm font-bold text-amber-300">
                Keşfedilen Yeni Kaynaklar — Yönetici Onayı Bekliyor ({pendingSources.length})
              </h3>
              <div className="divide-y divide-white/[0.06]">
                {pendingSources.map((src) => (
                  <div key={src.id} className="py-3 flex flex-wrap items-center justify-between gap-3 text-xs">
                    <div>
                      <div className="font-semibold text-[#F5F2EB]">{src.name}</div>
                      <div className="text-[#E8C966] break-all">{src.base_url}</div>
                      {src.discovered_from_url && (
                        <div className="text-[11px] text-[#9A958C]">
                          Bulunduğu sayfa: {src.discovered_from_url}
                        </div>
                      )}
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() =>
                          handleUpdateSourceStatus(src, {
                            approval_status: 'approved',
                            is_active: true,
                          })
                        }
                        className="px-3 py-1.5 rounded bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 cursor-pointer"
                      >
                        Onayla ve Aktifleştir
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          handleUpdateSourceStatus(src, {
                            approval_status: 'rejected',
                            is_active: false,
                          })
                        }
                        className="px-3 py-1.5 rounded bg-rose-500/15 border border-rose-500/30 text-rose-300 cursor-pointer"
                      >
                        Reddet
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Add New Source Form */}
          <form
            onSubmit={handleAddSource}
            className="rounded-xl bg-[#101218] border border-white/[0.08] p-5 space-y-4"
          >
            <h3 className="font-display text-sm font-bold text-[#F5F2EB] flex items-center gap-2">
              <Plus className="w-4 h-4 text-[#E8C966]" />
              <span>Yeni Keşif Kaynağı Ekle</span>
            </h3>
            <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
              <input
                type="text"
                required
                value={newSourceName}
                onChange={(e) => setNewSourceName(e.target.value)}
                placeholder="Kaynak Adı (örn. Metin2List)"
                className="px-3 py-2 rounded-lg bg-[#08090D] border border-white/[0.1] text-xs text-[#F5F2EB]"
              />
              <input
                type="url"
                required
                value={newSourceUrl}
                onChange={(e) => setNewSourceUrl(e.target.value)}
                placeholder="https://ornek-site.com/..."
                className="md:col-span-2 px-3 py-2 rounded-lg bg-[#08090D] border border-white/[0.1] text-xs text-[#F5F2EB]"
              />
              <select
                value={newSourceType}
                onChange={(e) => setNewSourceType(e.target.value as DiscoverySourceType)}
                className="px-3 py-2 rounded-lg bg-[#08090D] border border-white/[0.1] text-xs text-[#F5F2EB]"
              >
                {Object.entries(SOURCE_TYPE_LABELS).map(([k, label]) => (
                  <option key={k} value={k}>
                    {label}
                  </option>
                ))}
              </select>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-4 gap-3 items-center">
              <div className="flex items-center gap-2 text-xs text-[#9A958C]">
                <span>Güvenilirlik (10-100):</span>
                <input
                  type="number"
                  min={10}
                  max={100}
                  value={newSourceReliability}
                  onChange={(e) => setNewSourceReliability(Number(e.target.value))}
                  className="w-20 px-2.5 py-1.5 rounded bg-[#08090D] border border-white/[0.1] text-xs text-[#F5F2EB]"
                />
              </div>
              <input
                type="text"
                value={newSourceNotes}
                onChange={(e) => setNewSourceNotes(e.target.value)}
                placeholder="Notlar (opsiyonel)"
                className="md:col-span-2 px-3 py-2 rounded-lg bg-[#08090D] border border-white/[0.1] text-xs text-[#F5F2EB]"
              />
              <button
                type="submit"
                className="px-4 py-2 rounded-lg bg-[#D4AF37] text-[#08090D] text-xs font-semibold cursor-pointer"
              >
                Kaynağı Ekle
              </button>
            </div>
          </form>

          {/* Sources Table */}
          <div className="rounded-xl bg-[#101218] border border-white/[0.08] overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-white/[0.08] text-[11px] uppercase tracking-wider text-[#9A958C]">
                  <th className="py-3 px-4">Kaynak</th>
                  <th className="py-3 px-3">Tür</th>
                  <th className="py-3 px-3">Güven</th>
                  <th className="py-3 px-3">Son Durum</th>
                  <th className="py-3 px-4 text-right">İşlemler</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.06] text-xs">
                {approvedSources.map((src) => (
                  <tr key={src.id} className="hover:bg-white/[0.02]">
                    <td className="py-3 px-4 align-top">
                      <div className="font-semibold text-[#F5F2EB] flex items-center gap-2">
                        <span>{src.name}</span>
                        {!src.is_active && (
                          <span className="px-1.5 py-0.5 rounded bg-white/[0.08] text-[#9A958C] text-[10px]">
                            Pasif
                          </span>
                        )}
                        {src.approval_status === 'rejected' && (
                          <span className="px-1.5 py-0.5 rounded bg-rose-500/15 text-rose-300 text-[10px]">
                            Reddedildi
                          </span>
                        )}
                      </div>
                      <a
                        href={src.base_url}
                        target="_blank"
                        rel="noreferrer"
                        className="text-[11px] text-[#E8C966] hover:underline break-all"
                      >
                        {src.base_url}
                      </a>
                    </td>
                    <td className="py-3 px-3 align-top text-[#C8C3BA]">
                      {SOURCE_TYPE_LABELS[src.source_type] || src.source_type}
                    </td>
                    <td className="py-3 px-3 align-top font-mono-tabular text-[#E8C966]">
                      %{src.reliability_score}
                    </td>
                    <td className="py-3 px-3 align-top">
                      {src.last_error ? (
                        <div className="text-rose-300 text-[11px] max-w-xs">
                          Hata ({src.error_count}): {src.last_error}
                        </div>
                      ) : src.last_success_at ? (
                        <div className="text-emerald-300 text-[11px]">
                          Başarılı: {formatDateTimeTr(src.last_success_at)}
                        </div>
                      ) : (
                        <div className="text-[#9A958C] text-[11px]">Henüz taranmadı</div>
                      )}
                    </td>
                    <td className="py-3 px-4 align-top text-right">
                      <div className="inline-flex flex-wrap justify-end gap-1.5">
                        <button
                          type="button"
                          disabled={scanBusy || src.approval_status === 'rejected'}
                          onClick={() => handleStartScan('source', src.id)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded bg-[#D4AF37]/15 border border-[#D4AF37]/30 text-[#E8C966] cursor-pointer disabled:opacity-40"
                        >
                          <Play className="w-3 h-3" />
                          <span>Tara</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleUpdateSourceStatus(src, { is_active: !src.is_active })}
                          className="px-2.5 py-1.5 rounded bg-[#161A24] border border-white/[0.1] text-[#C8C3BA] cursor-pointer"
                        >
                          {src.is_active ? 'Pasifleştir' : 'Aktifleştir'}
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditingSource(src)}
                          className="px-2.5 py-1.5 rounded bg-[#161A24] border border-white/[0.1] text-[#C8C3BA] cursor-pointer"
                        >
                          Düzenle
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteSource(src)}
                          title="Kaynağı sil (bulunan adaylar korunur)"
                          className="p-1.5 rounded bg-rose-500/10 border border-rose-500/20 text-rose-300 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 7: SCANS HISTORY & CRON SETTINGS */}
      {subTab === 'scans' && (
        <div className="grid grid-cols-1 xl:grid-cols-3 gap-6">
          {/* Scan History */}
          <div className="xl:col-span-2 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="font-display text-base font-bold text-[#F5F2EB]">
                Tarama Geçmişi ve Loglar
              </h3>
              <button
                type="button"
                disabled={scanBusy}
                onClick={handleTriggerCronTest}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#161A24] border border-white/[0.1] text-xs text-[#E8C966] hover:border-[#D4AF37] cursor-pointer disabled:opacity-50"
              >
                <Clock className="w-3.5 h-3.5" />
                <span>Cron Rutinini Şimdi Çalıştır</span>
              </button>
            </div>

            <div className="rounded-xl bg-[#101218] border border-white/[0.08] overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-white/[0.08] text-[11px] uppercase tracking-wider text-[#9A958C]">
                    <th className="py-3 px-4">Tarama</th>
                    <th className="py-3 px-3">Durum</th>
                    <th className="py-3 px-3">Sonuçlar</th>
                    <th className="py-3 px-3">Süre</th>
                    <th className="py-3 px-4 text-right">Detay</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.06] text-xs">
                  {scans.map((sc) => {
                    const sb = getScanStatusBadge(sc.status);
                    const qCount = sc.cursor_state?.queue?.length || 0;
                    const pCount = sc.cursor_state?.pending_signals?.length || 0;
                    return (
                      <tr key={sc.id} className="hover:bg-white/[0.02]">
                        <td className="py-3 px-4 align-top">
                          <div className="font-semibold text-[#F5F2EB]">
                            #{sc.id} • {sc.scan_type}
                          </div>
                          <div className="text-[11px] text-[#9A958C]">
                            {formatDateTimeTr(sc.started_at)}
                          </div>
                          {sc.summary && (
                            <div className="text-[11px] text-[#C8C3BA] mt-1 max-w-md">{sc.summary}</div>
                          )}
                        </td>
                        <td className="py-3 px-3 align-top">
                          <span className={`px-2 py-0.5 rounded text-[11px] ${sb.cls}`}>{sb.text}</span>
                        </td>
                        <td className="py-3 px-3 align-top font-mono-tabular text-[11px] text-[#C8C3BA]">
                          <div>{sc.pages_checked} sayfa / {sc.sources_checked} kaynak</div>
                          <div className="text-[#E8C966]">
                            +{sc.candidates_found} yeni / {sc.duplicates_skipped} atlandı
                          </div>
                          {(qCount > 0 || pCount > 0) && (
                            <div className="text-amber-300 mt-0.5">
                              {qCount} sayfa kuyrukta{pCount > 0 ? ` • ${pCount} aday sinyali` : ''}
                            </div>
                          )}
                        </td>
                        <td className="py-3 px-3 align-top font-mono-tabular text-[#9A958C]">
                          {(sc.duration_ms / 1000).toFixed(1)}s
                        </td>
                        <td className="py-3 px-4 align-top text-right">
                          <div className="inline-flex gap-1.5">
                            {sc.status === 'running' && !scanBusy && (
                              <button
                                type="button"
                                onClick={() => handlePauseScan(sc.id)}
                                className="px-2.5 py-1.5 rounded bg-amber-500/15 border border-amber-500/30 text-amber-300 font-semibold cursor-pointer"
                              >
                                Duraklat
                              </button>
                            )}
                            {sc.status === 'paused' && (qCount > 0 || pCount > 0) && (
                              <button
                                type="button"
                                disabled={scanBusy}
                                onClick={() => handleStartScan('resume', undefined, sc.id)}
                                className="px-2.5 py-1.5 rounded bg-[#D4AF37] text-[#08090D] font-semibold cursor-pointer"
                              >
                                Devam Et
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => handleOpenScanLogs(sc)}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded bg-[#161A24] border border-white/[0.1] text-[#E8E6E1] cursor-pointer"
                            >
                              <FileText className="w-3 h-3" />
                              <span>Loglar</span>
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          {/* Cron & Limits Settings */}
          <form
            onSubmit={handleSaveSettings}
            className="rounded-xl bg-[#101218] border border-white/[0.08] p-5 space-y-4 h-fit"
          >
            <h3 className="font-display text-base font-bold text-[#F5F2EB] flex items-center gap-2">
              <Settings className="w-4 h-4 text-[#E8C966]" />
              <span>Zamanlama & Tarama Limitleri</span>
            </h3>

            <label className="flex items-center justify-between gap-3 p-3 rounded-lg bg-[#08090D] border border-white/[0.08] cursor-pointer">
              <div>
                <div className="text-xs font-semibold text-[#F5F2EB]">Otomatik Günlük Tarama (Cron)</div>
                <div className="text-[11px] text-[#9A958C]">
                  Her gün 06:00 TRT (03:00 UTC) otomatik çalışır
                </div>
              </div>
              <input
                type="checkbox"
                checked={Boolean(settingsDraft.cron_enabled)}
                onChange={(e) =>
                  setSettingsDraft((prev) => ({ ...prev, cron_enabled: e.target.checked }))
                }
                className="w-4 h-4 accent-[#D4AF37]"
              />
            </label>

            <label className="flex items-center justify-between gap-3 p-3 rounded-lg bg-[#08090D] border border-white/[0.08] cursor-pointer">
              <div>
                <div className="text-xs font-semibold text-[#F5F2EB]">Yeni Kaynak Keşfi</div>
                <div className="text-[11px] text-[#9A958C]">
                  Bulunan yeni listeleri yönetici onayına düşürür
                </div>
              </div>
              <input
                type="checkbox"
                checked={Boolean(settingsDraft.discover_new_sources)}
                onChange={(e) =>
                  setSettingsDraft((prev) => ({
                    ...prev,
                    discover_new_sources: e.target.checked,
                  }))
                }
                className="w-4 h-4 accent-[#D4AF37]"
              />
            </label>

            <div className="grid grid-cols-2 gap-3 text-xs">
              <div>
                <label className="block text-[11px] text-[#9A958C] mb-1">Max Kaynak / Tarama</label>
                <input
                  type="number"
                  min={1}
                  max={20}
                  value={settingsDraft.max_sources_per_scan ?? 6}
                  onChange={(e) =>
                    setSettingsDraft((p) => ({ ...p, max_sources_per_scan: Number(e.target.value) }))
                  }
                  className="w-full px-3 py-2 rounded-lg bg-[#08090D] border border-white/[0.1] text-[#F5F2EB]"
                />
              </div>
              <div>
                <label className="block text-[11px] text-[#9A958C] mb-1">Max Sayfa / Kaynak</label>
                <input
                  type="number"
                  min={1}
                  max={20}
                  value={settingsDraft.max_pages_per_source ?? 8}
                  onChange={(e) =>
                    setSettingsDraft((p) => ({ ...p, max_pages_per_source: Number(e.target.value) }))
                  }
                  className="w-full px-3 py-2 rounded-lg bg-[#08090D] border border-white/[0.1] text-[#F5F2EB]"
                />
              </div>
              <div>
                <label className="block text-[11px] text-[#9A958C] mb-1">Max Sayfa / Adım (Worker Güvenli)</label>
                <input
                  type="number"
                  min={1}
                  max={3}
                  value={Math.min(3, settingsDraft.max_pages_per_chunk ?? 2)}
                  onChange={(e) =>
                    setSettingsDraft((p) => ({ ...p, max_pages_per_chunk: Number(e.target.value) }))
                  }
                  className="w-full px-3 py-2 rounded-lg bg-[#08090D] border border-white/[0.1] text-[#F5F2EB]"
                />
              </div>
              <div>
                <label className="block text-[11px] text-[#9A958C] mb-1">Zaman Aşımı (ms)</label>
                <input
                  type="number"
                  min={2000}
                  max={10000}
                  step={500}
                  value={settingsDraft.request_timeout_ms ?? 6000}
                  onChange={(e) =>
                    setSettingsDraft((p) => ({ ...p, request_timeout_ms: Number(e.target.value) }))
                  }
                  className="w-full px-3 py-2 rounded-lg bg-[#08090D] border border-white/[0.1] text-[#F5F2EB]"
                />
              </div>
            </div>

            <div>
              <label className="block text-[11px] text-[#9A958C] mb-1">
                Arama Keşfi Sorgu Desenleri (Her satıra 1 sorgu)
              </label>
              <textarea
                rows={4}
                value={searchPatternsText}
                onChange={(e) => setSearchPatternsText(e.target.value)}
                className="w-full px-3 py-2 rounded-lg bg-[#08090D] border border-white/[0.1] text-xs text-[#F5F2EB]"
              />
            </div>

            <button
              type="submit"
              disabled={savingSettings}
              className="w-full py-2.5 rounded-lg bg-[#D4AF37] text-[#08090D] text-xs font-semibold cursor-pointer disabled:opacity-50"
            >
              {savingSettings ? 'Kaydediliyor...' : 'Ayarları Kaydet'}
            </button>
          </form>
        </div>
      )}

      {/* CANDIDATE DETAIL / PROVENANCE / MERGE / PUBLISH MODAL */}
      {selectedCandidate && (
        <div className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4 overflow-y-auto">
          <div className="w-full max-w-4xl rounded-2xl bg-[#101218] border border-white/[0.12] p-6 space-y-5 my-8">
            <div className="flex items-start justify-between gap-4 border-b border-white/[0.08] pb-4">
              <div className="space-y-1.5">
                <div className="flex flex-wrap items-center gap-2 text-xs font-mono-tabular text-[#E8C966]">
                  <span>
                    Aday #{selectedCandidate.id} • Güven Skoru: %{selectedCandidate.confidence_score} •{' '}
                    {selectedCandidate.independent_source_count} bağımsız / {selectedCandidate.source_count} kaynak
                  </span>
                  <span
                    className={`px-1.5 py-0.5 rounded border text-[10px] ${
                      getConfidenceTierBadge(selectedCandidate.confidence_tier).cls
                    }`}
                  >
                    {getConfidenceTierBadge(selectedCandidate.confidence_tier).text}
                  </span>
                  <span
                    className={`px-1.5 py-0.5 rounded border text-[10px] ${
                      getOpeningStatusBadge(selectedCandidate.opening_status).cls
                    }`}
                  >
                    {getOpeningStatusBadge(selectedCandidate.opening_status).text}
                  </span>
                </div>
                <h3 className="font-display text-xl font-bold text-[#F5F2EB]">
                  {selectedCandidate.server_name}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setSelectedCandidate(null)}
                className="p-1.5 rounded-lg bg-white/[0.06] text-[#9A958C] hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Real-server warning */}
            {!selectedCandidate.is_real_server && (
              <div className="rounded-xl bg-rose-500/10 border border-rose-500/30 p-3.5 text-xs text-rose-200 flex items-start gap-2">
                <ShieldAlert className="w-4 h-4 text-rose-300 shrink-0 mt-0.5" />
                <div>
                  <strong>Gerçek Metin2 Sunucusu Olmadığı Düşünülüyor:</strong>{' '}
                  {selectedCandidate.non_server_reason ||
                    'Rehber, script veya sunucu kanıtı eksik içerik şüphesi.'}
                </div>
              </div>
            )}

            {/* Conflict Alerts */}
            {selectedCandidate.conflicts.length > 0 && (
              <div className="rounded-xl bg-amber-500/10 border border-amber-500/30 p-3.5 space-y-2 text-xs">
                <div className="font-semibold text-amber-300 flex items-center gap-1.5">
                  <AlertTriangle className="w-4 h-4" />
                  <span>Kaynaklar Arasında Çelişkili Alanlar Tespit Edildi</span>
                </div>
                {selectedCandidate.conflicts.map((conf) => (
                  <div key={conf.field} className="text-[#E8E6E1] pl-2 border-l border-amber-500/40">
                    <span className="font-semibold">{conf.field}:</span>{' '}
                    {conf.values.map((v, i) => (
                      <span key={i}>
                        {i > 0 ? ' vs ' : ''}
                        <code className="text-amber-200">{v.value}</code> ({v.source_name})
                      </span>
                    ))}
                  </div>
                ))}
              </div>
            )}

            {/* Duplicate Warnings + One-Click Merge */}
            {(selectedCandidate.duplicate_warnings.length > 0 || selectedCandidate.status !== 'published') && (
              <div className="rounded-xl bg-sky-500/10 border border-sky-500/30 p-3.5 space-y-2 text-xs">
                <div className="font-semibold text-sky-300 flex items-center justify-between gap-2">
                  <span>Mükerrer / Benzerlik Uyarıları ve Birleştirme</span>
                </div>
                {selectedCandidate.duplicate_warnings.length === 0 ? (
                  <div className="text-[#9A958C]">Otomatik mükerrer uyarısı yok.</div>
                ) : (
                  <div className="space-y-1.5">
                    {selectedCandidate.duplicate_warnings.map((w, idx) => (
                      <div key={idx} className="flex flex-wrap items-center justify-between gap-2 text-[#C8C3BA]">
                        <span>
                          • <strong>{w.matched_name}</strong> — {w.reason}
                        </span>
                        {w.candidate_id && selectedCandidate.status !== 'published' && (
                          <button
                            type="button"
                            disabled={mergingId === w.candidate_id}
                            onClick={() => handleMergeDuplicate(selectedCandidate.id, w.candidate_id!)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-[#D4AF37] text-[#08090D] text-[11px] font-semibold cursor-pointer disabled:opacity-50"
                          >
                            <GitMerge className="w-3 h-3" />
                            <span>
                              {mergingId === w.candidate_id
                                ? 'Birleştiriliyor...'
                                : `#${w.candidate_id} Kaydını Bu Adayla Birleştir`}
                            </span>
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                )}

                {selectedCandidate.status !== 'published' && (
                  <div className="flex flex-wrap items-center gap-2 pt-1 border-t border-sky-500/20">
                    <select
                      value={manualMergeTargetId}
                      onChange={(e) => setManualMergeTargetId(e.target.value)}
                      className="flex-1 min-w-[200px] px-2.5 py-1.5 rounded bg-[#08090D] border border-white/[0.1] text-xs text-[#F5F2EB]"
                    >
                      <option value="">Manuel mükerrer aday seçerek birleştir...</option>
                      {candidates
                        .filter((c) => c.id !== selectedCandidate.id && c.status !== 'published' && c.status !== 'rejected')
                        .map((c) => (
                          <option key={c.id} value={c.id}>
                            #{c.id} • {c.server_name} ({c.canonical_domain || 'domain yok'})
                          </option>
                        ))}
                    </select>
                    <button
                      type="button"
                      disabled={!manualMergeTargetId || mergingId !== null}
                      onClick={() =>
                        manualMergeTargetId &&
                        handleMergeDuplicate(selectedCandidate.id, Number(manualMergeTargetId))
                      }
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded bg-[#161A24] border border-sky-500/30 text-sky-200 text-xs cursor-pointer disabled:opacity-40"
                    >
                      <GitMerge className="w-3.5 h-3.5" />
                      <span>Seçileni Birleştir</span>
                    </button>
                  </div>
                )}
              </div>
            )}

            {selectedCandidate.missing_fields.length > 0 && (
              <div className="text-xs text-[#9A958C]">
                <strong>Eksik alanlar:</strong> {selectedCandidate.missing_fields.join(', ')}
              </div>
            )}

            {/* Editable Fields Grid */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div>
                <label className="block text-[11px] text-[#9A958C] mb-1">Sunucu Adı</label>
                <input
                  type="text"
                  value={editForm.server_name || ''}
                  onChange={(e) => setEditForm((p) => ({ ...p, server_name: e.target.value }))}
                  className="w-full px-3 py-2 rounded-lg bg-[#08090D] border border-white/[0.1] text-[#F5F2EB]"
                />
              </div>
              <div>
                <label className="block text-[11px] text-[#9A958C] mb-1">Maksimum Seviye</label>
                <input
                  type="text"
                  placeholder="örn. 1-105"
                  value={editForm.max_level || ''}
                  onChange={(e) => setEditForm((p) => ({ ...p, max_level: e.target.value }))}
                  className="w-full px-3 py-2 rounded-lg bg-[#08090D] border border-white/[0.1] text-[#F5F2EB]"
                />
              </div>
              <div>
                <label className="block text-[11px] text-[#9A958C] mb-1">Resmi Web Sitesi URL</label>
                <input
                  type="url"
                  value={editForm.website_url || ''}
                  onChange={(e) => setEditForm((p) => ({ ...p, website_url: e.target.value }))}
                  className="w-full px-3 py-2 rounded-lg bg-[#08090D] border border-white/[0.1] text-[#F5F2EB]"
                />
              </div>
              <div>
                <label className="block text-[11px] text-[#9A958C] mb-1">Discord Davet URL</label>
                <input
                  type="url"
                  value={editForm.discord_url || ''}
                  onChange={(e) => setEditForm((p) => ({ ...p, discord_url: e.target.value }))}
                  className="w-full px-3 py-2 rounded-lg bg-[#08090D] border border-white/[0.1] text-[#F5F2EB]"
                />
              </div>
              <div>
                <label className="block text-[11px] text-[#9A958C] mb-1">Açılış Tarihi (YYYY-AA-GG)</label>
                <input
                  type="text"
                  placeholder="2026-12-06"
                  value={editForm.opening_date || ''}
                  onChange={(e) => setEditForm((p) => ({ ...p, opening_date: e.target.value }))}
                  className="w-full px-3 py-2 rounded-lg bg-[#08090D] border border-white/[0.1] text-[#F5F2EB]"
                />
              </div>
              <div>
                <label className="block text-[11px] text-[#9A958C] mb-1">Açılış Saati (TRT)</label>
                <input
                  type="text"
                  placeholder="21:00"
                  value={editForm.opening_time || ''}
                  onChange={(e) => setEditForm((p) => ({ ...p, opening_time: e.target.value }))}
                  className="w-full px-3 py-2 rounded-lg bg-[#08090D] border border-white/[0.1] text-[#F5F2EB]"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-[11px] text-[#9A958C] mb-1">Sunucu Türü Etiketleri</label>
                <div className="flex flex-wrap gap-1.5">
                  {SERVER_TAG_OPTIONS.map((tag) => {
                    const selected = (editForm.server_tags || []).includes(tag);
                    return (
                      <button
                        key={tag}
                        type="button"
                        onClick={() => {
                          const current = editForm.server_tags || [];
                          const next = selected
                            ? current.filter((t) => t !== tag)
                            : [...current, tag];
                          setEditForm((p) => ({
                            ...p,
                            server_tags: next,
                            server_type: next[0] || 'Emek',
                          }));
                        }}
                        className={`px-2.5 py-1 rounded border text-[11px] cursor-pointer ${
                          selected
                            ? 'bg-[#D4AF37] text-[#08090D] border-[#D4AF37] font-semibold'
                            : 'bg-[#08090D] text-[#C8C3BA] border-white/[0.1]'
                        }`}
                      >
                        {tag}
                      </button>
                    );
                  })}
                </div>
              </div>
              <div className="sm:col-span-2">
                <label className="block text-[11px] text-[#9A958C] mb-1">Logo / Kapak Görseli URL</label>
                <input
                  type="text"
                  value={editForm.logo_url || ''}
                  onChange={(e) => setEditForm((p) => ({ ...p, logo_url: e.target.value }))}
                  className="w-full px-3 py-2 rounded-lg bg-[#08090D] border border-white/[0.1] text-[#F5F2EB]"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-[11px] text-[#9A958C] mb-1">Kısa Açıklama / Tanıtım Özeti</label>
                <textarea
                  rows={3}
                  value={editForm.description || ''}
                  onChange={(e) => setEditForm((p) => ({ ...p, description: e.target.value }))}
                  className="w-full px-3 py-2 rounded-lg bg-[#08090D] border border-white/[0.1] text-[#F5F2EB]"
                />
              </div>
            </div>

            {/* Rich Source Provenance Panel */}
            <div className="rounded-xl bg-[#08090D] border border-white/[0.08] p-3.5 space-y-2.5">
              <div className="text-xs font-semibold text-[#F5F2EB] flex items-center justify-between gap-2">
                <span className="flex items-center gap-1.5">
                  <Globe className="w-3.5 h-3.5 text-[#E8C966]" />
                  <span>
                    Bulunduğu Kaynaklar ve Alan Kanıtları ({selectedCandidate.sources?.length || 0} kayıt)
                  </span>
                </span>
                <span className="text-[11px] text-[#9A958C] font-mono-tabular">
                  {selectedCandidate.independent_source_count} bağımsız doğrulama
                </span>
              </div>
              <div className="space-y-2 max-h-52 overflow-y-auto text-[11px]">
                {(selectedCandidate.sources || []).map((src) => {
                  const ed = src.extracted_data || {};
                  const obsTitle = typeof ed.observed_title === 'string' ? ed.observed_title : null;
                  const verifiedFields = Array.isArray(ed.verified_fields)
                    ? (ed.verified_fields as string[])
                    : [];
                  const conflictedFields = Array.isArray(ed.conflicted_fields)
                    ? (ed.conflicted_fields as string[])
                    : [];
                  return (
                    <div
                      key={src.id}
                      className="rounded-lg bg-[#101218] border border-white/[0.06] p-2.5 space-y-1"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="truncate max-w-xl">
                          <strong className="text-[#E8E6E1]">{src.source_name}:</strong>{' '}
                          <a
                            href={src.source_url}
                            target="_blank"
                            rel="noreferrer"
                            className="text-[#E8C966] hover:underline"
                          >
                            {src.source_url}
                          </a>
                        </div>
                        <span className="shrink-0 font-mono-tabular text-[#9A958C]">
                          Keşif: {formatDateTimeTr(src.discovered_at || src.last_checked_at)}
                        </span>
                      </div>
                      {obsTitle && (
                        <div className="text-[#C8C3BA]">
                          <span className="text-[#9A958C]">Görülen başlık:</span> {obsTitle}
                        </div>
                      )}
                      <div className="flex flex-wrap gap-2 text-[10px] text-[#9A958C]">
                        {typeof ed.website_url === 'string' && ed.website_url && (
                          <span>Site: {ed.website_url}</span>
                        )}
                        {typeof ed.opening_date === 'string' && ed.opening_date && (
                          <span>Tarih: {ed.opening_date}</span>
                        )}
                        {typeof ed.max_level === 'string' && ed.max_level && (
                          <span>Seviye: {ed.max_level}</span>
                        )}
                        {verifiedFields.length > 0 && (
                          <span className="text-emerald-300">
                            Doğrulanan: {verifiedFields.join(', ')}
                          </span>
                        )}
                        {conflictedFields.length > 0 && (
                          <span className="text-amber-300">
                            Çelişen: {conflictedFields.join(', ')}
                          </span>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Modal Footer Actions */}
            <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-white/[0.08]">
              <button
                type="button"
                disabled={recheckingId === selectedCandidate.id}
                onClick={() => handleRecheckCandidate(selectedCandidate.id)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#161A24] border border-white/[0.1] text-xs text-[#E8E6E1] cursor-pointer"
              >
                <RefreshCw
                  className={`w-3.5 h-3.5 ${recheckingId === selectedCandidate.id ? 'animate-spin' : ''}`}
                />
                <span>Tekrar Araştır</span>
              </button>

              <div className="flex flex-wrap items-center gap-2">
                {selectedCandidate.status !== 'published' && (
                  <>
                    <button
                      type="button"
                      disabled={savingCandidate}
                      onClick={() => setRejectTarget(selectedCandidate)}
                      className="px-3.5 py-2 rounded-lg bg-rose-500/15 border border-rose-500/30 text-xs text-rose-300 cursor-pointer"
                    >
                      Reddet
                    </button>
                    <button
                      type="button"
                      disabled={savingCandidate}
                      onClick={() => handleSaveCandidateDraft(false)}
                      className="px-3.5 py-2 rounded-lg bg-[#161A24] border border-white/[0.1] text-xs text-[#E8E6E1] cursor-pointer"
                    >
                      Değişiklikleri Kaydet
                    </button>
                    <button
                      type="button"
                      disabled={savingCandidate}
                      onClick={() => handleSaveCandidateDraft(true)}
                      className="px-3.5 py-2 rounded-lg bg-sky-500/15 border border-sky-500/30 text-xs text-sky-300 cursor-pointer"
                    >
                      Sonradan İncele (Beklemeye Al)
                    </button>
                    <button
                      type="button"
                      disabled={savingCandidate}
                      onClick={() => handleApproveAndPublish(selectedCandidate, true)}
                      className="px-4 py-2 rounded-lg bg-[#D4AF37] text-[#08090D] text-xs font-semibold cursor-pointer"
                    >
                      Onayla ve Yayına Al
                    </button>
                  </>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* BULK CONFIRMATION MODAL */}
      {bulkConfirmState && (
        <div className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-2xl bg-[#101218] border border-white/[0.12] p-6 space-y-4">
            <h3 className="font-display text-lg font-bold text-[#F5F2EB]">
              {bulkConfirmState.action === 'publish'
                ? 'Toplu Yayınlama Onayı'
                : 'Toplu Reddetme Onayı'}
            </h3>
            <p className="text-xs text-[#C8C3BA] leading-relaxed">
              {bulkConfirmState.action === 'publish'
                ? `Seçili ${bulkConfirmState.ids.length} aday Server Bul vitrininde yayına alınacak. Gerçek sunucu olarak doğrulanmamış veya web sitesi eksik kayıtlar güvenlik amacıyla otomatik olarak atlanır.`
                : `Seçili ${bulkConfirmState.ids.length} aday reddedilecek ve sonraki taramalarda tekrar aktif aday listesine eklenmemesi için işaretlenecek.`}
            </p>
            {bulkConfirmState.action === 'reject' && (
              <div>
                <label className="block text-[11px] text-[#9A958C] mb-1">Toplu Red Nedeni</label>
                <textarea
                  rows={2}
                  value={bulkRejectReason}
                  onChange={(e) => setBulkRejectReason(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg bg-[#08090D] border border-white/[0.1] text-xs text-[#F5F2EB]"
                />
              </div>
            )}
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setBulkConfirmState(null)}
                className="px-3.5 py-2 rounded-lg bg-[#161A24] text-xs text-[#C8C3BA] cursor-pointer"
              >
                Vazgeç
              </button>
              <button
                type="button"
                disabled={bulkBusy}
                onClick={() =>
                  handleExecuteBulkAction(
                    bulkConfirmState.action,
                    bulkConfirmState.ids,
                    true,
                    bulkRejectReason
                  )
                }
                className={`px-4 py-2 rounded-lg text-xs font-semibold cursor-pointer ${
                  bulkConfirmState.action === 'publish'
                    ? 'bg-[#D4AF37] text-[#08090D]'
                    : 'bg-rose-500 text-white'
                }`}
              >
                {bulkBusy
                  ? 'İşleniyor...'
                  : bulkConfirmState.action === 'publish'
                    ? 'Evet, Toplu Yayınla'
                    : 'Evet, Toplu Reddet'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* INLINE REJECT REASON MODAL */}
      {rejectTarget && (
        <div className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4">
          <form
            onSubmit={handleConfirmReject}
            className="w-full max-w-md rounded-2xl bg-[#101218] border border-white/[0.12] p-6 space-y-4"
          >
            <h3 className="font-display text-lg font-bold text-[#F5F2EB]">
              Adayı Reddet: {rejectTarget.server_name}
            </h3>
            <p className="text-xs text-[#9A958C]">
              Reddedilen sunucu adayları ilerideki taramalarda otomatik olarak bastırılır ve tekrar
              aktif aday kuyruğuna eklenmez.
            </p>
            <textarea
              rows={3}
              required
              value={rejectReason}
              onChange={(e) => setRejectReason(e.target.value)}
              className="w-full px-3 py-2 rounded-lg bg-[#08090D] border border-white/[0.1] text-xs text-[#F5F2EB]"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setRejectTarget(null)}
                className="px-3.5 py-2 rounded-lg bg-[#161A24] text-xs text-[#C8C3BA] cursor-pointer"
              >
                Vazgeç
              </button>
              <button
                type="submit"
                disabled={savingCandidate}
                className="px-4 py-2 rounded-lg bg-rose-500 text-white text-xs font-semibold cursor-pointer"
              >
                Reddetmeyi Onayla
              </button>
            </div>
          </form>
        </div>
      )}

      {/* EDIT SOURCE MODAL */}
      {editingSource && (
        <div className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4">
          <form
            onSubmit={handleSaveEditedSource}
            className="w-full max-w-lg rounded-2xl bg-[#101218] border border-white/[0.12] p-6 space-y-4 text-xs"
          >
            <h3 className="font-display text-lg font-bold text-[#F5F2EB]">
              Kaynağı Düzenle: {editingSource.name}
            </h3>
            <div>
              <label className="block text-[11px] text-[#9A958C] mb-1">Kaynak Adı</label>
              <input
                type="text"
                required
                value={editingSource.name}
                onChange={(e) => setEditingSource((p) => (p ? { ...p, name: e.target.value } : null))}
                className="w-full px-3 py-2 rounded-lg bg-[#08090D] border border-white/[0.1] text-[#F5F2EB]"
              />
            </div>
            <div>
              <label className="block text-[11px] text-[#9A958C] mb-1">URL</label>
              <input
                type="url"
                required
                value={editingSource.base_url}
                onChange={(e) =>
                  setEditingSource((p) => (p ? { ...p, base_url: e.target.value } : null))
                }
                className="w-full px-3 py-2 rounded-lg bg-[#08090D] border border-white/[0.1] text-[#F5F2EB]"
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] text-[#9A958C] mb-1">Güvenilirlik (10-100)</label>
                <input
                  type="number"
                  min={10}
                  max={100}
                  value={editingSource.reliability_score}
                  onChange={(e) =>
                    setEditingSource((p) =>
                      p ? { ...p, reliability_score: Number(e.target.value) } : null
                    )
                  }
                  className="w-full px-3 py-2 rounded-lg bg-[#08090D] border border-white/[0.1] text-[#F5F2EB]"
                />
              </div>
              <div>
                <label className="block text-[11px] text-[#9A958C] mb-1">Tarama Aralığı (saat)</label>
                <input
                  type="number"
                  min={1}
                  max={168}
                  value={editingSource.crawl_interval_hours}
                  onChange={(e) =>
                    setEditingSource((p) =>
                      p ? { ...p, crawl_interval_hours: Number(e.target.value) } : null
                    )
                  }
                  className="w-full px-3 py-2 rounded-lg bg-[#08090D] border border-white/[0.1] text-[#F5F2EB]"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setEditingSource(null)}
                className="px-3.5 py-2 rounded-lg bg-[#161A24] text-[#C8C3BA] cursor-pointer"
              >
                İptal
              </button>
              <button
                type="submit"
                className="px-4 py-2 rounded-lg bg-[#D4AF37] text-[#08090D] font-semibold cursor-pointer"
              >
                Kaydet
              </button>
            </div>
          </form>
        </div>
      )}

      {/* SCAN LOGS MODAL */}
      {selectedScanForLogs && (
        <div className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4">
          <div className="w-full max-w-2xl rounded-2xl bg-[#101218] border border-white/[0.12] p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="font-display text-lg font-bold text-[#F5F2EB]">
                Tarama #{selectedScanForLogs.id} Log Kayıtları
              </h3>
              <button
                type="button"
                onClick={() => setSelectedScanForLogs(null)}
                className="p-1.5 rounded-lg bg-white/[0.06] text-[#9A958C] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            {logsLoading ? (
              <div className="text-xs text-[#9A958C] py-6 text-center">Loglar yükleniyor...</div>
            ) : scanLogs.length === 0 ? (
              <div className="text-xs text-[#9A958C] py-6 text-center">Kayıtlı log bulunamadı.</div>
            ) : (
              <div className="max-h-96 overflow-y-auto divide-y divide-white/[0.06] text-xs">
                {scanLogs.map((log) => (
                  <div key={log.id} className="py-2.5 space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <span
                        className={`px-1.5 py-0.5 rounded text-[10px] uppercase ${
                          log.level === 'error'
                            ? 'bg-rose-500/15 text-rose-300'
                            : log.level === 'warn'
                              ? 'bg-amber-500/15 text-amber-300'
                              : 'bg-white/[0.06] text-[#9A958C]'
                        }`}
                      >
                        {log.level}
                      </span>
                      <span className="text-[10px] text-[#6E6A63] font-mono-tabular">
                        {formatDateTimeTr(log.created_at)}
                      </span>
                    </div>
                    <div className="text-[#E8E6E1]">{log.message}</div>
                    {log.url && <div className="text-[11px] text-[#9A958C] break-all">{log.url}</div>}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
