import {
  AlertCircle,
  Bot,
  CheckCircle2,
  Clock,
  Headset,
  Loader2,
  MessageSquare,
  Plus,
  RefreshCw,
  Send,
  ShieldCheck,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { useAuth } from '../context/AuthContext.tsx';
import { useRouter } from '../context/RouterContext.tsx';
import { getAuthToken } from '../lib/api.ts';
import type { SupportConversationView, SupportMessageView } from '../types/index.ts';

const GUEST_TOKEN_STORAGE_KEY = 'serverradar_support_guest_token';
const WIDGET_OPEN_STORAGE_KEY = 'serverradar_support_open';
const MAX_MESSAGE_LENGTH = 1500;
const POLL_INTERVAL_MS = 2800;

interface SupportClientErrorPayload {
  error?: string;
  code?: string;
  conversation?: SupportConversationView;
  userMessage?: SupportMessageView;
}

class SupportClientError extends Error {
  status: number;
  code?: string;
  conversation?: SupportConversationView;
  userMessage?: SupportMessageView;

  constructor(message: string, status: number, payload?: SupportClientErrorPayload) {
    super(message);
    this.name = 'SupportClientError';
    this.status = status;
    this.code = payload?.code;
    this.conversation = payload?.conversation;
    this.userMessage = payload?.userMessage;
  }
}

function readStoredGuestToken(): string | null {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      const val = window.localStorage.getItem(GUEST_TOKEN_STORAGE_KEY);
      return val && val.trim() ? val.trim() : null;
    }
  } catch {
    // Ignore storage restriction
  }
  return null;
}

function writeStoredGuestToken(token: string | null): void {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      if (token && token.trim()) {
        window.localStorage.setItem(GUEST_TOKEN_STORAGE_KEY, token.trim());
      } else {
        window.localStorage.removeItem(GUEST_TOKEN_STORAGE_KEY);
      }
    }
  } catch {
    // Ignore storage restriction
  }
}

function readStoredOpenState(): boolean {
  try {
    if (typeof window !== 'undefined' && window.sessionStorage) {
      return window.sessionStorage.getItem(WIDGET_OPEN_STORAGE_KEY) === '1';
    }
  } catch {
    // Ignore storage restriction
  }
  return false;
}

function writeStoredOpenState(open: boolean): void {
  try {
    if (typeof window !== 'undefined' && window.sessionStorage) {
      window.sessionStorage.setItem(WIDGET_OPEN_STORAGE_KEY, open ? '1' : '0');
    }
  } catch {
    // Ignore storage restriction
  }
}

const REQUEST_TIMEOUT_MS = 12000;
const AI_MESSAGE_TIMEOUT_MS = 32000;
const SLOW_RESPONSE_NOTICE_DELAY_MS = 5500;

async function supportFetch<T>(
  url: string,
  options: RequestInit & { timeoutMs?: number } = {}
): Promise<T> {
  const { timeoutMs = REQUEST_TIMEOUT_MS, ...fetchOptions } = options;
  const headers = new Headers(fetchOptions.headers || {});
  if (!headers.has('Content-Type') && fetchOptions.body) {
    headers.set('Content-Type', 'application/json');
  }
  const authToken = getAuthToken();
  if (authToken) {
    headers.set('Authorization', `Bearer ${authToken}`);
  } else {
    const guestToken = readStoredGuestToken();
    if (guestToken) {
      headers.set('X-Support-Guest-Token', guestToken);
    }
  }

  const controller = new AbortController();
  const timerId = window.setTimeout(() => controller.abort(), timeoutMs);

  let res: Response;
  try {
    res = await fetch(url, {
      ...fetchOptions,
      headers,
      cache: 'no-store',
      signal: controller.signal,
    });
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw new SupportClientError(
        'Bağlantı zaman aşımına uğradı. Lütfen tekrar deneyin.',
        504
      );
    }
    throw err;
  } finally {
    window.clearTimeout(timerId);
  }

  const data = (await res.json().catch(() => ({}))) as SupportClientErrorPayload & T;
  if (!res.ok) {
    if ((res.status === 401 || res.status === 403) && !authToken && readStoredGuestToken()) {
      writeStoredGuestToken(null);
    }
    const errMsg =
      typeof data?.error === 'string' && data.error.trim()
        ? data.error
        : `Destek servisi şu anda yanıt veremiyor (${res.status}).`;
    throw new SupportClientError(errMsg, res.status, data);
  }
  return data as T;
}

function mergeMessages(
  prev: SupportMessageView[],
  incoming: Array<SupportMessageView | null | undefined>
): SupportMessageView[] {
  const map = new Map<number, SupportMessageView>();
  for (const m of prev) {
    map.set(m.id, m);
  }
  for (const m of incoming) {
    if (m && typeof m.id === 'number') {
      map.set(m.id, m);
    }
  }
  return Array.from(map.values()).sort((a, b) => a.id - b.id);
}

function formatMessageTime(isoDate: string): string {
  try {
    return new Intl.DateTimeFormat('tr-TR', {
      timeZone: 'Europe/Istanbul',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(isoDate));
  } catch {
    return '';
  }
}

export function LiveSupportWidget() {
  const { pathname } = useRouter();
  const { user, loading: authLoading } = useAuth();
  const isAdminRoute = pathname === '/admin' || pathname.startsWith('/admin/');

  const [isOpen, setIsOpen] = useState<boolean>(() => readStoredOpenState());
  const [conversation, setConversation] = useState<SupportConversationView | null>(null);
  const [messages, setMessages] = useState<SupportMessageView[]>([]);
  const [draft, setDraft] = useState('');
  const [pendingUserText, setPendingUserText] = useState<string | null>(null);
  const [failedDraft, setFailedDraft] = useState<string | null>(null);
  const [isBootstrapping, setIsBootstrapping] = useState(false);
  const [isSending, setIsSending] = useState(false);
  const [isSlowResponse, setIsSlowResponse] = useState(false);
  const [isActionBusy, setIsActionBusy] = useState(false);
  const [dismissedHandoffMsgId, setDismissedHandoffMsgId] = useState<number | null>(null);
  const [errorState, setErrorState] = useState<{
    message: string;
    canRetrySend: boolean;
    suggestHandoff: boolean;
  } | null>(null);

  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const prevUserIdRef = useRef<string | number | null | undefined>(undefined);
  const lastMessageIdRef = useRef<number>(0);
  const inFlightPollRef = useRef<boolean>(false);
  const isSendingRef = useRef<boolean>(false);

  useEffect(() => {
    lastMessageIdRef.current = messages.length > 0 ? messages[messages.length - 1].id : 0;
  }, [messages]);

  useEffect(() => {
    if (!isSending || conversation?.mode !== 'ai') {
      setIsSlowResponse(false);
      return;
    }
    const timer = window.setTimeout(() => {
      setIsSlowResponse(true);
    }, SLOW_RESPONSE_NOTICE_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [isSending, conversation?.mode]);

  useEffect(() => {
    writeStoredOpenState(isOpen);
  }, [isOpen]);

  // Reset in-memory widget session when authenticated account switches
  useEffect(() => {
    if (authLoading) return;
    const currentId = user?.id ?? null;
    if (prevUserIdRef.current !== undefined && prevUserIdRef.current !== currentId) {
      setConversation(null);
      setMessages([]);
      setPendingUserText(null);
      setFailedDraft(null);
      setDismissedHandoffMsgId(null);
      setErrorState(null);
    }
    prevUserIdRef.current = currentId;
  }, [user?.id, authLoading]);

  const scrollToBottom = useCallback(() => {
    if (messagesEndRef.current) {
      messagesEndRef.current.scrollIntoView({ behavior: 'smooth', block: 'end' });
    }
  }, []);

  useEffect(() => {
    if (isOpen) {
      scrollToBottom();
    }
  }, [isOpen, messages.length, pendingUserText, errorState, scrollToBottom]);

  const loadOrCreateSession = useCallback(async (forceCreateNew = false) => {
    setIsBootstrapping(true);
    setErrorState(null);
    if (forceCreateNew) {
      setDismissedHandoffMsgId(null);
    }
    try {
      if (!forceCreateNew) {
        const current = await supportFetch<{
          conversation: SupportConversationView | null;
          messages: SupportMessageView[];
        }>('/api/support/sessions/current');

        if (current.conversation) {
          setConversation(current.conversation);
          setMessages(mergeMessages([], current.messages || []));
          return;
        }
      }

      const created = await supportFetch<{
        conversation: SupportConversationView;
        messages: SupportMessageView[];
        guestToken?: string;
      }>('/api/support/sessions', {
        method: 'POST',
        body: JSON.stringify({}),
      });

      if (created.guestToken) {
        writeStoredGuestToken(created.guestToken);
      }
      setConversation(created.conversation);
      setMessages(mergeMessages([], created.messages || []));
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Canlı destek oturumu başlatılamadı.';
      setErrorState({
        message: msg,
        canRetrySend: false,
        suggestHandoff: false,
      });
    } finally {
      setIsBootstrapping(false);
    }
  }, []);

  // Load or start session whenever widget opens and no conversation is loaded
  useEffect(() => {
    if (isAdminRoute || authLoading || !isOpen) return;
    if (!conversation && !isBootstrapping && !errorState) {
      void loadOrCreateSession(false);
    }
  }, [isAdminRoute, authLoading, isOpen, conversation, isBootstrapping, errorState, loadOrCreateSession]);

  // Delta polling with afterId (paused automatically when tab is hidden)
  const pollUpdates = useCallback(async () => {
    if (!conversation || conversation.status === 'closed' || isSending || inFlightPollRef.current) return;
    if (typeof document !== 'undefined' && document.hidden) return;

    inFlightPollRef.current = true;
    try {
      const params = new URLSearchParams();
      params.set('uuid', conversation.public_uuid);
      if (lastMessageIdRef.current > 0) {
        params.set('afterId', String(lastMessageIdRef.current));
      }
      const res = await supportFetch<{
        conversation: SupportConversationView | null;
        messages: SupportMessageView[];
      }>(`/api/support/sessions/current?${params.toString()}`, {
        timeoutMs: 8000,
      });

      if (res.conversation) {
        setConversation(res.conversation);
      }
      if (res.messages && res.messages.length > 0) {
        setMessages((prev) => mergeMessages(prev, res.messages));
      }
    } catch (err) {
      if (err instanceof SupportClientError && (err.status === 401 || err.status === 403 || err.status === 404)) {
        setConversation(null);
        setMessages([]);
      }
    } finally {
      inFlightPollRef.current = false;
    }
  }, [conversation, isSending]);

  useEffect(() => {
    if (!isOpen || isAdminRoute || !conversation || conversation.status === 'closed') {
      return;
    }

    const intervalId = window.setInterval(() => {
      if (!document.hidden) {
        void pollUpdates();
      }
    }, POLL_INTERVAL_MS);

    const handleVisibilityChange = () => {
      if (!document.hidden) {
        void pollUpdates();
      }
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => {
      window.clearInterval(intervalId);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [isOpen, isAdminRoute, conversation, pollUpdates]);

  // Escape key closes open chat drawer
  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: globalThis.KeyboardEvent) => {
      if (e.key === 'Escape') {
        setIsOpen(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen]);

  const sendMessageContent = async (rawText: string) => {
    const clean = rawText.replace(/\r\n/g, '\n').trim();
    if (!clean || isSending || isSendingRef.current || !conversation || conversation.status === 'closed') {
      return;
    }
    if (clean.length > MAX_MESSAGE_LENGTH) {
      setErrorState({
        message: `Mesaj en fazla ${MAX_MESSAGE_LENGTH} karakter olabilir.`,
        canRetrySend: false,
        suggestHandoff: false,
      });
      return;
    }

    const lastKnownIdBeforeSend = lastMessageIdRef.current;
    isSendingRef.current = true;
    setIsSending(true);
    setIsSlowResponse(false);
    setErrorState(null);
    setFailedDraft(null);
    setPendingUserText(clean);

    try {
      const res = await supportFetch<{
        conversation: SupportConversationView;
        userMessage: SupportMessageView;
        aiMessage: SupportMessageView | null;
        systemMessage?: SupportMessageView;
      }>(`/api/support/sessions/${encodeURIComponent(conversation.public_uuid)}/messages`, {
        method: 'POST',
        body: JSON.stringify({ content: clean }),
        timeoutMs: AI_MESSAGE_TIMEOUT_MS,
      });

      setPendingUserText(null);
      setConversation(res.conversation);
      setMessages((prev) =>
        mergeMessages(prev, [res.userMessage, res.aiMessage, res.systemMessage])
      );
    } catch (err) {
      setPendingUserText(null);

      if (err instanceof SupportClientError) {
        if (err.conversation) {
          setConversation(err.conversation);
        }
        if (err.userMessage) {
          setMessages((prev) => mergeMessages(prev, [err.userMessage]));
          setErrorState({
            message: err.message,
            canRetrySend: false,
            suggestHandoff: true,
          });
          return;
        }
      }

      // If no userMessage payload came back (e.g. client timeout or connection drop after sending),
      // verify with the server before ever allowing a resend to avoid duplicate user messages.
      try {
        const params = new URLSearchParams();
        params.set('uuid', conversation.public_uuid);
        if (lastKnownIdBeforeSend > 0) {
          params.set('afterId', String(lastKnownIdBeforeSend));
        }
        const synced = await supportFetch<{
          conversation: SupportConversationView | null;
          messages: SupportMessageView[];
        }>(`/api/support/sessions/current?${params.toString()}`, {
          timeoutMs: 8000,
        });

        if (synced.conversation) {
          setConversation(synced.conversation);
        }
        const syncedMessages = synced.messages || [];
        if (syncedMessages.length > 0) {
          setMessages((prev) => mergeMessages(prev, syncedMessages));
        }

        const matchedSavedUser = syncedMessages.find(
          (m) => m.sender_type === 'user' && m.content.trim() === clean
        );

        if (matchedSavedUser) {
          const replyAfterSaved = syncedMessages.some(
            (m) =>
              m.id > matchedSavedUser.id &&
              (m.sender_type === 'ai' || m.sender_type === 'admin')
          );
          if (replyAfterSaved) {
            setErrorState(null);
          } else {
            setErrorState({
              message:
                err instanceof SupportClientError
                  ? `${err.message} Mesajınız kaydedildi; dilerseniz canlı desteğe bağlanabilirsiniz.`
                  : 'Yanıt alınamadı ancak mesajınız kaydedildi. Dilerseniz canlı desteğe bağlanabilirsiniz.',
              canRetrySend: false,
              suggestHandoff: true,
            });
          }
          return;
        }

        setFailedDraft(clean);
        setErrorState({
          message:
            err instanceof SupportClientError
              ? err.message
              : 'Mesaj gönderilirken bağlantı hatası oluştu.',
          canRetrySend: true,
          suggestHandoff: false,
        });
      } catch {
        const isClientTimeout = err instanceof SupportClientError && err.status === 504;
        if (isClientTimeout) {
          setErrorState({
            message:
              'Bağlantı zaman aşımına uğradı. Mükerrer gönderimi önlemek için tekrar göndermeden önce bekleyebilir veya canlı desteğe bağlanabilirsiniz.',
            canRetrySend: false,
            suggestHandoff: true,
          });
        } else {
          setFailedDraft(clean);
          setErrorState({
            message:
              err instanceof SupportClientError
                ? err.message
                : 'Mesaj gönderilirken bağlantı hatası oluştu.',
            canRetrySend: true,
            suggestHandoff: false,
          });
        }
      }
    } finally {
      isSendingRef.current = false;
      setIsSending(false);
      setIsSlowResponse(false);
      textareaRef.current?.focus();
    }
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    const text = draft;
    if (!text.trim() || isSending) return;
    setDraft('');
    void sendMessageContent(text);
  };

  const handleTextareaKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      if (draft.trim() && !isSending) {
        const text = draft;
        setDraft('');
        void sendMessageContent(text);
      }
    }
  };

  const handleRequestHandoff = async (customReason?: string) => {
    if (!conversation || conversation.status === 'closed' || isActionBusy) return;
    setIsActionBusy(true);
    setErrorState(null);
    const reasonText =
      customReason?.trim() || 'Kullanıcı canlı desteğe bağlanmayı onayladı.';
    try {
      const res = await supportFetch<{
        conversation: SupportConversationView;
        systemMessage?: SupportMessageView;
      }>(`/api/support/sessions/${encodeURIComponent(conversation.public_uuid)}/handoff`, {
        method: 'POST',
        body: JSON.stringify({ reason: reasonText }),
      });
      setConversation(res.conversation);
      if (res.systemMessage) {
        setMessages((prev) => mergeMessages(prev, [res.systemMessage]));
      }
    } catch (err) {
      setErrorState({
        message:
          err instanceof Error ? err.message : 'Canlı destek talebi gönderilemedi.',
        canRetrySend: false,
        suggestHandoff: false,
      });
    } finally {
      setIsActionBusy(false);
    }
  };

  const handleCloseConversation = async () => {
    if (!conversation || conversation.status === 'closed' || isActionBusy) return;
    setIsActionBusy(true);
    setErrorState(null);
    try {
      const res = await supportFetch<{
        conversation: SupportConversationView;
        systemMessage?: SupportMessageView;
      }>(`/api/support/sessions/${encodeURIComponent(conversation.public_uuid)}/close`, {
        method: 'POST',
        body: JSON.stringify({}),
      });
      setConversation(res.conversation);
      if (res.systemMessage) {
        setMessages((prev) => mergeMessages(prev, [res.systemMessage]));
      }
    } catch (err) {
      setErrorState({
        message: err instanceof Error ? err.message : 'Görüşme kapatılamadı.',
        canRetrySend: false,
        suggestHandoff: false,
      });
    } finally {
      setIsActionBusy(false);
    }
  };

  if (isAdminRoute) {
    return null;
  }

  const mode = conversation?.mode ?? 'ai';
  const isClosed = conversation?.status === 'closed' || mode === 'closed';

  const renderStatusStrip = () => {
    if (!conversation) return null;

    if (isClosed) {
      return (
        <div className="px-4 py-2.5 bg-[#141824] border-b border-white/[0.08] flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs text-[#A8A298] min-w-0">
            <CheckCircle2 className="w-4 h-4 text-[#9CA3AF] shrink-0" />
            <span className="truncate font-medium">Görüşme tamamlandı</span>
          </div>
        </div>
      );
    }

    if (mode === 'human') {
      return (
        <div className="px-4 py-2.5 bg-emerald-950/35 border-b border-emerald-500/25 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs text-emerald-200 min-w-0">
            <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0" />
            <span className="truncate font-medium">Yönetici görüşmeye katıldı</span>
          </div>
          <span className="text-[11px] text-emerald-300/80 whitespace-nowrap shrink-0">
            Doğrudan yazışma
          </span>
        </div>
      );
    }

    if (mode === 'waiting_admin') {
      return (
        <div className="px-4 py-2.5 bg-amber-950/30 border-b border-[#D4AF37]/25 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs text-[#F5E6B8] min-w-0">
            <Clock className="w-4 h-4 text-[#D4AF37] shrink-0" />
            <span className="truncate font-medium">
              Canlı destek talebi alındı, yönetici bekleniyor
            </span>
          </div>
        </div>
      );
    }

    return (
      <div className="px-4 py-2 bg-[#141824] border-b border-white/[0.08] flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-xs text-[#D5CFC4] min-w-0">
          <Bot className="w-4 h-4 text-[#D4AF37] shrink-0" />
          <span className="truncate font-medium">Yapay zekâ asistanı aktif</span>
        </div>
      </div>
    );
  };

  const latestMessage = messages.length > 0 ? messages[messages.length - 1] : null;
  const activeHandoffOffer =
    !isClosed &&
    mode === 'ai' &&
    latestMessage?.sender_type === 'ai' &&
    latestMessage.suggest_handoff === true &&
    dismissedHandoffMsgId !== latestMessage.id
      ? latestMessage
      : null;

  return (
    <>
      {/* Fixed Bottom-Right Launcher Button */}
      {!isOpen && (
        <button
          type="button"
          onClick={() => setIsOpen(true)}
          aria-label="Canlı Destek Sohbetini Aç"
          className="fixed bottom-4 right-4 sm:bottom-6 sm:right-6 z-40 h-12 sm:h-12 px-4 rounded-xl bg-[#D4AF37] hover:bg-[#E8C966] text-[#08090D] font-semibold text-sm shadow-xl shadow-black/50 border border-[#F3DC8D]/40 flex items-center gap-2.5 cursor-pointer transition-transform duration-150 active:scale-[0.98]"
        >
          <MessageSquare className="w-4 h-4 shrink-0" />
          <span className="whitespace-nowrap">Canlı Destek</span>
          {conversation && conversation.unread_for_user > 0 && (
            <span className="inline-flex items-center justify-center min-w-[20px] h-5 px-1.5 rounded bg-[#08090D] text-[#E8C966] text-xs font-bold tabular-nums">
              {conversation.unread_for_user}
            </span>
          )}
        </button>
      )}

      {/* Responsive Chat Drawer / Window */}
      {isOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Server Bul Canlı Destek"
          className="fixed inset-0 sm:inset-auto sm:bottom-6 sm:right-6 z-[60] w-full sm:w-[400px] h-[100dvh] sm:h-[580px] sm:max-h-[calc(100vh-3rem)] bg-[#101218] border-0 sm:border sm:border-white/12 sm:rounded-2xl shadow-2xl shadow-black/70 flex flex-col overflow-hidden"
        >
          {/* Header */}
          <div className="px-4 py-3 bg-[#0C0E14] border-b border-white/[0.08] flex items-center justify-between gap-3 shrink-0">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-9 h-9 rounded-lg bg-[#D4AF37]/15 border border-[#D4AF37]/30 flex items-center justify-center shrink-0">
                <Headset className="w-4 h-4 text-[#D4AF37]" />
              </div>
              <div className="min-w-0">
                <h2 className="font-display text-sm font-bold text-[#F5F2EB] truncate">
                  Server Bul Destek
                </h2>
                <p className="text-[11px] text-[#9C968B] truncate">
                  {user ? `${user.username} olarak bağlısınız` : 'Misafir destek oturumu'}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              {conversation && !isClosed && (
                <button
                  type="button"
                  onClick={() => void handleCloseConversation()}
                  disabled={isActionBusy}
                  className="px-2.5 py-1.5 min-h-[36px] rounded-lg border border-white/10 text-xs font-medium text-[#C2BCB0] hover:text-white hover:border-white/25 disabled:opacity-50 whitespace-nowrap cursor-pointer transition-colors"
                >
                  Bitir
                </button>
              )}
              <button
                type="button"
                onClick={() => setIsOpen(false)}
                aria-label="Destek Penceresini Kapat"
                className="w-10 h-10 rounded-lg border border-white/10 text-[#C2BCB0] hover:text-white hover:border-white/25 flex items-center justify-center cursor-pointer transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* Active Conversation Mode Bar */}
          {renderStatusStrip()}

          {/* Messages Body */}
          <div className="flex-1 overflow-y-auto px-4 py-4 space-y-3 bg-[#0A0C11]">
            {isBootstrapping && messages.length === 0 && (
              <div className="h-full flex flex-col items-center justify-center gap-2.5 text-[#9C968B] py-12">
                <Loader2 className="w-5 h-5 text-[#D4AF37] animate-spin" />
                <span className="text-xs">Destek oturumu hazırlanıyor...</span>
              </div>
            )}

            {messages.map((msg) => {
              if (msg.sender_type === 'system') {
                return (
                  <div
                    key={msg.id}
                    className="py-2 px-3 border-y border-white/[0.06] text-center text-xs text-[#9C968B]"
                  >
                    {msg.content}
                  </div>
                );
              }

              const isUser = msg.sender_type === 'user';
              const isAdmin = msg.sender_type === 'admin';

              return (
                <div
                  key={msg.id}
                  className={`flex flex-col ${isUser ? 'items-end' : 'items-start'}`}
                >
                  <div className="flex items-center gap-1.5 mb-1 px-1 text-[11px] text-[#8F897E]">
                    {!isUser && (
                      isAdmin ? (
                        <ShieldCheck className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                      ) : (
                        <Bot className="w-3.5 h-3.5 text-[#D4AF37] shrink-0" />
                      )
                    )}
                    <span
                      className={`font-medium ${
                        isUser
                          ? 'text-[#E8C966]'
                          : isAdmin
                            ? 'text-emerald-300'
                            : 'text-[#D5CFC4]'
                      }`}
                    >
                      {isUser
                        ? 'Siz'
                        : (msg.sender_label === 'ServerRadar AI' ? 'Server Bul AI' : msg.sender_label) ||
                          (isAdmin ? 'Yönetici' : 'Server Bul AI')}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className="tabular-nums">{formatMessageTime(msg.created_at)}</span>
                  </div>

                  <div
                    className={`max-w-[85%] rounded-xl px-3.5 py-2.5 text-sm leading-relaxed whitespace-pre-wrap break-words ${
                      isUser
                        ? 'bg-[#D4AF37]/16 border border-[#D4AF37]/35 text-[#F6F1E2]'
                        : isAdmin
                          ? 'bg-emerald-950/45 border border-emerald-500/30 text-[#EBF5F0]'
                          : 'bg-[#141824] border border-white/10 text-[#E8E6E1]'
                    }`}
                  >
                    {msg.content}
                  </div>
                </div>
              );
            })}

            {/* Optimistic Sending User Message */}
            {pendingUserText && (
              <div className="flex flex-col items-end opacity-85">
                <div className="flex items-center gap-1.5 mb-1 px-1 text-[11px] text-[#8F897E]">
                  <span className="font-medium text-[#E8C966]">Siz</span>
                  <span aria-hidden="true">·</span>
                  <span>Gönderiliyor...</span>
                </div>
                <div className="max-w-[85%] rounded-xl px-3.5 py-2.5 text-sm leading-relaxed whitespace-pre-wrap break-words bg-[#D4AF37]/12 border border-[#D4AF37]/25 text-[#F6F1E2]">
                  {pendingUserText}
                </div>
              </div>
            )}

            {/* AI Typing / Processing Indicator */}
            {isSending && mode === 'ai' && (
              <div className="flex flex-col items-start">
                <div className="flex items-center gap-1.5 mb-1 px-1 text-[11px] text-[#8F897E]">
                  <Bot className="w-3.5 h-3.5 text-[#D4AF37]" />
                  <span className="font-medium text-[#D5CFC4]">Server Bul AI</span>
                </div>
                <div className="rounded-xl px-3.5 py-2.5 bg-[#141824] border border-white/10 text-xs text-[#C2BCB0] flex items-center gap-2">
                  <Loader2 className="w-3.5 h-3.5 text-[#D4AF37] animate-spin shrink-0" />
                  <span>
                    {isSlowResponse
                      ? 'Yoğunluk nedeniyle yanıt biraz daha uzun sürebilir, lütfen bekleyin...'
                      : 'Yanıt hazırlanıyor...'}
                  </span>
                </div>
              </div>
            )}

            {/* Conditional AI-Offered Handoff Confirmation */}
            {activeHandoffOffer && !isSending && (
              <div className="rounded-xl border border-[#D4AF37]/30 bg-[#141824] p-3 space-y-2.5">
                <div className="flex items-start gap-2 text-xs text-[#E8E6E1] leading-relaxed">
                  <Headset className="w-4 h-4 text-[#D4AF37] shrink-0 mt-0.5" />
                  <span>
                    Dilerseniz görüşmeyi canlı destek ekibimize aktarabilirim. Yöneticiye
                    bağlanmak ister misiniz?
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void handleRequestHandoff(activeHandoffOffer.handoff_reason)}
                    disabled={isActionBusy}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[34px] rounded-lg bg-[#D4AF37] hover:bg-[#E8C966] text-[#08090D] disabled:opacity-50 text-xs font-semibold cursor-pointer transition-colors"
                  >
                    {isActionBusy ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Headset className="w-3.5 h-3.5" />
                    )}
                    <span>Canlı Desteğe Bağlan</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setDismissedHandoffMsgId(activeHandoffOffer.id)}
                    disabled={isActionBusy}
                    className="px-3 py-1.5 min-h-[34px] rounded-lg border border-white/10 text-xs text-[#B8B2A6] hover:text-white hover:border-white/25 cursor-pointer transition-colors"
                  >
                    AI ile Devam Et
                  </button>
                </div>
              </div>
            )}

            {/* Failed Send / AI Error Box */}
            {errorState && (
              <div className="rounded-xl border border-red-500/30 bg-red-950/30 p-3 space-y-2.5">
                <div className="flex items-start gap-2 text-xs text-red-200 leading-relaxed">
                  <AlertCircle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
                  <span>{errorState.message}</span>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {errorState.canRetrySend && failedDraft && (
                    <button
                      type="button"
                      onClick={() => void sendMessageContent(failedDraft)}
                      disabled={isSending}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[36px] rounded-lg bg-[#D4AF37] text-[#08090D] hover:bg-[#E8C966] text-xs font-semibold cursor-pointer transition-colors"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      <span>Tekrar Dene</span>
                    </button>
                  )}
                  {!conversation && (
                    <button
                      type="button"
                      onClick={() => void loadOrCreateSession(false)}
                      disabled={isBootstrapping}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[36px] rounded-lg bg-[#D4AF37] text-[#08090D] hover:bg-[#E8C966] text-xs font-semibold cursor-pointer transition-colors"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      <span>Yeniden Bağlan</span>
                    </button>
                  )}
                  {errorState.suggestHandoff && conversation && mode === 'ai' && (
                    <button
                      type="button"
                      onClick={() => void handleRequestHandoff()}
                      disabled={isActionBusy}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[36px] rounded-lg border border-[#D4AF37]/40 bg-[#D4AF37]/15 text-[#E8C966] hover:bg-[#D4AF37]/25 text-xs font-medium cursor-pointer transition-colors"
                    >
                      <Headset className="w-3.5 h-3.5" />
                      <span>Canlı Desteğe Bağlan</span>
                    </button>
                  )}
                </div>
              </div>
            )}

            <div ref={messagesEndRef} />
          </div>

          {/* Footer Input or Closed Restart Bar */}
          <div className="p-3 bg-[#0C0E14] border-t border-white/[0.08] shrink-0">
            {isClosed ? (
              <div className="flex flex-col gap-2">
                <p className="text-xs text-[#9C968B] text-center">
                  Bu destek görüşmesi sonlandırıldı.
                </p>
                <button
                  type="button"
                  onClick={() => void loadOrCreateSession(true)}
                  disabled={isBootstrapping}
                  className="w-full min-h-[44px] px-4 py-2.5 rounded-xl bg-[#D4AF37] hover:bg-[#E8C966] text-[#08090D] font-semibold text-sm flex items-center justify-center gap-2 disabled:opacity-50 cursor-pointer transition-colors"
                >
                  {isBootstrapping ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Plus className="w-4 h-4" />
                  )}
                  <span>Yeni Görüşme Başlat</span>
                </button>
              </div>
            ) : (
              <form onSubmit={handleSubmit} className="space-y-1.5">
                <div className="flex items-end gap-2">
                  <textarea
                    ref={textareaRef}
                    rows={1}
                    value={draft}
                    onChange={(e) => setDraft(e.target.value)}
                    onKeyDown={handleTextareaKeyDown}
                    disabled={!conversation || isSending || isBootstrapping}
                    placeholder={
                      mode === 'human'
                        ? 'Yöneticiye mesajınızı yazın...'
                        : mode === 'waiting_admin'
                          ? 'Yönetici bekleniyor, mesaj ekleyebilirsiniz...'
                          : 'Sorunuzu yazın...'
                    }
                    maxLength={MAX_MESSAGE_LENGTH}
                    className="flex-1 min-h-[44px] max-h-28 resize-none rounded-xl bg-[#141824] border border-white/10 focus:border-[#D4AF37]/60 focus:outline-none px-3.5 py-2.5 text-sm text-[#E8E6E1] placeholder:text-[#7D786F] disabled:opacity-50"
                  />
                  <button
                    type="submit"
                    disabled={!conversation || !draft.trim() || isSending || isBootstrapping}
                    aria-label="Mesaj Gönder"
                    className="w-11 h-11 rounded-xl bg-[#D4AF37] hover:bg-[#E8C966] text-[#08090D] disabled:opacity-40 disabled:cursor-not-allowed flex items-center justify-center shrink-0 cursor-pointer transition-colors"
                  >
                    {isSending ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <Send className="w-4 h-4" />
                    )}
                  </button>
                </div>
                <div className="flex items-center justify-between px-1 text-[11px] text-[#7D786F]">
                  <span>Enter ile gönder · Shift+Enter yeni satır</span>
                  {draft.length > 1100 && (
                    <span className="tabular-nums">
                      {draft.length}/{MAX_MESSAGE_LENGTH}
                    </span>
                  )}
                </div>
              </form>
            )}
          </div>
        </div>
      )}
    </>
  );
}
