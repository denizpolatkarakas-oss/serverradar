import crypto from 'node:crypto';
import type { Context, Hono, MiddlewareHandler } from 'hono';
import type { ApiAppEnv } from './api.ts';
import {
  hashSupportGuestToken,
  hashVisitorIdentifier,
  signSupportGuestToken,
  verifySupportGuestToken,
} from './auth.ts';
import {
  SupportAiError,
  generateSupportAiReply,
  type SupportAiHistoryTurn,
} from './support-ai.ts';
import type {
  DataStore,
  SupportConversationMode,
  SupportConversationRecord,
  SupportConversationStatus,
  SupportMessageRecord,
} from './store-types.ts';

export interface SupportRouteDeps {
  requireStore: MiddlewareHandler<ApiAppEnv>;
  requireAuth: MiddlewareHandler<ApiAppEnv>;
  requireAdmin: MiddlewareHandler<ApiAppEnv>;
  getStore: (c: Context<ApiAppEnv>) => DataStore;
  readBody: (c: Context<ApiAppEnv>) => Promise<Record<string, unknown>>;
}

const MAX_MESSAGE_LENGTH = 1500;
const MAX_VISITOR_NAME_LENGTH = 60;
const MAX_HANDOFF_REASON_LENGTH = 280;
const MAX_MESSAGES_PER_CONVERSATION = 200;
const SESSION_RATE_WINDOW_MS = 10 * 60 * 1000;
const SESSION_RATE_MAX = 6;
const MESSAGE_RATE_WINDOW_MS = 60 * 1000;
const MESSAGE_RATE_MAX = 12;

const WELCOME_AI_MESSAGE = 'Merhaba, hoş geldiniz! Size nasıl yardımcı olabilirim?';

function sanitizeConversationForUser(conv: SupportConversationRecord) {
  return {
    id: conv.id,
    public_uuid: conv.public_uuid,
    mode: conv.mode,
    status: conv.status,
    visitor_name: conv.visitor_name,
    handoff_reason: conv.handoff_reason,
    unread_for_user: conv.unread_for_user,
    last_message_at: conv.last_message_at,
    closed_at: conv.closed_at,
    created_at: conv.created_at,
    updated_at: conv.updated_at,
  };
}

function sanitizeConversationForAdmin(conv: SupportConversationRecord) {
  return {
    id: conv.id,
    public_uuid: conv.public_uuid,
    user_id: conv.user_id,
    user_username: conv.user_username,
    user_email: conv.user_email,
    visitor_name: conv.visitor_name,
    visitor_email: conv.visitor_email,
    mode: conv.mode,
    status: conv.status,
    assigned_admin_id: conv.assigned_admin_id,
    handoff_reason: conv.handoff_reason,
    ai_summary: conv.ai_summary,
    unread_for_admin: conv.unread_for_admin,
    unread_for_user: conv.unread_for_user,
    last_message_at: conv.last_message_at,
    last_message_preview: conv.last_message_preview,
    last_message_sender: conv.last_message_sender,
    message_count: conv.message_count,
    closed_at: conv.closed_at,
    closed_by: conv.closed_by,
    created_at: conv.created_at,
    updated_at: conv.updated_at,
  };
}

function sanitizeMessage(msg: SupportMessageRecord) {
  const suggestHandoff =
    msg.sender_type === 'ai' && Boolean(msg.metadata && msg.metadata.should_handoff === true);
  const handoffReason =
    suggestHandoff && typeof msg.metadata?.handoff_reason === 'string'
      ? msg.metadata.handoff_reason
      : undefined;

  return {
    id: msg.id,
    conversation_id: msg.conversation_id,
    sender_type: msg.sender_type,
    sender_label: msg.sender_label,
    content: msg.content,
    created_at: msg.created_at,
    ...(suggestHandoff ? { suggest_handoff: true } : {}),
    ...(handoffReason ? { handoff_reason: handoffReason } : {}),
  };
}

function safeEqualHex(a: string, b: string): boolean {
  if (!a || !b || a.length !== b.length) return false;
  try {
    return crypto.timingSafeEqual(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8'));
  } catch {
    return false;
  }
}

function checkSlidingWindowLimit(
  buckets: Map<string, number[]>,
  key: string,
  windowMs: number,
  maxHits: number
): boolean {
  const now = Date.now();
  if (buckets.size > 3000) {
    for (const [k, timestamps] of buckets.entries()) {
      if (timestamps.length === 0 || timestamps[timestamps.length - 1] < now - windowMs) {
        buckets.delete(k);
      }
    }
  }

  const recent = (buckets.get(key) || []).filter((ts) => ts > now - windowMs);
  if (recent.length >= maxHits) {
    buckets.set(key, recent);
    return false;
  }
  recent.push(now);
  buckets.set(key, recent);
  return true;
}

function buildFallbackSummary(history: SupportMessageRecord[], reason: string): string {
  const userMessages = history
    .filter((m) => m.sender_type === 'user')
    .slice(-3)
    .map((m) => m.content.trim().slice(0, 120))
    .filter(Boolean);
  if (userMessages.length === 0) {
    return reason.slice(0, 280);
  }
  return `${reason} | Son kullanıcı mesajları: ${userMessages.join(' / ')}`.slice(0, 500);
}

function toAiHistoryTurns(messages: SupportMessageRecord[]): SupportAiHistoryTurn[] {
  return messages.map((m) => ({
    senderType: m.sender_type,
    senderLabel: m.sender_label,
    content: m.content,
    createdAt: m.created_at,
  }));
}

export function registerSupportRoutes(app: Hono<ApiAppEnv>, deps: SupportRouteDeps): void {
  const sessionBuckets = new Map<string, number[]>();
  const messageBuckets = new Map<string, number[]>();

  function resolveGuestContext(c: Context<ApiAppEnv>): {
    token: string | null;
    tokenHash: string | null;
  } {
    const raw = c.req.header('x-support-guest-token')?.trim() || '';
    if (!raw) return { token: null, tokenHash: null };
    const runtime = c.get('runtime');
    const verified = verifySupportGuestToken(raw, runtime.sessionSecret);
    if (!verified) return { token: null, tokenHash: null };
    return { token: raw, tokenHash: hashSupportGuestToken(raw) };
  }

  function resolveVisitorHash(c: Context<ApiAppEnv>): string {
    const runtime = c.get('runtime');
    return hashVisitorIdentifier(
      runtime.clientIp || 'unknown',
      String(c.req.header('user-agent') || 'browser')
    );
  }

  function authorizeConversationOwner(
    c: Context<ApiAppEnv>,
    conv: SupportConversationRecord
  ): { ok: true } | { ok: false; status: 401 | 403; error: string } {
    const user = c.get('user');
    const guest = resolveGuestContext(c);

    if (conv.user_id != null) {
      if (!user) {
        return {
          ok: false,
          status: 401,
          error: 'Bu destek görüşmesine erişmek için giriş yapmalısınız.',
        };
      }
      if (String(conv.user_id) !== String(user.id)) {
        return {
          ok: false,
          status: 403,
          error: 'Başka bir kullanıcıya ait destek görüşmesine erişemezsiniz.',
        };
      }
      return { ok: true };
    }

    if (user) {
      return {
        ok: false,
        status: 403,
        error: 'Kayıtlı kullanıcı oturumuyla misafir destek görüşmesine erişilemez.',
      };
    }

    if (!conv.guest_token_hash) {
      return {
        ok: false,
        status: 403,
        error: 'Bu destek görüşmesi için erişim doğrulaması başarısız oldu.',
      };
    }

    if (!guest.tokenHash) {
      return {
        ok: false,
        status: 401,
        error: 'Misafir destek oturumu doğrulanamadı.',
      };
    }

    if (!safeEqualHex(guest.tokenHash, conv.guest_token_hash)) {
      return {
        ok: false,
        status: 403,
        error: 'Bu destek görüşmesine erişim yetkiniz bulunmuyor.',
      };
    }

    return { ok: true };
  }

  // -------------------- USER & GUEST SUPPORT ROUTES --------------------

  app.post('/api/support/sessions', deps.requireStore, async (c) => {
    const store = deps.getStore(c);
    const runtime = c.get('runtime');
    const user = c.get('user');
    const guest = resolveGuestContext(c);
    const visitorHash = resolveVisitorHash(c);
    const body = await deps.readBody(c);

    // 1. Reuse existing open conversation strictly scoped to authenticated user OR guest token
    const existing = await store.findOpenSupportConversation(
      user
        ? { userId: user.id, guestTokenHash: null }
        : { userId: null, guestTokenHash: guest.tokenHash }
    );

    if (existing) {
      let activeConv = existing;
      const authCheck = authorizeConversationOwner(c, activeConv);
      if (!authCheck.ok) {
        return c.json({ error: authCheck.error }, authCheck.status);
      }

      const messages = await store.listSupportMessages(activeConv.id, { limit: 200 });
      if (activeConv.unread_for_user > 0) {
        await store.markSupportConversationRead(activeConv.id, 'user');
        activeConv = { ...activeConv, unread_for_user: 0 };
      }

      return c.json({
        conversation: sanitizeConversationForUser(activeConv),
        messages: messages.map(sanitizeMessage),
        isNew: false,
      });
    }

    // 2. Enforce session creation rate limit
    const rateKey = user ? `u:${String(user.id)}` : `v:${visitorHash}`;
    if (!checkSlidingWindowLimit(sessionBuckets, rateKey, SESSION_RATE_WINDOW_MS, SESSION_RATE_MAX)) {
      return c.json(
        { error: 'Çok sık yeni destek oturumu başlattınız. Lütfen biraz sonra tekrar deneyin.' },
        429
      );
    }

    const rawName = String(body.visitor_name || '').trim().slice(0, MAX_VISITOR_NAME_LENGTH);
    const rawEmail = String(body.visitor_email || '').trim().toLowerCase().slice(0, 120);
    if (rawEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(rawEmail)) {
      return c.json({ error: 'Lütfen geçerli bir e-posta adresi giriniz.' }, 400);
    }

    let issuedGuestToken: string | undefined;
    let guestTokenHash: string | null = null;
    if (!user) {
      if (guest.token && guest.tokenHash) {
        issuedGuestToken = guest.token;
        guestTokenHash = guest.tokenHash;
      } else {
        const minted = signSupportGuestToken(60 * 60 * 24 * 7, runtime.sessionSecret);
        issuedGuestToken = minted.token;
        guestTokenHash = minted.tokenHash;
      }
    }

    const visitorName = user
      ? user.username || user.full_name || 'Üye'
      : rawName || 'Ziyaretçi';
    const visitorEmail = user ? user.email : rawEmail || null;

    const created = await store.createSupportConversation({
      userId: user?.id ?? null,
      guestTokenHash,
      visitorName,
      visitorEmail,
      visitorHash,
      mode: 'ai',
    });

    const welcome = await store.addSupportMessage({
      conversationId: created.id,
      senderType: 'ai',
      senderLabel: 'ServerRadar AI',
      content: WELCOME_AI_MESSAGE,
      metadata: { systemWelcome: true },
    });

    await store.markSupportConversationRead(created.id, 'user');
    const readyConv = { ...welcome.conversation, unread_for_user: 0 };

    return c.json(
      {
        conversation: sanitizeConversationForUser(readyConv),
        messages: [sanitizeMessage(welcome.message)],
        ...(issuedGuestToken ? { guestToken: issuedGuestToken } : {}),
        isNew: true,
      },
      201
    );
  });

  app.get('/api/support/sessions/current', deps.requireStore, async (c) => {
    const store = deps.getStore(c);
    const user = c.get('user');
    const guest = resolveGuestContext(c);
    const requestedUuid = String(c.req.query('uuid') || '').trim();
    const rawAfterId = Number(c.req.query('afterId') || 0);
    const afterId = Number.isInteger(rawAfterId) && rawAfterId > 0 ? rawAfterId : undefined;

    let conv: SupportConversationRecord | null = null;

    if (requestedUuid) {
      conv = await store.getSupportConversationByUuid(requestedUuid);
      if (!conv) {
        return c.json({ error: 'Destek görüşmesi bulunamadı.' }, 404);
      }
      const authCheck = authorizeConversationOwner(c, conv);
      if (!authCheck.ok) {
        return c.json({ error: authCheck.error }, authCheck.status);
      }
    } else {
      if (!user && !guest.tokenHash) {
        return c.json({ conversation: null, messages: [] });
      }
      conv = await store.findOpenSupportConversation(
        user
          ? { userId: user.id, guestTokenHash: null }
          : { userId: null, guestTokenHash: guest.tokenHash }
      );
      if (!conv) {
        return c.json({ conversation: null, messages: [] });
      }
      const authCheck = authorizeConversationOwner(c, conv);
      if (!authCheck.ok) {
        return c.json({ conversation: null, messages: [] });
      }
    }

    const messages = await store.listSupportMessages(conv.id, {
      afterId,
      limit: 200,
    });

    let activeConv = conv;
    if (activeConv.unread_for_user > 0) {
      await store.markSupportConversationRead(activeConv.id, 'user');
      activeConv = { ...activeConv, unread_for_user: 0 };
    }

    c.header('Cache-Control', 'no-store');
    return c.json({
      conversation: sanitizeConversationForUser(activeConv),
      messages: messages.map(sanitizeMessage),
    });
  });

  app.post('/api/support/sessions/:uuid/messages', deps.requireStore, async (c) => {
    const store = deps.getStore(c);
    const runtime = c.get('runtime');
    const user = c.get('user');
    const uuid = String(c.req.param('uuid') || '').trim();

    if (!uuid || uuid.length > 64) {
      return c.json({ error: 'Geçersiz görüşme kimliği.' }, 400);
    }

    const conv = await store.getSupportConversationByUuid(uuid);
    if (!conv) {
      return c.json({ error: 'Destek görüşmesi bulunamadı.' }, 404);
    }

    const authCheck = authorizeConversationOwner(c, conv);
    if (!authCheck.ok) {
      return c.json({ error: authCheck.error }, authCheck.status);
    }

    if (conv.status === 'closed' || conv.mode === 'closed') {
      return c.json(
        { error: 'Bu destek görüşmesi kapatılmıştır. Yeni bir görüşme başlatabilirsiniz.' },
        409
      );
    }

    const body = await deps.readBody(c);
    const content = String(body.content ?? '')
      .replace(/\r\n/g, '\n')
      .trim();

    if (!content) {
      return c.json({ error: 'Mesaj içeriği boş olamaz.' }, 400);
    }
    if (content.length > MAX_MESSAGE_LENGTH) {
      return c.json(
        { error: `Mesaj uzunluğu en fazla ${MAX_MESSAGE_LENGTH} karakter olabilir.` },
        400
      );
    }

    const visitorHash = resolveVisitorHash(c);
    const rateKey = user
      ? `msg:u:${String(user.id)}`
      : `msg:g:${conv.guest_token_hash || visitorHash}`;
    if (!checkSlidingWindowLimit(messageBuckets, rateKey, MESSAGE_RATE_WINDOW_MS, MESSAGE_RATE_MAX)) {
      return c.json(
        { error: 'Çok hızlı mesaj gönderiyorsunuz. Lütfen birkaç saniye bekleyip tekrar deneyin.' },
        429
      );
    }

    const historyBefore = await store.listSupportMessages(conv.id, { limit: 250 });
    const userTurnCount = historyBefore.filter((m) => m.sender_type === 'user').length;
    if (userTurnCount >= MAX_MESSAGES_PER_CONVERSATION) {
      return c.json(
        {
          error:
            'Bu görüşme için maksimum mesaj sınırına ulaşıldı. Lütfen görüşmeyi kapatıp yeni bir oturum başlatın.',
        },
        429
      );
    }

    const senderLabel = user ? user.username || user.full_name || 'Üye' : conv.visitor_name;
    const savedUserTurn = await store.addSupportMessage({
      conversationId: conv.id,
      senderType: 'user',
      senderUserId: user?.id ?? null,
      senderLabel,
      content,
    });

    // If an admin has joined or handoff is already waiting, AI MUST stay silent.
    if (conv.mode === 'human' || conv.mode === 'waiting_admin') {
      return c.json(
        {
          conversation: sanitizeConversationForUser(savedUserTurn.conversation),
          userMessage: sanitizeMessage(savedUserTurn.message),
          aiMessage: null,
        },
        201
      );
    }

    // AI Mode -> Call Groq server-side
    try {
      const aiResult = await generateSupportAiReply({
        userMessage: content,
        history: toAiHistoryTurns(historyBefore),
        visitorName: conv.visitor_name,
        isAuthenticatedUser: Boolean(user),
        apiKey: runtime.groqApiKey,
      });

      // Re-check conversation mode in case an admin joined or handoff/close occurred mid-flight
      const latestConv = await store.getSupportConversationById(conv.id);
      if (
        !latestConv ||
        latestConv.status === 'closed' ||
        latestConv.mode === 'human' ||
        latestConv.mode === 'waiting_admin' ||
        latestConv.mode === 'closed'
      ) {
        return c.json(
          {
            conversation: sanitizeConversationForUser(latestConv ?? savedUserTurn.conversation),
            userMessage: sanitizeMessage(savedUserTurn.message),
            aiMessage: null,
          },
          201
        );
      }

      const savedAiTurn = await store.addSupportMessage({
        conversationId: conv.id,
        senderType: 'ai',
        senderLabel: 'ServerRadar AI',
        content: aiResult.data.reply,
        metadata: {
          model: aiResult.model,
          should_handoff: aiResult.data.should_handoff,
          ...(aiResult.data.should_handoff && aiResult.data.handoff_reason
            ? { handoff_reason: aiResult.data.handoff_reason }
            : {}),
        },
      });

      let finalConv = savedAiTurn.conversation;
      await store.markSupportConversationRead(conv.id, 'user');
      finalConv = { ...finalConv, unread_for_user: 0 };

      return c.json(
        {
          conversation: sanitizeConversationForUser(finalConv),
          userMessage: sanitizeMessage(savedUserTurn.message),
          aiMessage: sanitizeMessage(savedAiTurn.message),
          handoffOffer: aiResult.data.should_handoff
            ? {
                suggested: true,
                reason: aiResult.data.handoff_reason,
              }
            : { suggested: false, reason: '' },
        },
        201
      );
    } catch (err) {
      if (err instanceof SupportAiError) {
        console.error(
          JSON.stringify({
            service: 'SupportRoute',
            level: 'error',
            timestamp: new Date().toISOString(),
            route: 'POST /api/support/sessions/:uuid/messages',
            conversationId: conv.id,
            mode: conv.mode,
            errorCode: err.code,
            responseStatus: err.statusCode,
            upstreamHttpStatus: err.upstreamHttpStatus,
            upstreamApiStatus: err.upstreamApiStatus,
          })
        );
        return c.json(
          {
            error: err.message,
            code: err.code,
            conversation: sanitizeConversationForUser(savedUserTurn.conversation),
            userMessage: sanitizeMessage(savedUserTurn.message),
          },
          err.statusCode as 400 | 429 | 502 | 503 | 504
        );
      }
      const unexpectedMsg = (err instanceof Error ? err.message : String(err || 'UnknownError'))
        .replace(/gsk_[0-9A-Za-z_-]{10,}/g, '[REDACTED_KEY]')
        .replace(/AIza[0-9A-Za-z_-]{10,}/g, '[REDACTED_KEY]')
        .replace(/sb_(?:secret|publishable)_[A-Za-z0-9_-]+/g, '[REDACTED_KEY]')
        .replace(/([?&](?:key|api_key)=)[^&\s"']+/gi, '$1[REDACTED_KEY]')
        .slice(0, 300);
      console.error(
        JSON.stringify({
          service: 'SupportRoute',
          level: 'error',
          timestamp: new Date().toISOString(),
          route: 'POST /api/support/sessions/:uuid/messages',
          conversationId: conv.id,
          mode: conv.mode,
          errorCode: 'UNEXPECTED_ERROR',
          errName: err instanceof Error ? err.name : 'UnknownError',
          message: unexpectedMsg,
        })
      );
      throw err;
    }
  });

  app.post('/api/support/sessions/:uuid/handoff', deps.requireStore, async (c) => {
    const store = deps.getStore(c);
    const uuid = String(c.req.param('uuid') || '').trim();

    if (!uuid || uuid.length > 64) {
      return c.json({ error: 'Geçersiz görüşme kimliği.' }, 400);
    }

    const conv = await store.getSupportConversationByUuid(uuid);
    if (!conv) {
      return c.json({ error: 'Destek görüşmesi bulunamadı.' }, 404);
    }

    const authCheck = authorizeConversationOwner(c, conv);
    if (!authCheck.ok) {
      return c.json({ error: authCheck.error }, authCheck.status);
    }

    if (conv.status === 'closed' || conv.mode === 'closed') {
      return c.json({ error: 'Kapatılmış bir görüşme canlı desteğe aktarılamaz.' }, 409);
    }

    if (conv.mode === 'human') {
      return c.json({
        conversation: sanitizeConversationForUser(conv),
        message: 'Görüşmenizde zaten bir yönetici aktif.',
      });
    }

    if (conv.mode === 'waiting_admin') {
      return c.json({
        conversation: sanitizeConversationForUser(conv),
        message: 'Canlı destek talebiniz zaten oluşturuldu, yönetici bekleniyor.',
      });
    }

    const body = await deps.readBody(c);
    const reason =
      String(body.reason || '')
        .replace(/\r\n/g, ' ')
        .trim()
        .slice(0, MAX_HANDOFF_REASON_LENGTH) || 'Kullanıcı canlı desteğe bağlanmak istedi.';

    const history = await store.listSupportMessages(conv.id, { limit: 30 });
    const aiSummary = buildFallbackSummary(history, reason);

    await store.updateSupportConversation(conv.id, {
      mode: 'waiting_admin',
      handoffReason: reason,
      aiSummary,
    });

    const sysResult = await store.addSupportMessage({
      conversationId: conv.id,
      senderType: 'system',
      senderLabel: 'Sistem',
      content:
        'Canlı destek talebiniz alındı. Müsait bir yönetici görüşmeye katıldığında buradan yanıt verecektir.',
      metadata: { handoff: true, reason },
    });

    await store.markSupportConversationRead(conv.id, 'user');
    const updatedConv = { ...sysResult.conversation, unread_for_user: 0 };

    return c.json({
      conversation: sanitizeConversationForUser(updatedConv),
      systemMessage: sanitizeMessage(sysResult.message),
      message: 'Canlı destek talebiniz oluşturuldu.',
    });
  });

  app.post('/api/support/sessions/:uuid/close', deps.requireStore, async (c) => {
    const store = deps.getStore(c);
    const user = c.get('user');
    const uuid = String(c.req.param('uuid') || '').trim();

    if (!uuid || uuid.length > 64) {
      return c.json({ error: 'Geçersiz görüşme kimliği.' }, 400);
    }

    const conv = await store.getSupportConversationByUuid(uuid);
    if (!conv) {
      return c.json({ error: 'Destek görüşmesi bulunamadı.' }, 404);
    }

    const authCheck = authorizeConversationOwner(c, conv);
    if (!authCheck.ok) {
      return c.json({ error: authCheck.error }, authCheck.status);
    }

    if (conv.status === 'closed' || conv.mode === 'closed') {
      return c.json({
        conversation: sanitizeConversationForUser(conv),
        message: 'Görüşme zaten kapatılmış.',
      });
    }

    const closedAt = new Date().toISOString();
    await store.updateSupportConversation(conv.id, {
      mode: 'closed',
      status: 'closed',
      closedAt,
      closedBy: user?.id ?? null,
    });

    const sysResult = await store.addSupportMessage({
      conversationId: conv.id,
      senderType: 'system',
      senderLabel: 'Sistem',
      content: 'Görüşme ziyaretçi tarafından kapatıldı.',
      metadata: { closedBy: 'user' },
    });

    await store.markSupportConversationRead(conv.id, 'user');
    const finalConv = { ...sysResult.conversation, unread_for_user: 0 };

    return c.json({
      conversation: sanitizeConversationForUser(finalConv),
      systemMessage: sanitizeMessage(sysResult.message),
      message: 'Görüşme kapatıldı.',
    });
  });

  // -------------------- ADMIN SUPPORT ROUTES --------------------

  app.get(
    '/api/admin/support/overview',
    deps.requireStore,
    deps.requireAuth,
    deps.requireAdmin,
    async (c) => {
      const overview = await deps.getStore(c).getAdminSupportOverview();
      c.header('Cache-Control', 'no-store');
      return c.json({ overview });
    }
  );

  app.get(
    '/api/admin/support/conversations',
    deps.requireStore,
    deps.requireAuth,
    deps.requireAdmin,
    async (c) => {
      const rawStatus = String(c.req.query('status') || 'all');
      const rawMode = String(c.req.query('mode') || 'all');
      const rawLimit = Number(c.req.query('limit') || 100);

      const status: SupportConversationStatus | 'all' =
        rawStatus === 'open' || rawStatus === 'closed' ? rawStatus : 'all';
      const mode: SupportConversationMode | 'all' =
        rawMode === 'ai' ||
        rawMode === 'waiting_admin' ||
        rawMode === 'human' ||
        rawMode === 'closed'
          ? rawMode
          : 'all';
      const limit = Number.isFinite(rawLimit) ? Math.min(Math.max(rawLimit, 1), 200) : 100;

      const conversations = await deps
        .getStore(c)
        .listAdminSupportConversations({ status, mode, limit });

      c.header('Cache-Control', 'no-store');
      return c.json({
        conversations: conversations.map(sanitizeConversationForAdmin),
      });
    }
  );

  app.get(
    '/api/admin/support/conversations/:id/messages',
    deps.requireStore,
    deps.requireAuth,
    deps.requireAdmin,
    async (c) => {
      const convId = Number(c.req.param('id'));
      if (!Number.isInteger(convId) || convId <= 0) {
        return c.json({ error: 'Geçersiz görüşme kimliği.' }, 400);
      }

      const store = deps.getStore(c);
      const conv = await store.getSupportConversationById(convId);
      if (!conv) {
        return c.json({ error: 'Destek görüşmesi bulunamadı.' }, 404);
      }

      const rawAfterId = Number(c.req.query('afterId') || 0);
      const afterId = Number.isInteger(rawAfterId) && rawAfterId > 0 ? rawAfterId : undefined;
      const messages = await store.listSupportMessages(conv.id, { afterId, limit: 300 });

      let activeConv = conv;
      if (activeConv.unread_for_admin > 0) {
        await store.markSupportConversationRead(activeConv.id, 'admin');
        activeConv = { ...activeConv, unread_for_admin: 0 };
      }

      c.header('Cache-Control', 'no-store');
      return c.json({
        conversation: sanitizeConversationForAdmin(activeConv),
        messages: messages.map(sanitizeMessage),
      });
    }
  );

  app.post(
    '/api/admin/support/conversations/:id/join',
    deps.requireStore,
    deps.requireAuth,
    deps.requireAdmin,
    async (c) => {
      const convId = Number(c.req.param('id'));
      if (!Number.isInteger(convId) || convId <= 0) {
        return c.json({ error: 'Geçersiz görüşme kimliği.' }, 400);
      }

      const store = deps.getStore(c);
      const admin = c.get('user')!;
      const conv = await store.getSupportConversationById(convId);
      if (!conv) {
        return c.json({ error: 'Destek görüşmesi bulunamadı.' }, 404);
      }

      if (conv.status === 'closed' || conv.mode === 'closed') {
        return c.json({ error: 'Kapatılmış bir görüşmeye yönetici katılamaz.' }, 409);
      }

      const wasHuman = conv.mode === 'human';
      const adminLabel = admin.username || admin.full_name || 'Yönetici';

      let updatedConv = await store.updateSupportConversation(conv.id, {
        mode: 'human',
        assignedAdminId: admin.id,
      });

      let systemMessage: SupportMessageRecord | null = null;
      if (!wasHuman) {
        const sysRes = await store.addSupportMessage({
          conversationId: conv.id,
          senderType: 'system',
          senderUserId: admin.id,
          senderLabel: 'Sistem',
          content: `${adminLabel} canlı desteğe katıldı. Artık doğrudan yöneticiyle yazışabilirsiniz.`,
          metadata: { adminJoined: true },
        });
        updatedConv = sysRes.conversation;
        systemMessage = sysRes.message;
      }

      await store.markSupportConversationRead(conv.id, 'admin');
      const finalConv = { ...(updatedConv ?? conv), unread_for_admin: 0 };
      const messages = await store.listSupportMessages(conv.id, { limit: 300 });

      return c.json({
        conversation: sanitizeConversationForAdmin(finalConv),
        messages: messages.map(sanitizeMessage),
        ...(systemMessage ? { systemMessage: sanitizeMessage(systemMessage) } : {}),
      });
    }
  );

  app.post(
    '/api/admin/support/conversations/:id/messages',
    deps.requireStore,
    deps.requireAuth,
    deps.requireAdmin,
    async (c) => {
      const convId = Number(c.req.param('id'));
      if (!Number.isInteger(convId) || convId <= 0) {
        return c.json({ error: 'Geçersiz görüşme kimliği.' }, 400);
      }

      const store = deps.getStore(c);
      const admin = c.get('user')!;
      const conv = await store.getSupportConversationById(convId);
      if (!conv) {
        return c.json({ error: 'Destek görüşmesi bulunamadı.' }, 404);
      }

      if (conv.status === 'closed' || conv.mode === 'closed') {
        return c.json({ error: 'Kapatılmış bir görüşmeye mesaj gönderilemez.' }, 409);
      }

      const body = await deps.readBody(c);
      const content = String(body.content ?? '')
        .replace(/\r\n/g, '\n')
        .trim();

      if (!content) {
        return c.json({ error: 'Mesaj içeriği boş olamaz.' }, 400);
      }
      if (content.length > MAX_MESSAGE_LENGTH) {
        return c.json(
          { error: `Mesaj uzunluğu en fazla ${MAX_MESSAGE_LENGTH} karakter olabilir.` },
          400
        );
      }

      if (conv.mode !== 'human') {
        await store.updateSupportConversation(conv.id, {
          mode: 'human',
          assignedAdminId: conv.assigned_admin_id ?? admin.id,
        });
      }

      const adminLabel = admin.username || admin.full_name || 'Yönetici';
      const saved = await store.addSupportMessage({
        conversationId: conv.id,
        senderType: 'admin',
        senderUserId: admin.id,
        senderLabel: adminLabel,
        content,
      });

      await store.markSupportConversationRead(conv.id, 'admin');
      const finalConv = { ...saved.conversation, unread_for_admin: 0 };

      return c.json(
        {
          conversation: sanitizeConversationForAdmin(finalConv),
          message: sanitizeMessage(saved.message),
        },
        201
      );
    }
  );

  app.post(
    '/api/admin/support/conversations/:id/close',
    deps.requireStore,
    deps.requireAuth,
    deps.requireAdmin,
    async (c) => {
      const convId = Number(c.req.param('id'));
      if (!Number.isInteger(convId) || convId <= 0) {
        return c.json({ error: 'Geçersiz görüşme kimliği.' }, 400);
      }

      const store = deps.getStore(c);
      const admin = c.get('user')!;
      const conv = await store.getSupportConversationById(convId);
      if (!conv) {
        return c.json({ error: 'Destek görüşmesi bulunamadı.' }, 404);
      }

      if (conv.status === 'closed' || conv.mode === 'closed') {
        return c.json({
          conversation: sanitizeConversationForAdmin(conv),
          message: 'Görüşme zaten kapatılmış.',
        });
      }

      const closedAt = new Date().toISOString();
      await store.updateSupportConversation(conv.id, {
        mode: 'closed',
        status: 'closed',
        closedAt,
        closedBy: admin.id,
      });

      const sysRes = await store.addSupportMessage({
        conversationId: conv.id,
        senderType: 'system',
        senderUserId: admin.id,
        senderLabel: 'Sistem',
        content: 'Görüşme yönetici tarafından sonlandırıldı.',
        metadata: { closedBy: 'admin' },
      });

      await store.markSupportConversationRead(conv.id, 'admin');
      const finalConv = { ...sysRes.conversation, unread_for_admin: 0 };

      return c.json({
        conversation: sanitizeConversationForAdmin(finalConv),
        systemMessage: sanitizeMessage(sysRes.message),
        message: 'Görüşme kapatıldı.',
      });
    }
  );
}
