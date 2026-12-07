import type { Context, Hono, MiddlewareHandler } from 'hono';
import type { ApiAppEnv } from '../api.ts';
import { sanitizeSafeUrl } from '../auth.ts';
import {
  classifyOpeningStatusTrt,
  computeConfidenceScoreV2,
  computeIndependentSourceCount,
  evaluateRealServerEvidence,
} from './classifier.ts';
import {
  recheckSingleCandidate,
  reclassifyExistingCandidates,
  runCronDiscoveryScan,
  startDiscoveryScan,
  stepDiscoveryScan,
} from './engine.ts';
import { computeMissingFields } from './extractor.ts';
import { sanitizeDiscoveryLogError } from './publish-helpers.ts';
import { canonicalDomainFromUrl, sanitizePlainText, validateExternalCrawlUrl } from './security.ts';
import type {
  DiscoveryApprovalStatus,
  DiscoveryCandidateStatus,
  DiscoveryScanType,
  DiscoverySourceType,
  DiscoveryStore,
} from './types.ts';

export interface DiscoveryRouteDeps {
  requireStore: MiddlewareHandler<ApiAppEnv>;
  requireAuth: MiddlewareHandler<ApiAppEnv>;
  requireAdmin: MiddlewareHandler<ApiAppEnv>;
  getDiscoveryStore: (c: Context<ApiAppEnv>) => DiscoveryStore | null;
  readBody: (c: Context<ApiAppEnv>) => Promise<Record<string, unknown>>;
}

const VALID_SOURCE_TYPES: DiscoverySourceType[] = [
  'listing_site',
  'forum',
  'rss',
  'sitemap',
  'announcement',
  'blog',
  'discord_directory',
  'search_discovery',
];

export function registerDiscoveryRoutes(
  app: Hono<ApiAppEnv>,
  deps: DiscoveryRouteDeps
): void {
  const { requireStore, requireAuth, requireAdmin, getDiscoveryStore, readBody } = deps;

  const ensureDiscoveryReady = async (c: Context<ApiAppEnv>): Promise<DiscoveryStore | Response> => {
    const dStore = getDiscoveryStore(c);
    if (!dStore) {
      return c.json({ error: 'Keşif motoru deposu yapılandırılmadı.' }, 503);
    }
    const readiness = await dStore.checkSchemaReady();
    if (!readiness.ready) {
      return c.json(
        {
          error:
            readiness.diagnostic ||
            'Keşif tabloları henüz hazır değil. supabase/migration_discovery.sql dosyasını çalıştırın.',
          migrationRequired: true,
        },
        503
      );
    }
    return dStore;
  };

  // -------------------- OVERVIEW & NOTIFICATIONS --------------------

  app.get('/api/admin/discovery/overview', requireStore, requireAuth, requireAdmin, async (c) => {
    const dStore = getDiscoveryStore(c);
    if (!dStore) {
      return c.json({
        schemaReady: false,
        diagnostic: 'Keşif deposu yapılandırılmadı.',
        stats: null,
        settings: null,
      });
    }

    const readiness = await dStore.checkSchemaReady();
    if (!readiness.ready) {
      return c.json({
        schemaReady: false,
        migrationRequired: true,
        diagnostic: readiness.diagnostic,
        stats: null,
        settings: null,
      });
    }

    const [stats, settings] = await Promise.all([dStore.getOverviewStats(), dStore.getSettings()]);
    return c.json({
      schemaReady: true,
      stats,
      settings,
    });
  });

  app.post(
    '/api/admin/discovery/notifications/read',
    requireStore,
    requireAuth,
    requireAdmin,
    async (c) => {
      const res = await ensureDiscoveryReady(c);
      if (res instanceof Response) return res;
      await res.markScanNotificationsRead();
      return c.json({ ok: true });
    }
  );

  // -------------------- CANDIDATES --------------------

  app.get('/api/admin/discovery/candidates', requireStore, requireAuth, requireAdmin, async (c) => {
    const res = await ensureDiscoveryReady(c);
    if (res instanceof Response) return res;

    const statusParam = String(c.req.query('status') || 'all').trim();
    const validStatus: Array<DiscoveryCandidateStatus | 'all'> = [
      'all',
      'new',
      'pending_approval',
      'published',
      'rejected',
    ];
    const status = validStatus.includes(statusParam as DiscoveryCandidateStatus | 'all')
      ? (statusParam as DiscoveryCandidateStatus | 'all')
      : 'all';
    const q = String(c.req.query('q') || '').trim();
    const limit = Math.min(200, Math.max(10, Number(c.req.query('limit') || 150)));

    const candidates = await res.listCandidates({ status, q, limit });
    return c.json({ candidates });
  });

  app.post(
    '/api/admin/discovery/candidates/reclassify',
    requireStore,
    requireAuth,
    requireAdmin,
    async (c) => {
      const res = await ensureDiscoveryReady(c);
      if (res instanceof Response) return res;

      const body = await readBody(c);
      const offset = Math.max(0, Number(body.offset ?? 0));
      const limit = Math.min(10, Math.max(1, Number(body.limit ?? 8)));
      const result = await reclassifyExistingCandidates(res, { offset, limit });
      return c.json(result);
    }
  );

  app.post(
    '/api/admin/discovery/candidates/bulk-action',
    requireStore,
    requireAuth,
    requireAdmin,
    async (c) => {
      const res = await ensureDiscoveryReady(c);
      if (res instanceof Response) return res;

      const body = await readBody(c);
      const action = String(body.action || '').trim();
      if (!['mark_pending', 'reject', 'publish'].includes(action)) {
        return c.json({ error: 'Geçersiz toplu işlem türü.' }, 400);
      }

      const rawIds = Array.isArray(body.ids) ? body.ids : [];
      const ids = [...new Set(rawIds.map((x) => Number(x)).filter((n) => Number.isInteger(n) && n > 0))];
      if (ids.length === 0) {
        return c.json({ error: 'En az bir aday seçmelisiniz.' }, 400);
      }
      if (ids.length > 25) {
        return c.json({ error: 'Tek seferde en fazla 25 aday üzerinde toplu işlem yapılabilir.' }, 400);
      }

      if ((action === 'publish' || action === 'reject') && body.confirmBulkAction !== true) {
        return c.json(
          {
            error: 'Toplu yayınlama veya toplu reddetme işlemi için açık onay gereklidir.',
            confirmationRequired: true,
          },
          400
        );
      }

      const adminId = c.get('user')!.id;
      const nowIso = new Date().toISOString();
      const reason =
        sanitizePlainText(String(body.reason || ''), 300) ||
        'Yönetici tarafından toplu işlemle reddedildi.';

      if (action === 'publish') {
        try {
          const bulkResult = await res.bulkPublishCandidates(ids, adminId);
          const succeeded = bulkResult.published.length;
          const skippedCount = bulkResult.skipped.length;
          const failedCount = bulkResult.failed.length;
          const parts = [`${succeeded} aday yayınlandı`];
          if (skippedCount > 0) parts.push(`${skippedCount} aday atlandı`);
          if (failedCount > 0) parts.push(`${failedCount} aday başarısız`);

          if (failedCount > 0) {
            console.error('[DiscoveryBulkAction] Kısmi toplu yayın hatası:', {
              requested: ids.length,
              succeeded,
              skippedCount,
              failed: bulkResult.failed,
            });
          }

          return c.json({
            ok: true,
            action,
            succeeded,
            published: bulkResult.published,
            skipped: bulkResult.skipped,
            failed: bulkResult.failed,
            message: `${parts.join(', ')}.`,
          });
        } catch (err) {
          const safeErr = sanitizeDiscoveryLogError(err);
          console.error('[DiscoveryBulkAction] Toplu yayın ön yükleme hatası:', {
            idsCount: ids.length,
            error: safeErr,
          });
          return c.json(
            {
              error: `Toplu yayınlama sırasında veritabanı hatası: ${safeErr}`,
            },
            500
          );
        }
      }

      let succeeded = 0;
      const skipped: Array<{ id: number; serverName?: string; reason: string }> = [];
      const failed: Array<{ id: number; serverName?: string; reason: string }> = [];

      let candMap = new Map<number, Awaited<ReturnType<DiscoveryStore['getCandidateWithSources']>>>();
      try {
        const preloaded = await res.getCandidatesByIds(ids);
        candMap = new Map(preloaded.map((item) => [item.id, item]));
      } catch (err) {
        const safeErr = sanitizeDiscoveryLogError(err);
        console.error('[DiscoveryBulkAction] Adaylar yüklenemedi:', {
          action,
          idsCount: ids.length,
          error: safeErr,
        });
        return c.json(
          { error: `Seçili adaylar yüklenirken veritabanı hatası oluştu: ${safeErr}` },
          500
        );
      }

      for (const id of ids) {
        const cand = candMap.get(id);
        if (!cand) {
          skipped.push({ id, reason: 'Aday bulunamadı.' });
          continue;
        }
        try {
          if (action === 'mark_pending') {
            if (cand.status === 'published') {
              skipped.push({
                id,
                serverName: cand.server_name,
                reason: 'Yayındaki aday beklemeye alınamaz.',
              });
              continue;
            }
            await res.updateCandidate(id, { status: 'pending_approval' });
            succeeded += 1;
          } else if (action === 'reject') {
            if (cand.status === 'published') {
              skipped.push({
                id,
                serverName: cand.server_name,
                reason: 'Yayındaki aday reddedilemez.',
              });
              continue;
            }
            await res.updateCandidate(id, {
              status: 'rejected',
              rejection_reason: reason,
              rejected_count: cand.rejected_count + 1,
              last_rejected_at: nowIso,
              reviewed_by: adminId,
              reviewed_at: nowIso,
            });
            succeeded += 1;
          }
        } catch (err) {
          const safeErr = sanitizeDiscoveryLogError(err);
          console.error('[DiscoveryBulkAction] Aday güncelleme hatası:', {
            action,
            candidateId: id,
            serverName: cand.server_name,
            error: safeErr,
          });
          failed.push({
            id,
            serverName: cand.server_name,
            reason: safeErr,
          });
        }
      }

      const parts = [`${succeeded} aday işlendi`];
      if (skipped.length > 0) parts.push(`${skipped.length} aday atlandı`);
      if (failed.length > 0) parts.push(`${failed.length} aday başarısız`);

      return c.json({
        ok: true,
        action,
        succeeded,
        skipped,
        failed,
        message: `${parts.join(', ')}.`,
      });
    }
  );

  app.get('/api/admin/discovery/candidates/:id', requireStore, requireAuth, requireAdmin, async (c) => {
    const res = await ensureDiscoveryReady(c);
    if (res instanceof Response) return res;

    const id = Number(c.req.param('id'));
    if (!Number.isInteger(id) || id <= 0) {
      return c.json({ error: 'Geçersiz aday kimliği.' }, 400);
    }

    const candidate = await res.getCandidateWithSources(id);
    if (!candidate) {
      return c.json({ error: 'Keşif adayı bulunamadı.' }, 404);
    }
    return c.json({ candidate });
  });

  app.patch('/api/admin/discovery/candidates/:id', requireStore, requireAuth, requireAdmin, async (c) => {
    const res = await ensureDiscoveryReady(c);
    if (res instanceof Response) return res;

    const id = Number(c.req.param('id'));
    if (!Number.isInteger(id) || id <= 0) {
      return c.json({ error: 'Geçersiz aday kimliği.' }, 400);
    }

    const existing = await res.getCandidateWithSources(id);
    if (!existing) {
      return c.json({ error: 'Keşif adayı bulunamadı.' }, 404);
    }

    const body = await readBody(c);
    const serverName =
      body.server_name !== undefined ? sanitizePlainText(String(body.server_name), 100) : existing.server_name;
    if (serverName.length < 2) {
      return c.json({ error: 'Sunucu adı en az 2 karakter olmalıdır.' }, 400);
    }

    let websiteUrl = existing.website_url;
    if (body.website_url !== undefined) {
      const raw = String(body.website_url || '').trim();
      if (!raw) {
        websiteUrl = null;
      } else {
        const check = validateExternalCrawlUrl(raw);
        if (!check.ok) return c.json({ error: `Web sitesi geçersiz: ${check.reason}` }, 400);
        websiteUrl = check.url.toString();
      }
    }

    let discordUrl = existing.discord_url;
    if (body.discord_url !== undefined) {
      const raw = String(body.discord_url || '').trim();
      discordUrl = raw ? sanitizeSafeUrl(raw) : null;
      if (raw && !discordUrl) {
        return c.json({ error: 'Discord bağlantısı geçerli bir http/https adresi olmalıdır.' }, 400);
      }
    }

    let logoUrl = existing.logo_url;
    if (body.logo_url !== undefined) {
      const raw = String(body.logo_url || '').trim();
      logoUrl = raw ? sanitizeSafeUrl(raw, true) : null;
    }

    const openingDate =
      body.opening_date !== undefined
        ? String(body.opening_date || '').trim() || null
        : existing.opening_date;
    const openingTime =
      body.opening_time !== undefined
        ? String(body.opening_time || '').trim() || null
        : existing.opening_time;
    const maxLevel =
      body.max_level !== undefined
        ? sanitizePlainText(String(body.max_level || ''), 40) || null
        : existing.max_level;
    const description =
      body.description !== undefined
        ? sanitizePlainText(String(body.description || ''), 1200) || null
        : existing.description;

    const serverTags = Array.isArray(body.server_tags)
      ? body.server_tags.map((t) => sanitizePlainText(String(t), 30)).filter(Boolean)
      : existing.server_tags;
    const serverType =
      body.server_type !== undefined
        ? sanitizePlainText(String(body.server_type || ''), 40) || serverTags[0] || existing.server_type
        : serverTags[0] || existing.server_type;

    let nextStatus = existing.status;
    if (body.status === 'new' || body.status === 'pending_approval') {
      if (existing.status !== 'published') {
        nextStatus = body.status;
      }
    }

    const missingFields = computeMissingFields({
      website_url: websiteUrl,
      discord_url: discordUrl,
      opening_date: openingDate,
      max_level: maxLevel,
      description,
      logo_url: logoUrl,
    });

    const nextConflicts =
      Array.isArray(body.clear_conflicts) || body.clear_conflicts === true ? [] : existing.conflicts;

    const evidence = evaluateRealServerEvidence({
      server_name: serverName,
      website_url: websiteUrl,
      promotion_url: existing.promotion_url,
      discord_url: discordUrl,
      opening_date: openingDate,
      max_level: maxLevel,
      server_tags: serverTags,
      description,
      has_registration_or_download: existing.evidence_flags.includes('registration_or_launch_signals'),
    });

    const independentSourceCount = computeIndependentSourceCount(
      existing.sources,
      existing.source_count
    );
    const openingStatus = classifyOpeningStatusTrt({
      opening_date: openingDate,
      opening_time: openingTime,
      conflicts: nextConflicts,
    });
    const { score, confidenceTier, verificationStatus } = computeConfidenceScoreV2({
      sourceReliability: 75,
      serverName,
      websiteUrl,
      websiteReachable: existing.verification_status === 'verified',
      promotionUrl: existing.promotion_url,
      openingDate,
      openingDateConfirmed: Boolean(openingDate),
      discordUrl,
      maxLevel,
      serverTags,
      independentSourceCount,
      conflictsCount: nextConflicts.length,
      duplicateRiskCount: existing.duplicate_warnings.length,
      isRealServer: evidence.is_real_server,
      hasRegistrationOrDownload: evidence.evidence_flags.includes('registration_or_launch_signals'),
    });

    const updated = await res.updateCandidate(id, {
      server_name: serverName,
      website_url: websiteUrl,
      canonical_domain: canonicalDomainFromUrl(websiteUrl) || existing.canonical_domain,
      discord_url: discordUrl,
      opening_date: openingDate,
      opening_time: openingTime,
      opening_date_confirmed: openingDate ? existing.opening_date_confirmed || true : false,
      max_level: maxLevel,
      description,
      logo_url: logoUrl,
      server_tags: serverTags,
      server_type: serverType,
      status: nextStatus,
      missing_fields: missingFields,
      conflicts: nextConflicts,
      confidence_score: score,
      confidence_tier: confidenceTier,
      verification_status: verificationStatus,
      is_real_server: evidence.is_real_server,
      candidate_kind: evidence.candidate_kind,
      non_server_reason: evidence.non_server_reason,
      opening_status: openingStatus,
      evidence_flags: evidence.evidence_flags,
      independent_source_count: independentSourceCount,
    });

    return c.json({ candidate: updated });
  });

  app.post('/api/admin/discovery/candidates/:id/merge', requireStore, requireAuth, requireAdmin, async (c) => {
    const res = await ensureDiscoveryReady(c);
    if (res instanceof Response) return res;

    const id = Number(c.req.param('id'));
    if (!Number.isInteger(id) || id <= 0) {
      return c.json({ error: 'Geçersiz aday kimliği.' }, 400);
    }

    const body = await readBody(c);
    const duplicateIds = Array.isArray(body.duplicateIds)
      ? body.duplicateIds.map((x) => Number(x)).filter((n) => Number.isInteger(n) && n > 0 && n !== id)
      : [];

    if (duplicateIds.length === 0) {
      return c.json({ error: 'Birleştirilecek en az bir mükerrer aday seçilmelidir.' }, 400);
    }

    try {
      const merged = await res.mergeCandidates(id, duplicateIds, c.get('user')!.id);
      return c.json({
        message: `${duplicateIds.length} mükerrer kayıt #${id} (${merged.server_name}) altında birleştirildi.`,
        candidate: merged,
      });
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : 'Birleştirme başarısız.' }, 400);
    }
  });

  app.post('/api/admin/discovery/candidates/:id/recheck', requireStore, requireAuth, requireAdmin, async (c) => {
    const res = await ensureDiscoveryReady(c);
    if (res instanceof Response) return res;

    const id = Number(c.req.param('id'));
    if (!Number.isInteger(id) || id <= 0) {
      return c.json({ error: 'Geçersiz aday kimliği.' }, 400);
    }

    try {
      const outcome = await recheckSingleCandidate(res, id);
      return c.json(outcome);
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : 'Yeniden doğrulama başarısız.' }, 404);
    }
  });

  app.post('/api/admin/discovery/candidates/:id/approve', requireStore, requireAuth, requireAdmin, async (c) => {
    const res = await ensureDiscoveryReady(c);
    if (res instanceof Response) return res;

    const id = Number(c.req.param('id'));
    if (!Number.isInteger(id) || id <= 0) {
      return c.json({ error: 'Geçersiz aday kimliği.' }, 400);
    }

    const existing = await res.getCandidateWithSources(id);
    if (!existing) {
      return c.json({ error: 'Keşif adayı bulunamadı.' }, 404);
    }

    if (existing.status === 'published' && existing.published_server_id) {
      return c.json(
        {
          error: 'Bu keşif adayı zaten yayına alınmış (çift yayın engellendi).',
          publishedServerId: existing.published_server_id,
          slug: existing.published_server_slug,
        },
        409
      );
    }

    const body = await readBody(c);
    const overrides: Parameters<DiscoveryStore['publishCandidateToServers']>[2] = {};
    if (body.server_name) overrides.server_name = sanitizePlainText(String(body.server_name), 100);
    if (body.server_type) overrides.server_type = sanitizePlainText(String(body.server_type), 40);
    if (body.max_level) overrides.max_level = sanitizePlainText(String(body.max_level), 40);
    if (body.opening_date) overrides.opening_date = String(body.opening_date).trim();
    if (body.description) overrides.description = sanitizePlainText(String(body.description), 1500);
    if (body.website_url) {
      const safeWeb = sanitizeSafeUrl(String(body.website_url));
      if (!safeWeb) return c.json({ error: 'Web sitesi geçerli bir http/https adresi olmalıdır.' }, 400);
      overrides.website_url = safeWeb;
    }
    if (body.discord_url) {
      const safeDiscord = sanitizeSafeUrl(String(body.discord_url));
      if (!safeDiscord) return c.json({ error: 'Discord bağlantısı geçersiz.' }, 400);
      overrides.discord_url = safeDiscord;
    }
    if (body.logo_url) {
      const safeLogo = sanitizeSafeUrl(String(body.logo_url), true);
      if (safeLogo) overrides.logo_url = safeLogo;
    }
    if (body.status === 'online' || body.status === 'upcoming' || body.status === 'closed') {
      overrides.status = body.status;
    }
    if (body.is_featured !== undefined) {
      overrides.is_featured = Boolean(body.is_featured);
    }

    try {
      const published = await res.publishCandidateToServers(id, c.get('user')!.id, overrides);
      if (published.alreadyPublished) {
        return c.json(
          {
            error: published.duplicateOfName
              ? `Bu sunucu zaten yayındaki "${published.duplicateOfName}" kaydıyla eşleşiyor (çift yayın engellendi).`
              : 'Bu keşif adayı zaten yayında bulunuyor.',
            publishedServerId: published.serverId,
            slug: published.slug,
          },
          409
        );
      }
      return c.json({
        message: 'Keşfedilen sunucu onaylandı ve ServerRadar vitrininde yayına alındı.',
        serverId: published.serverId,
        slug: published.slug,
      });
    } catch (err) {
      const safeErr = sanitizeDiscoveryLogError(err);
      console.error('[DiscoverySinglePublish] Hata:', { candidateId: id, error: safeErr });
      return c.json({ error: err instanceof Error ? err.message : 'Sunucu yayına alınamadı.' }, 400);
    }
  });

  app.post('/api/admin/discovery/candidates/:id/reject', requireStore, requireAuth, requireAdmin, async (c) => {
    const res = await ensureDiscoveryReady(c);
    if (res instanceof Response) return res;

    const id = Number(c.req.param('id'));
    if (!Number.isInteger(id) || id <= 0) {
      return c.json({ error: 'Geçersiz aday kimliği.' }, 400);
    }

    const existing = await res.getCandidateWithSources(id);
    if (!existing) {
      return c.json({ error: 'Keşif adayı bulunamadı.' }, 404);
    }
    if (existing.status === 'published') {
      return c.json({ error: 'Yayına alınmış bir aday reddedilemez.' }, 400);
    }

    const body = await readBody(c);
    const reason = sanitizePlainText(String(body.reason || ''), 300) || 'Yönetici tarafından reddedildi.';
    const nowIso = new Date().toISOString();

    const updated = await res.updateCandidate(id, {
      status: 'rejected',
      rejection_reason: reason,
      rejected_count: existing.rejected_count + 1,
      last_rejected_at: nowIso,
      reviewed_by: c.get('user')!.id,
      reviewed_at: nowIso,
    });

    return c.json({
      message: 'Aday reddedildi ve tekrar keşif kuyruğuna düşmemesi için işaretlendi.',
      candidate: updated,
    });
  });

  // -------------------- SOURCES --------------------

  app.get('/api/admin/discovery/sources', requireStore, requireAuth, requireAdmin, async (c) => {
    const res = await ensureDiscoveryReady(c);
    if (res instanceof Response) return res;
    const sources = await res.listSources();
    return c.json({ sources });
  });

  app.post('/api/admin/discovery/sources', requireStore, requireAuth, requireAdmin, async (c) => {
    const res = await ensureDiscoveryReady(c);
    if (res instanceof Response) return res;

    const body = await readBody(c);
    const name = sanitizePlainText(String(body.name || ''), 100);
    const rawUrl = String(body.base_url || '').trim();
    const sourceType = VALID_SOURCE_TYPES.includes(body.source_type as DiscoverySourceType)
      ? (body.source_type as DiscoverySourceType)
      : 'listing_site';

    if (name.length < 2) {
      return c.json({ error: 'Kaynak adı en az 2 karakter olmalıdır.' }, 400);
    }

    const urlCheck = validateExternalCrawlUrl(rawUrl);
    if (!urlCheck.ok) {
      return c.json({ error: urlCheck.reason }, 400);
    }

    const reliability = Math.min(100, Math.max(10, Number(body.reliability_score ?? 75)));
    const intervalHours = Math.min(168, Math.max(1, Number(body.crawl_interval_hours ?? 24)));
    const notes = body.notes ? sanitizePlainText(String(body.notes), 400) : null;

    const created = await res.createSource({
      name,
      base_url: urlCheck.url.toString(),
      source_type: sourceType,
      is_active: body.is_active !== false,
      requires_approval: false,
      approval_status: 'approved',
      reliability_score: reliability,
      crawl_interval_hours: intervalHours,
      notes,
    });

    if (!created.created) {
      return c.json({ error: 'Bu URL zaten keşif kaynaklarında kayıtlı.', source: created.source }, 409);
    }

    return c.json({ source: created.source }, 201);
  });

  app.patch('/api/admin/discovery/sources/:id', requireStore, requireAuth, requireAdmin, async (c) => {
    const res = await ensureDiscoveryReady(c);
    if (res instanceof Response) return res;

    const id = Number(c.req.param('id'));
    if (!Number.isInteger(id) || id <= 0) {
      return c.json({ error: 'Geçersiz kaynak kimliği.' }, 400);
    }

    const body = await readBody(c);
    const patch: Parameters<DiscoveryStore['updateSource']>[1] = {};

    if (body.name !== undefined) {
      const cleanName = sanitizePlainText(String(body.name), 100);
      if (cleanName.length < 2) return c.json({ error: 'Kaynak adı en az 2 karakter olmalıdır.' }, 400);
      patch.name = cleanName;
    }

    if (body.base_url !== undefined) {
      const check = validateExternalCrawlUrl(String(body.base_url || ''));
      if (!check.ok) return c.json({ error: check.reason }, 400);
      patch.base_url = check.url.toString();
    }

    if (body.source_type !== undefined && VALID_SOURCE_TYPES.includes(body.source_type as DiscoverySourceType)) {
      patch.source_type = body.source_type as DiscoverySourceType;
    }

    if (body.is_active !== undefined) patch.is_active = Boolean(body.is_active);
    if (body.reliability_score !== undefined) {
      patch.reliability_score = Math.min(100, Math.max(10, Number(body.reliability_score)));
    }
    if (body.crawl_interval_hours !== undefined) {
      patch.crawl_interval_hours = Math.min(168, Math.max(1, Number(body.crawl_interval_hours)));
    }
    if (body.notes !== undefined) {
      patch.notes = body.notes ? sanitizePlainText(String(body.notes), 400) : null;
    }

    if (
      body.approval_status === 'approved' ||
      body.approval_status === 'rejected' ||
      body.approval_status === 'pending'
    ) {
      patch.approval_status = body.approval_status as DiscoveryApprovalStatus;
      if (body.approval_status === 'approved') {
        patch.requires_approval = false;
        if (body.is_active === undefined) patch.is_active = true;
      } else if (body.approval_status === 'rejected') {
        patch.is_active = false;
      }
    }

    const updated = await res.updateSource(id, patch);
    if (!updated) {
      return c.json({ error: 'Kaynak bulunamadı.' }, 404);
    }
    return c.json({ source: updated });
  });

  app.delete('/api/admin/discovery/sources/:id', requireStore, requireAuth, requireAdmin, async (c) => {
    const res = await ensureDiscoveryReady(c);
    if (res instanceof Response) return res;

    const id = Number(c.req.param('id'));
    if (!Number.isInteger(id) || id <= 0) {
      return c.json({ error: 'Geçersiz kaynak kimliği.' }, 400);
    }

    const deleted = await res.deleteSource(id);
    if (!deleted) {
      return c.json({ error: 'Kaynak bulunamadı.' }, 404);
    }
    return c.json({
      deleted: true,
      message: 'Kaynak silindi; bu kaynaktan daha önce keşfedilen adaylar ve tarama geçmişi korundu.',
    });
  });

  // -------------------- SCANS & LOGS --------------------

  app.get('/api/admin/discovery/scans', requireStore, requireAuth, requireAdmin, async (c) => {
    const res = await ensureDiscoveryReady(c);
    if (res instanceof Response) return res;
    const scans = await res.listScans(30);
    return c.json({ scans });
  });

  app.get('/api/admin/discovery/scans/:id/logs', requireStore, requireAuth, requireAdmin, async (c) => {
    const res = await ensureDiscoveryReady(c);
    if (res instanceof Response) return res;

    const scanId = Number(c.req.param('id'));
    if (!Number.isInteger(scanId) || scanId <= 0) {
      return c.json({ error: 'Geçersiz tarama kimliği.' }, 400);
    }
    const logs = await res.listScanLogs(scanId, 120);
    return c.json({ logs });
  });

  app.post('/api/admin/discovery/scans', requireStore, requireAuth, requireAdmin, async (c) => {
    const dStore = getDiscoveryStore(c);
    if (!dStore) {
      return c.json({ error: 'Keşif motoru deposu yapılandırılmadı.' }, 503);
    }

    const body = await readBody(c);
    const allowedTypes: DiscoveryScanType[] = ['manual', 'source', 'retry_failed', 'search', 'resume'];
    const scanType = allowedTypes.includes(body.scan_type as DiscoveryScanType)
      ? (body.scan_type as DiscoveryScanType)
      : 'manual';

    const targetSourceId =
      body.target_source_id != null && Number.isInteger(Number(body.target_source_id))
        ? Number(body.target_source_id)
        : undefined;
    const resumeScanId =
      body.resume_scan_id != null && Number.isInteger(Number(body.resume_scan_id))
        ? Number(body.resume_scan_id)
        : undefined;

    try {
      const outcome = await startDiscoveryScan(dStore, {
        scanType,
        triggerSource: `admin:${c.get('user')!.username}`,
        targetSourceId,
        resumeScanId,
        initialSpentSubrequests: 1,
      });
      if (outcome.conflict) {
        return c.json(outcome, 409);
      }
      return c.json(outcome, 201);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Tarama başlatılamadı.';
      const isMissingTable = /42P01|PGRST205|does not exist/i.test(msg);
      return c.json(
        {
          error: isMissingTable
            ? 'Keşif tabloları henüz hazır değil. supabase/migration_discovery.sql dosyasını çalıştırın.'
            : msg,
          migrationRequired: isMissingTable || undefined,
        },
        isMissingTable ? 503 : 400
      );
    }
  });

  app.post('/api/admin/discovery/scans/:id/step', requireStore, requireAuth, requireAdmin, async (c) => {
    const dStore = getDiscoveryStore(c);
    if (!dStore) {
      return c.json({ error: 'Keşif motoru deposu yapılandırılmadı.' }, 503);
    }

    const scanId = Number(c.req.param('id'));
    if (!Number.isInteger(scanId) || scanId <= 0) {
      return c.json({ error: 'Geçersiz tarama kimliği.' }, 400);
    }

    try {
      const outcome = await stepDiscoveryScan(dStore, scanId);
      if (outcome.conflict) {
        return c.json(outcome, 409);
      }
      return c.json(outcome);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Tarama adımı çalıştırılamadı.';
      const isMissingTable = /42P01|PGRST205|does not exist/i.test(msg);
      return c.json(
        {
          error: isMissingTable
            ? 'Keşif tabloları henüz hazır değil. supabase/migration_discovery.sql dosyasını çalıştırın.'
            : msg,
        },
        isMissingTable ? 503 : 400
      );
    }
  });

  app.post('/api/admin/discovery/scans/:id/pause', requireStore, requireAuth, requireAdmin, async (c) => {
    const dStore = getDiscoveryStore(c);
    if (!dStore) {
      return c.json({ error: 'Keşif motoru deposu yapılandırılmadı.' }, 503);
    }

    const scanId = Number(c.req.param('id'));
    if (!Number.isInteger(scanId) || scanId <= 0) {
      return c.json({ error: 'Geçersiz tarama kimliği.' }, 400);
    }

    const existing = await dStore.getScanById(scanId);
    if (!existing) {
      return c.json({ error: 'Tarama kaydı bulunamadı.' }, 404);
    }

    if (existing.status === 'completed') {
      return c.json({ scan: existing, message: 'Tarama zaten tamamlanmış.' });
    }

    if (existing.status === 'paused') {
      return c.json({ scan: existing, message: 'Tarama zaten güvenli duraklatılmış durumda.' });
    }

    const qLen = existing.cursor_state.queue.length;
    const pLen = existing.cursor_state.pending_signals?.length || 0;
    const summary = `Tarama güvenli şekilde duraklatıldı (${existing.pages_checked} sayfa işlendi; kuyrukta ${qLen} sayfa, ${pLen} aday sinyali bekliyor).`;
    const updated = await dStore.updateScan(scanId, {
      status: 'paused',
      summary,
      notification_read: true,
    });

    return c.json({
      scan: updated || existing,
      message: summary,
    });
  });

  // -------------------- SETTINGS & CRON --------------------

  app.get('/api/admin/discovery/settings', requireStore, requireAuth, requireAdmin, async (c) => {
    const res = await ensureDiscoveryReady(c);
    if (res instanceof Response) return res;
    const settings = await res.getSettings();
    return c.json({ settings });
  });

  app.put('/api/admin/discovery/settings', requireStore, requireAuth, requireAdmin, async (c) => {
    const res = await ensureDiscoveryReady(c);
    if (res instanceof Response) return res;

    const body = await readBody(c);
    const patch: Record<string, unknown> = {};

    if (body.cron_enabled !== undefined) patch.cron_enabled = Boolean(body.cron_enabled);
    if (body.discover_new_sources !== undefined) {
      patch.discover_new_sources = Boolean(body.discover_new_sources);
    }
    if (body.max_sources_per_scan !== undefined) {
      patch.max_sources_per_scan = Math.min(20, Math.max(1, Number(body.max_sources_per_scan)));
    }
    if (body.max_pages_per_source !== undefined) {
      patch.max_pages_per_source = Math.min(20, Math.max(1, Number(body.max_pages_per_source)));
    }
    if (body.max_pages_per_chunk !== undefined) {
      patch.max_pages_per_chunk = Math.min(3, Math.max(1, Number(body.max_pages_per_chunk)));
    }
    if (body.request_timeout_ms !== undefined) {
      patch.request_timeout_ms = Math.min(10000, Math.max(2000, Number(body.request_timeout_ms)));
    }
    if (body.per_domain_delay_ms !== undefined) {
      patch.per_domain_delay_ms = Math.min(2000, Math.max(0, Number(body.per_domain_delay_ms)));
    }
    if (Array.isArray(body.search_patterns)) {
      patch.search_patterns = body.search_patterns
        .map((p) => sanitizePlainText(String(p), 120))
        .filter(Boolean)
        .slice(0, 10);
    }

    const updated = await res.updateSettings(patch);
    return c.json({ settings: updated });
  });

  app.post('/api/admin/discovery/cron/trigger', requireStore, requireAuth, requireAdmin, async (c) => {
    const res = await ensureDiscoveryReady(c);
    if (res instanceof Response) return res;
    const outcome = await runCronDiscoveryScan(res);
    return c.json(outcome);
  });
}
