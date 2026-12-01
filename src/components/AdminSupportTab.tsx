import {
  AlertTriangle,
  ArrowLeft,
  Bot,
  CheckCircle2,
  Clock,
  Headset,
  Loader2,
  Mail,
  MessageSquare,
  RefreshCw,
  Search,
  Send,
  ShieldCheck,
  User,
  XCircle,
} from 'lucide-react';
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
} from 'react';
import { apiRequest, formatDateTimeTr } from '../lib/api.ts';
import type {
  SupportAdminConversationView,
  SupportConversationMode,
  SupportMessageView,
  SupportOverviewStats,
} from '../types/index.ts';

type SupportFilterKey = 'open' | 'waiting_admin' | 'human' | 'ai' | 'closed' | 'all';

interface AdminSupportTabProps {
  onOverviewChange?: (stats: SupportOverviewStats) => void;
  notify?: (type: 'ok' | 'err', text: string) => void;
}

const POLL_INTERVAL_MS = 5000;
const MAX_ADMIN_MESSAGE_LENGTH = 1500;

const FILTER_OPTIONS: Array<{
  id: SupportFilterKey;
  label: string;
  statusQuery: 'open' | 'closed' | 'all';
  modeQuery: 'all' | SupportConversationMode;
}> = [
  { id: 'open', label: 'Açık Konuşmalar', statusQuery: 'open', modeQuery: 'all' },
  { id: 'waiting_admin', label: 'Bekleyenler', statusQuery: 'open', modeQuery: 'waiting_admin' },
  { id: 'human', label: 'Yönetici Bağlı', statusQuery: 'open', modeQuery: 'human' },
  { id: 'ai', label: 'AI Asistanı', statusQuery: 'open', modeQuery: 'ai' },
  { id: 'closed', label: 'Kapatılanlar', statusQuery: 'closed', modeQuery: 'closed' },
  { id: 'all', label: 'Tümü', statusQuery: 'all', modeQuery: 'all' },
];

function getModeDisplay(mode: SupportConversationMode) {
  switch (mode) {
    case 'waiting_admin':
      return {
        label: 'Yönetici Bekleniyor',
        shortLabel: 'Bekliyor',
        textClass: 'text-amber-300',
        surfaceClass: 'bg-amber-950/30 border-amber-500/35',
        rowHighlightClass: 'bg-amber-950/20 border-amber-500/35 hover:bg-amber-950/30',
        Icon: Clock,
      };
    case 'human':
      return {
        label: 'Yönetici Görüşmede',
        shortLabel: 'Yönetici',
        textClass: 'text-emerald-300',
        surfaceClass: 'bg-emerald-950/25 border-emerald-500/30',
        rowHighlightClass: 'bg-[#101218] border-white/[0.08] hover:bg-[#141824]',
        Icon: Headset,
      };
    case 'ai':
      return {
        label: 'AI Asistanı Aktif',
        shortLabel: 'Yapay Zekâ',
        textClass: 'text-sky-300',
        surfaceClass: 'bg-sky-950/25 border-sky-500/30',
        rowHighlightClass: 'bg-[#101218] border-white/[0.08] hover:bg-[#141824]',
        Icon: Bot,
      };
    case 'closed':
    default:
      return {
        label: 'Görüşme Kapatıldı',
        shortLabel: 'Kapatıldı',
        textClass: 'text-[#9A958C]',
        surfaceClass: 'bg-white/[0.03] border-white/[0.1]',
        rowHighlightClass: 'bg-[#0D1017] border-white/[0.06] hover:bg-[#121620]',
        Icon: XCircle,
      };
  }
}

function getSenderPreviewPrefix(sender?: string | null): string {
  if (sender === 'admin') return 'Yönetici: ';
  if (sender === 'ai') return 'AI: ';
  if (sender === 'system') return 'Sistem: ';
  return '';
}

function mergeMessagesUnique(
  existing: SupportMessageView[],
  incoming: SupportMessageView[]
): SupportMessageView[] {
  if (incoming.length === 0) return existing;
  const map = new Map<number, SupportMessageView>();
  for (const m of existing) map.set(m.id, m);
  for (const m of incoming) map.set(m.id, m);
  return Array.from(map.values()).sort((a, b) => a.id - b.id);
}

export function AdminSupportTab({ onOverviewChange, notify }: AdminSupportTabProps) {
  const [filter, setFilter] = useState<SupportFilterKey>('open');
  const [searchQuery, setSearchQuery] = useState('');

  const [overview, setOverview] = useState<SupportOverviewStats>({
    waitingCount: 0,
    humanCount: 0,
    aiCount: 0,
    closedCount: 0,
    unreadTotal: 0,
  });
  const [conversations, setConversations] = useState<SupportAdminConversationView[]>([]);
  const [selectedConvId, setSelectedConvId] = useState<number | null>(null);
  const [selectedConvDetail, setSelectedConvDetail] =
    useState<SupportAdminConversationView | null>(null);
  const [messages, setMessages] = useState<SupportMessageView[]>([]);

  const [listLoading, setListLoading] = useState(true);
  const [threadLoading, setThreadLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [joining, setJoining] = useState(false);
  const [sending, setSending] = useState(false);
  const [closing, setClosing] = useState(false);
  const [confirmCloseId, setConfirmCloseId] = useState<number | null>(null);
  const [draft, setDraft] = useState('');
  const [errorBanner, setErrorBanner] = useState<string | null>(null);

  const selectedConvIdRef = useRef<number | null>(null);
  const lastMessageIdRef = useRef<number>(0);
  const filterRef = useRef<SupportFilterKey>(filter);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const composerRef = useRef<HTMLTextAreaElement | null>(null);
  const shouldScrollToBottomRef = useRef(false);

  selectedConvIdRef.current = selectedConvId;
  filterRef.current = filter;

  useEffect(() => {
    lastMessageIdRef.current =
      messages.length > 0 ? messages[messages.length - 1].id : 0;
  }, [messages]);

  useEffect(() => {
    if (shouldScrollToBottomRef.current) {
      shouldScrollToBottomRef.current = false;
      messagesEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
    }
  }, [messages]);

  const updateOverview = useCallback(
    (stats: SupportOverviewStats) => {
      setOverview(stats);
      onOverviewChange?.(stats);
    },
    [onOverviewChange]
  );

  const fetchOverviewAndList = useCallback(
    async (opts?: { silent?: boolean; filterOverride?: SupportFilterKey }) => {
      const activeFilterKey = opts?.filterOverride ?? filterRef.current;
      const filterConfig =
        FILTER_OPTIONS.find((item) => item.id === activeFilterKey) ?? FILTER_OPTIONS[0];

      if (!opts?.silent) {
        setRefreshing(true);
      }

      try {
        const [overviewRes, listRes] = await Promise.all([
          apiRequest<{ overview: SupportOverviewStats }>('/api/admin/support/overview'),
          apiRequest<{ conversations: SupportAdminConversationView[] }>(
            `/api/admin/support/conversations?status=${filterConfig.statusQuery}&mode=${filterConfig.modeQuery}&limit=100`
          ),
        ]);

        if (overviewRes.overview) {
          updateOverview(overviewRes.overview);
        }
        setConversations(listRes.conversations ?? []);
        setErrorBanner(null);

        if (selectedConvIdRef.current !== null) {
          const updatedInList = (listRes.conversations ?? []).find(
            (c) => c.id === selectedConvIdRef.current
          );
          if (updatedInList) {
            setSelectedConvDetail(updatedInList);
          }
        }
      } catch (err) {
        if (!opts?.silent) {
          setErrorBanner(
            err instanceof Error ? err.message : 'Canlı destek verileri alınamadı.'
          );
        }
      } finally {
        setListLoading(false);
        setRefreshing(false);
      }
    },
    [updateOverview]
  );

  const fetchThreadFull = useCallback(
    async (convId: number) => {
      setThreadLoading(true);
      setConfirmCloseId(null);
      setErrorBanner(null);

      try {
        const res = await apiRequest<{
          conversation: SupportAdminConversationView;
          messages: SupportMessageView[];
        }>(`/api/admin/support/conversations/${convId}/messages`);

        if (selectedConvIdRef.current !== convId) return;

        shouldScrollToBottomRef.current = true;
        setSelectedConvDetail(res.conversation);
        setMessages(res.messages ?? []);
        setConversations((prev) =>
          prev.map((c) => (c.id === convId ? { ...res.conversation, unread_for_admin: 0 } : c))
        );

        apiRequest<{ overview: SupportOverviewStats }>('/api/admin/support/overview')
          .then((o) => {
            if (o.overview) updateOverview(o.overview);
          })
          .catch(() => {
            // ignore secondary overview refresh errors
          });
      } catch (err) {
        if (selectedConvIdRef.current === convId) {
          setErrorBanner(
            err instanceof Error ? err.message : 'Konuşma geçmişi yüklenemedi.'
          );
        }
      } finally {
        if (selectedConvIdRef.current === convId) {
          setThreadLoading(false);
        }
      }
    },
    [updateOverview]
  );

  const pollActiveConversationMessages = useCallback(async () => {
    const convId = selectedConvIdRef.current;
    if (!convId) return;

    const afterId = lastMessageIdRef.current;
    try {
      const res = await apiRequest<{
        conversation: SupportAdminConversationView;
        messages: SupportMessageView[];
      }>(`/api/admin/support/conversations/${convId}/messages?afterId=${afterId}`);

      if (selectedConvIdRef.current !== convId) return;

      setSelectedConvDetail(res.conversation);
      if (res.messages && res.messages.length > 0) {
        shouldScrollToBottomRef.current = true;
        setMessages((prev) => mergeMessagesUnique(prev, res.messages));
      }
    } catch {
      // keep polling resilient on transient network errors
    }
  }, []);

  // Initial load & filter changes
  useEffect(() => {
    setListLoading(true);
    void fetchOverviewAndList({ filterOverride: filter });
  }, [filter, fetchOverviewAndList]);

  // 5-second polling paused when tab is hidden
  useEffect(() => {
    let intervalId: number | null = null;

    const runPollCycle = () => {
      if (typeof document !== 'undefined' && document.hidden) return;
      void fetchOverviewAndList({ silent: true });
      if (selectedConvIdRef.current !== null) {
        void pollActiveConversationMessages();
      }
    };

    const startPolling = () => {
      if (intervalId !== null) return;
      intervalId = window.setInterval(runPollCycle, POLL_INTERVAL_MS);
    };

    const stopPolling = () => {
      if (intervalId !== null) {
        window.clearInterval(intervalId);
        intervalId = null;
      }
    };

    const handleVisibilityChange = () => {
      if (typeof document !== 'undefined' && document.hidden) {
        stopPolling();
      } else {
        runPollCycle();
        startPolling();
      }
    };

    if (typeof document === 'undefined' || !document.hidden) {
      startPolling();
    }
    document.addEventListener('visibilitychange', handleVisibilityChange);

    return () => {
      stopPolling();
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [fetchOverviewAndList, pollActiveConversationMessages]);

  const handleSelectConversation = (conv: SupportAdminConversationView) => {
    if (selectedConvId === conv.id) return;
    setSelectedConvId(conv.id);
    setSelectedConvDetail(conv);
    setMessages([]);
    setDraft('');
    void fetchThreadFull(conv.id);
  };

  const handleJoinConversation = async () => {
    if (!selectedConvDetail || joining || selectedConvDetail.status === 'closed') return;
    setJoining(true);
    setErrorBanner(null);
    try {
      const res = await apiRequest<{
        conversation: SupportAdminConversationView;
        messages: SupportMessageView[];
        systemMessage?: SupportMessageView;
      }>(`/api/admin/support/conversations/${selectedConvDetail.id}/join`, {
        method: 'POST',
      });

      shouldScrollToBottomRef.current = true;
      setSelectedConvDetail(res.conversation);
      if (res.messages && res.messages.length > 0) {
        setMessages(res.messages);
      } else if (res.systemMessage) {
        setMessages((prev) => mergeMessagesUnique(prev, [res.systemMessage!]));
      }
      setConversations((prev) =>
        prev.map((c) => (c.id === res.conversation.id ? res.conversation : c))
      );
      notify?.('ok', 'Görüşmeye katıldınız. Yapay zekâ bu konuşmada devre dışı bırakıldı.');
      void fetchOverviewAndList({ silent: true });
      composerRef.current?.focus();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Görüşmeye katılınamadı.';
      setErrorBanner(msg);
      notify?.('err', msg);
    } finally {
      setJoining(false);
    }
  };

  const sendAdminMessage = async () => {
    if (!selectedConvDetail || sending || selectedConvDetail.status === 'closed') return;
    const trimmed = draft.trim();
    if (!trimmed) return;
    if (trimmed.length > MAX_ADMIN_MESSAGE_LENGTH) {
      setErrorBanner(`Mesaj en fazla ${MAX_ADMIN_MESSAGE_LENGTH} karakter olabilir.`);
      return;
    }

    setSending(true);
    setErrorBanner(null);
    try {
      const res = await apiRequest<{
        conversation: SupportAdminConversationView;
        message: SupportMessageView;
      }>(`/api/admin/support/conversations/${selectedConvDetail.id}/messages`, {
        method: 'POST',
        body: JSON.stringify({ content: trimmed }),
      });

      setDraft('');
      shouldScrollToBottomRef.current = true;
      setSelectedConvDetail(res.conversation);
      setMessages((prev) => mergeMessagesUnique(prev, [res.message]));
      setConversations((prev) =>
        prev.map((c) => (c.id === res.conversation.id ? res.conversation : c))
      );
      void fetchOverviewAndList({ silent: true });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Mesaj gönderilemedi.';
      setErrorBanner(msg);
      notify?.('err', msg);
    } finally {
      setSending(false);
    }
  };

  const handleComposerSubmit = (e: FormEvent) => {
    e.preventDefault();
    void sendAdminMessage();
  };

  const handleComposerKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      void sendAdminMessage();
    }
  };

  const handleCloseConversation = async () => {
    if (!selectedConvDetail || closing || selectedConvDetail.status === 'closed') return;
    setClosing(true);
    setErrorBanner(null);
    try {
      const res = await apiRequest<{
        conversation: SupportAdminConversationView;
        systemMessage?: SupportMessageView;
        message: string;
      }>(`/api/admin/support/conversations/${selectedConvDetail.id}/close`, {
        method: 'POST',
      });

      setConfirmCloseId(null);
      shouldScrollToBottomRef.current = true;
      setSelectedConvDetail(res.conversation);
      if (res.systemMessage) {
        setMessages((prev) => mergeMessagesUnique(prev, [res.systemMessage!]));
      }
      setConversations((prev) =>
        prev.map((c) => (c.id === res.conversation.id ? res.conversation : c))
      );
      notify?.('ok', res.message || 'Görüşme kapatıldı.');
      void fetchOverviewAndList({ silent: true });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Görüşme kapatılamadı.';
      setErrorBanner(msg);
      notify?.('err', msg);
    } finally {
      setClosing(false);
    }
  };

  const filteredConversations = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return conversations;
    return conversations.filter((conv) => {
      const haystacks = [
        conv.visitor_name,
        conv.user_username ?? '',
        conv.visitor_email ?? '',
        conv.user_email ?? '',
        conv.last_message_preview ?? '',
        conv.handoff_reason ?? '',
      ];
      return haystacks.some((val) => val.toLowerCase().includes(q));
    });
  }, [conversations, searchQuery]);

  const activeConversation = useMemo(() => {
    if (selectedConvDetail && selectedConvDetail.id === selectedConvId) {
      return selectedConvDetail;
    }
    return conversations.find((c) => c.id === selectedConvId) ?? null;
  }, [conversations, selectedConvDetail, selectedConvId]);

  return (
    <div className="space-y-5">
      {/* KPI Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
        <div
          className={`rounded-xl border p-4 ${
            overview.waitingCount > 0
              ? 'bg-amber-950/20 border-amber-500/35'
              : 'bg-[#101218] border-white/[0.08]'
          }`}
        >
          <div className="text-xs text-[#9A958C]">Yönetici Bekleyen</div>
          <div
            className={`font-mono-tabular text-2xl font-bold mt-1 ${
              overview.waitingCount > 0 ? 'text-amber-300' : 'text-[#F5F2EB]'
            }`}
          >
            {overview.waitingCount}
          </div>
        </div>

        <div className="rounded-xl bg-[#101218] border border-white/[0.08] p-4">
          <div className="text-xs text-[#9A958C]">Yönetici Görüşmeleri</div>
          <div
            className={`font-mono-tabular text-2xl font-bold mt-1 ${
              overview.humanCount > 0 ? 'text-emerald-300' : 'text-[#F5F2EB]'
            }`}
          >
            {overview.humanCount}
          </div>
        </div>

        <div className="rounded-xl bg-[#101218] border border-white/[0.08] p-4">
          <div className="text-xs text-[#9A958C]">AI İle Devam Eden</div>
          <div className="font-mono-tabular text-2xl font-bold text-sky-300 mt-1">
            {overview.aiCount}
          </div>
        </div>

        <div className="rounded-xl bg-[#101218] border border-white/[0.08] p-4">
          <div className="text-xs text-[#9A958C]">Okunmamış Mesaj</div>
          <div
            className={`font-mono-tabular text-2xl font-bold mt-1 ${
              overview.unreadTotal > 0 ? 'text-[#E8C966]' : 'text-[#F5F2EB]'
            }`}
          >
            {overview.unreadTotal}
          </div>
        </div>

        <div className="rounded-xl bg-[#101218] border border-white/[0.08] p-4 col-span-2 sm:col-span-1">
          <div className="text-xs text-[#9A958C]">Kapatılan Geçmiş</div>
          <div className="font-mono-tabular text-2xl font-bold text-[#D1CCC2] mt-1">
            {overview.closedCount}
          </div>
        </div>
      </div>

      {/* Filter Toolbar */}
      <div className="rounded-xl bg-[#101218] border border-white/[0.08] p-3.5 flex flex-col xl:flex-row xl:items-center justify-between gap-3">
        <div className="flex flex-wrap gap-1.5">
          {FILTER_OPTIONS.map((opt) => {
            const active = filter === opt.id;
            const waitingHighlight = opt.id === 'waiting_admin' && overview.waitingCount > 0;
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => setFilter(opt.id)}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                  active
                    ? 'bg-[#D4AF37] text-[#08090D] font-semibold'
                    : waitingHighlight
                      ? 'bg-amber-950/35 border border-amber-500/35 text-amber-200 hover:bg-amber-950/50'
                      : 'bg-[#08090D] border border-white/[0.08] text-[#B8B2A6] hover:text-white hover:border-white/[0.18]'
                }`}
              >
                <span>{opt.label}</span>
                {opt.id === 'waiting_admin' && overview.waitingCount > 0 && (
                  <span
                    className={`font-mono-tabular text-[11px] px-1.5 py-0.2 rounded ${
                      active ? 'bg-[#08090D]/20 text-[#08090D]' : 'bg-amber-500/20 text-amber-300'
                    }`}
                  >
                    {overview.waitingCount}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-2">
          <div className="relative flex-1 sm:w-64">
            <Search className="w-3.5 h-3.5 text-[#7D786F] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Ziyaretçi, kullanıcı, e-posta ara..."
              className="w-full rounded-lg bg-[#08090D] border border-white/[0.1] pl-8 pr-3 py-1.5 text-xs text-[#F5F2EB] placeholder:text-[#7D786F] focus:outline-none focus:border-[#D4AF37]"
            />
          </div>
          <button
            type="button"
            onClick={() => {
              void fetchOverviewAndList();
              if (selectedConvId !== null) {
                void pollActiveConversationMessages();
              }
            }}
            disabled={refreshing}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#141824] border border-white/[0.1] text-xs text-[#E8E6E1] hover:border-[#D4AF37] disabled:opacity-50 cursor-pointer shrink-0"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
            <span>Yenile</span>
          </button>
        </div>
      </div>

      {errorBanner && (
        <div className="rounded-lg bg-rose-950/30 border border-rose-500/30 px-4 py-2.5 text-xs text-rose-300 flex items-center justify-between gap-3">
          <span className="inline-flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>{errorBanner}</span>
          </span>
          <button
            type="button"
            onClick={() => setErrorBanner(null)}
            className="text-rose-200 underline cursor-pointer shrink-0"
          >
            Kapat
          </button>
        </div>
      )}

      {/* Split Inbox Layout */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        {/* Conversation List Pane */}
        <div
          className={`lg:col-span-5 xl:col-span-4 rounded-xl bg-[#101218] border border-white/[0.08] overflow-hidden ${
            activeConversation ? 'hidden lg:block' : 'block'
          }`}
        >
          <div className="px-4 py-3 border-b border-white/[0.07] bg-[#0B0D13] flex items-center justify-between">
            <span className="text-xs font-semibold text-[#F5F2EB]">
              Destek Konuşmaları
            </span>
            <span className="font-mono-tabular text-[11px] text-[#9A958C]">
              {filteredConversations.length} kayıt
            </span>
          </div>

          <div className="max-h-[640px] overflow-y-auto divide-y divide-white/[0.06]">
            {listLoading && conversations.length === 0 ? (
              <div className="p-8 text-center text-xs text-[#9A958C] flex flex-col items-center gap-2">
                <Loader2 className="w-5 h-5 animate-spin text-[#D4AF37]" />
                <span>Görüşmeler yükleniyor...</span>
              </div>
            ) : filteredConversations.length === 0 ? (
              <div className="p-8 text-center text-xs text-[#9A958C] space-y-1.5">
                <MessageSquare className="w-6 h-6 mx-auto text-[#7D786F]" />
                <div className="text-[#D1CCC2] font-medium">Konuşma bulunamadı</div>
                <p className="text-[#7D786F]">
                  Seçili filtre veya arama kriterine uygun destek kaydı yok.
                </p>
              </div>
            ) : (
              filteredConversations.map((conv) => {
                const modeMeta = getModeDisplay(conv.mode);
                const ModeIcon = modeMeta.Icon;
                const isSelected = conv.id === selectedConvId;
                const displayEmail = conv.visitor_email || conv.user_email;
                const isWaiting = conv.mode === 'waiting_admin';

                return (
                  <button
                    key={conv.id}
                    type="button"
                    onClick={() => handleSelectConversation(conv)}
                    className={`w-full text-left p-3.5 transition-colors cursor-pointer border-l-2 ${
                      isSelected
                        ? 'bg-[#161B28] border-l-[#D4AF37]'
                        : isWaiting
                          ? 'bg-amber-950/20 border-l-amber-400 hover:bg-amber-950/30'
                          : 'bg-transparent border-l-transparent hover:bg-white/[0.03]'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span className="text-xs font-semibold text-[#F5F2EB] truncate">
                            {conv.visitor_name}
                          </span>
                          {conv.user_username ? (
                            <span className="text-[11px] text-[#E8C966] truncate">
                              @{conv.user_username}
                            </span>
                          ) : (
                            <span className="text-[10px] text-[#7D786F] shrink-0">
                              (Misafir)
                            </span>
                          )}
                        </div>
                        {displayEmail && (
                          <div className="text-[11px] text-[#9A958C] truncate mt-0.5">
                            {displayEmail}
                          </div>
                        )}
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        {conv.unread_for_admin > 0 && (
                          <span className="font-mono-tabular text-[11px] font-bold px-1.5 py-0.5 rounded bg-[#D4AF37] text-[#08090D]">
                            {conv.unread_for_admin}
                          </span>
                        )}
                        <span className="font-mono-tabular text-[10px] text-[#7D786F]">
                          {formatDateTimeTr(conv.last_message_at)}
                        </span>
                      </div>
                    </div>

                    <p className="text-xs text-[#B8B2A6] line-clamp-2 mt-1.5 leading-relaxed">
                      {conv.last_message_preview
                        ? `${getSenderPreviewPrefix(conv.last_message_sender)}${conv.last_message_preview}`
                        : 'Henüz mesaj yok.'}
                    </p>

                    <div className="mt-2 flex items-center justify-between gap-2">
                      <span
                        className={`inline-flex items-center gap-1 text-[11px] font-medium ${modeMeta.textClass}`}
                      >
                        <ModeIcon className="w-3 h-3 shrink-0" />
                        <span>{modeMeta.label}</span>
                      </span>

                      {typeof conv.message_count === 'number' && (
                        <span className="font-mono-tabular text-[10px] text-[#7D786F]">
                          {conv.message_count} mesaj
                        </span>
                      )}
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </div>

        {/* Conversation Thread & Action Pane */}
        <div
          className={`lg:col-span-7 xl:col-span-8 rounded-xl bg-[#101218] border border-white/[0.08] overflow-hidden flex flex-col min-h-[540px] max-h-[700px] ${
            activeConversation ? 'block' : 'hidden lg:flex'
          }`}
        >
          {!activeConversation ? (
            <div className="flex-1 flex flex-col items-center justify-center p-10 text-center space-y-2">
              <Headset className="w-9 h-9 text-[#D4AF37]/70" />
              <h3 className="font-display text-base font-semibold text-[#F5F2EB]">
                Bir destek konuşması seçin
              </h3>
              <p className="text-xs text-[#9A958C] max-w-sm leading-relaxed">
                Soldaki listeden ziyaretçi konuşmasını açarak mesaj geçmişini inceleyebilir,
                &ldquo;Görüşmeye Katıl&rdquo; ile görüşmeyi devralabilir veya kapatılan
                taleplerin geçmişini görüntüleyebilirsiniz.
              </p>
            </div>
          ) : (
            <>
              {/* Thread Header */}
              <div className="px-4 py-3.5 border-b border-white/[0.08] bg-[#0B0D13] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex items-start gap-2.5 min-w-0">
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedConvId(null);
                      setSelectedConvDetail(null);
                      setMessages([]);
                      setConfirmCloseId(null);
                    }}
                    className="lg:hidden mt-0.5 p-1.5 rounded-lg bg-[#141824] border border-white/[0.1] text-[#E8E6E1] hover:border-[#D4AF37] cursor-pointer shrink-0"
                    aria-label="Listeye dön"
                  >
                    <ArrowLeft className="w-4 h-4" />
                  </button>

                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="font-display text-sm font-bold text-[#F5F2EB] truncate">
                        {activeConversation.visitor_name}
                      </h3>
                      {activeConversation.user_username ? (
                        <span className="text-xs text-[#E8C966]">
                          @{activeConversation.user_username}
                        </span>
                      ) : (
                        <span className="text-[11px] text-[#7D786F]">Misafir Ziyaretçi</span>
                      )}
                      {(() => {
                        const modeMeta = getModeDisplay(activeConversation.mode);
                        const ModeIcon = modeMeta.Icon;
                        return (
                          <span
                            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded border text-[11px] font-medium ${modeMeta.surfaceClass} ${modeMeta.textClass}`}
                          >
                            <ModeIcon className="w-3 h-3" />
                            <span>{modeMeta.label}</span>
                          </span>
                        );
                      })()}
                    </div>

                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-[#9A958C] mt-1">
                      {(activeConversation.visitor_email || activeConversation.user_email) && (
                        <span className="inline-flex items-center gap-1">
                          <Mail className="w-3 h-3 text-[#7D786F]" />
                          <span>
                            {activeConversation.visitor_email || activeConversation.user_email}
                          </span>
                        </span>
                      )}
                      <span className="font-mono-tabular">
                        Başlangıç: {formatDateTimeTr(activeConversation.created_at)}
                      </span>
                    </div>
                  </div>
                </div>

                {/* Admin Actions */}
                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  {activeConversation.status === 'open' &&
                    activeConversation.mode !== 'human' && (
                      <button
                        type="button"
                        onClick={handleJoinConversation}
                        disabled={joining}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#D4AF37] hover:bg-[#E8C966] text-[#08090D] text-xs font-semibold disabled:opacity-50 cursor-pointer"
                      >
                        {joining ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Headset className="w-3.5 h-3.5" />
                        )}
                        <span>Görüşmeye Katıl</span>
                      </button>
                    )}

                  {activeConversation.status === 'open' && (
                    <>
                      {confirmCloseId === activeConversation.id ? (
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={handleCloseConversation}
                            disabled={closing}
                            className="inline-flex items-center gap-1 px-3 py-2 rounded-lg bg-rose-700 hover:bg-rose-600 text-white text-xs font-semibold disabled:opacity-50 cursor-pointer"
                          >
                            {closing ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            ) : (
                              <CheckCircle2 className="w-3.5 h-3.5" />
                            )}
                            <span>Kapatmayı Onayla</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmCloseId(null)}
                            disabled={closing}
                            className="px-2.5 py-2 rounded-lg bg-[#141824] border border-white/[0.1] text-xs text-[#B8B2A6] hover:text-white cursor-pointer"
                          >
                            Vazgeç
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmCloseId(activeConversation.id)}
                          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#141824] border border-white/[0.1] hover:border-rose-500/40 text-xs text-rose-300 cursor-pointer"
                        >
                          <XCircle className="w-3.5 h-3.5" />
                          <span>Görüşmeyi Kapat</span>
                        </button>
                      )}
                    </>
                  )}
                </div>
              </div>

              {/* Handoff Reason / AI Summary Banner */}
              {(activeConversation.handoff_reason || activeConversation.ai_summary) && (
                <div className="px-4 py-2.5 bg-[#0D1017] border-b border-white/[0.06] text-xs space-y-1">
                  {activeConversation.handoff_reason && (
                    <div className="flex items-start gap-2 text-amber-200/90">
                      <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0 mt-0.5" />
                      <span>
                        <strong className="font-semibold">Aktarım Nedeni:</strong>{' '}
                        {activeConversation.handoff_reason}
                      </span>
                    </div>
                  )}
                  {activeConversation.ai_summary && (
                    <div className="flex items-start gap-2 text-[#B8B2A6]">
                      <Bot className="w-3.5 h-3.5 text-sky-400 shrink-0 mt-0.5" />
                      <span>
                        <strong className="font-semibold text-[#D1CCC2]">AI Özeti:</strong>{' '}
                        {activeConversation.ai_summary}
                      </span>
                    </div>
                  )}
                </div>
              )}

              {/* Message History */}
              <div className="flex-1 overflow-y-auto p-4 space-y-3 bg-[#090B10]">
                {threadLoading && messages.length === 0 ? (
                  <div className="py-12 text-center text-xs text-[#9A958C] flex flex-col items-center gap-2">
                    <Loader2 className="w-5 h-5 animate-spin text-[#D4AF37]" />
                    <span>Mesaj geçmişi yükleniyor...</span>
                  </div>
                ) : messages.length === 0 ? (
                  <div className="py-12 text-center text-xs text-[#7D786F]">
                    Bu görüşmede henüz mesaj kaydı bulunmuyor.
                  </div>
                ) : (
                  messages.map((msg) => {
                    if (msg.sender_type === 'system') {
                      return (
                        <div key={msg.id} className="flex justify-center py-1">
                          <div className="max-w-lg rounded-lg bg-white/[0.03] border border-white/[0.07] px-3 py-1.5 text-[11px] text-[#9A958C] text-center">
                            <span>{msg.content}</span>
                            <span className="ml-2 font-mono-tabular text-[10px] text-[#7D786F]">
                              {formatDateTimeTr(msg.created_at)}
                            </span>
                          </div>
                        </div>
                      );
                    }

                    const isUser = msg.sender_type === 'user';
                    const isAdmin = msg.sender_type === 'admin';

                    return (
                      <div
                        key={msg.id}
                        className={`flex flex-col ${isUser ? 'items-start' : 'items-end'}`}
                      >
                        <div className="flex items-center gap-1.5 mb-1 px-1 text-[11px] text-[#9A958C]">
                          {isUser ? (
                            <User className="w-3 h-3 text-[#B8B2A6]" />
                          ) : isAdmin ? (
                            <ShieldCheck className="w-3 h-3 text-[#E8C966]" />
                          ) : (
                            <Bot className="w-3 h-3 text-sky-400" />
                          )}
                          <span
                            className={`font-medium ${
                              isAdmin
                                ? 'text-[#E8C966]'
                                : isUser
                                  ? 'text-[#D1CCC2]'
                                  : 'text-sky-300'
                            }`}
                          >
                            {msg.sender_label}
                          </span>
                          <span className="font-mono-tabular text-[10px] text-[#7D786F]">
                            {formatDateTimeTr(msg.created_at)}
                          </span>
                        </div>

                        <div
                          className={`max-w-[85%] sm:max-w-[75%] rounded-xl px-3.5 py-2.5 text-xs leading-relaxed whitespace-pre-wrap break-words border ${
                            isUser
                              ? 'bg-[#141824] border-white/[0.08] text-[#F5F2EB]'
                              : isAdmin
                                ? 'bg-[#D4AF37]/12 border-[#D4AF37]/30 text-[#F5F2EB]'
                                : 'bg-[#101624] border-sky-500/25 text-[#E8E6E1]'
                          }`}
                        >
                          {msg.content}
                        </div>
                      </div>
                    );
                  })
                )}
                <div ref={messagesEndRef} />
              </div>

              {/* Composer or Closed Banner */}
              {activeConversation.status === 'closed' ? (
                <div className="px-4 py-3 border-t border-white/[0.08] bg-[#0B0D13] text-xs text-[#9A958C] flex flex-wrap items-center justify-between gap-2">
                  <span>
                    Bu görüşme kapatılmıştır. Mesaj geçmişi arşiv olarak salt okunur
                    görüntülenmektedir.
                  </span>
                  {activeConversation.closed_at && (
                    <span className="font-mono-tabular text-[11px] text-[#7D786F]">
                      Kapanış: {formatDateTimeTr(activeConversation.closed_at)}
                    </span>
                  )}
                </div>
              ) : (
                <form
                  onSubmit={handleComposerSubmit}
                  className="p-3.5 border-t border-white/[0.08] bg-[#0B0D13] space-y-2"
                >
                  {activeConversation.mode !== 'human' && (
                    <div className="text-[11px] text-[#9A958C]">
                      Şu anda yapay zekâ modundasınız. Yanıt gönderdiğinizde veya &ldquo;Görüşmeye
                      Katıl&rdquo; butonuna bastığınızda yapay zekâ devre dışı kalır ve görüşme
                      size bağlanır.
                    </div>
                  )}
                  <div className="flex items-end gap-2">
                    <textarea
                      ref={composerRef}
                      rows={2}
                      maxLength={MAX_ADMIN_MESSAGE_LENGTH}
                      value={draft}
                      onChange={(e) => setDraft(e.target.value)}
                      onKeyDown={handleComposerKeyDown}
                      placeholder="Ziyaretçiye yanıtınızı yazın... (Göndermek için Enter, yeni satır için Shift+Enter)"
                      className="flex-1 rounded-lg bg-[#08090D] border border-white/[0.1] px-3 py-2 text-xs text-[#F5F2EB] placeholder:text-[#7D786F] focus:outline-none focus:border-[#D4AF37] resize-none"
                    />
                    <button
                      type="submit"
                      disabled={sending || !draft.trim()}
                      className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-lg bg-[#D4AF37] hover:bg-[#E8C966] text-[#08090D] text-xs font-semibold disabled:opacity-50 cursor-pointer shrink-0"
                    >
                      {sending ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Send className="w-3.5 h-3.5" />
                      )}
                      <span>Gönder</span>
                    </button>
                  </div>
                  <div className="flex items-center justify-between text-[10px] text-[#7D786F]">
                    <span>Canlı yenileme her 5 saniyede bir güncellenir</span>
                    <span className="font-mono-tabular">
                      {draft.length} / {MAX_ADMIN_MESSAGE_LENGTH}
                    </span>
                  </div>
                </form>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
