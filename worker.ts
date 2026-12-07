import type { ExecutionContext } from 'hono';
import { createApiApp } from './server/api.ts';
import { isAutoMetricsEnabled } from './server/auto-metrics.ts';
import { resolveSessionSecret } from './server/auth.ts';
import { runCronDiscoveryScan } from './server/discovery/engine.ts';
import { createSupabaseDiscoveryStore } from './server/discovery/repo-supabase.ts';
import { injectSeoIntoHtml, resolveRouteSeoForHtml } from './server/seo-html.ts';
import {
  createR2MediaStorage,
  createSupabaseMediaStorage,
  type R2BucketLike,
} from './server/storage-supabase.ts';
import { createSupabaseStore } from './server/store-supabase.ts';
import { isSupabaseConfigured, type SupabaseRuntimeEnv } from './server/supabase.ts';

export interface WorkerEnv extends SupabaseRuntimeEnv {
  ASSETS: {
    fetch(request: Request): Promise<Response>;
  };
  AD_BANNERS_BUCKET?: R2BucketLike;
  SESSION_SECRET?: string;
  ADMIN_PASSCODE?: string;
  AUTO_METRICS_ENABLED?: string;
  GROQ_API_KEY?: string;
  NODE_ENV?: string;
}

interface ScheduledControllerLike {
  cron: string;
  scheduledTime: number;
}

function readEnvValue(env: WorkerEnv | undefined, key: keyof WorkerEnv): string | undefined {
  const fromBinding = env?.[key];
  if (typeof fromBinding === 'string' && fromBinding.trim()) {
    return fromBinding.trim();
  }
  const procEnv = (
    globalThis as { process?: { env?: Record<string, string | undefined> } }
  ).process?.env;
  const fromProcess = procEnv?.[key as string];
  if (typeof fromProcess === 'string' && fromProcess.trim()) {
    return fromProcess.trim();
  }
  return undefined;
}

function resolveSupabaseEnv(env: WorkerEnv | undefined): SupabaseRuntimeEnv {
  return {
    SUPABASE_URL: readEnvValue(env, 'SUPABASE_URL'),
    SUPABASE_SECRET_KEY: readEnvValue(env, 'SUPABASE_SECRET_KEY'),
  };
}

const STATIC_EXTENSION_RE = /\.[a-z0-9]{1,8}$/i;

function shouldInjectSeoHtml(request: Request, pathname: string): boolean {
  if (request.method !== 'GET' && request.method !== 'HEAD') return false;
  if (
    pathname === '/api' ||
    pathname.startsWith('/api/') ||
    pathname.startsWith('/assets/') ||
    pathname.startsWith('/src/')
  ) {
    return false;
  }
  if (STATIC_EXTENSION_RE.test(pathname)) return false;
  return true;
}

let hasLoggedMissingGroqKey = false;

const apiApp = createApiApp((c) => {
  const env = (c.env || {}) as WorkerEnv;
  const supabaseEnv = resolveSupabaseEnv(env);
  const configured = isSupabaseConfigured(supabaseEnv);
  const groqApiKey = readEnvValue(env, 'GROQ_API_KEY');
  const autoMetricsEnabled = isAutoMetricsEnabled(readEnvValue(env, 'AUTO_METRICS_ENABLED'));
  const clientIp =
    c.req.header('cf-connecting-ip') ||
    c.req.header('x-forwarded-for')?.split(',')[0]?.trim() ||
    'unknown';

  if (!groqApiKey && !hasLoggedMissingGroqKey) {
    hasLoggedMissingGroqKey = true;
    console.error(
      JSON.stringify({
        service: 'WorkerConfig',
        level: 'error',
        timestamp: new Date().toISOString(),
        event: 'missing_groq_api_key',
        errorCode: 'MISSING_API_KEY',
        hasGroqApiKey: false,
        message: 'GROQ_API_KEY ortam değişkeni veya Cloudflare Worker secret tanımlı değil.',
      })
    );
  } else if (groqApiKey && hasLoggedMissingGroqKey) {
    hasLoggedMissingGroqKey = false;
  }

  const mediaStorage = env?.AD_BANNERS_BUCKET
    ? createR2MediaStorage(env.AD_BANNERS_BUCKET)
    : configured
      ? createSupabaseMediaStorage(() => supabaseEnv)
      : null;

  return {
    store: configured
      ? createSupabaseStore(() => supabaseEnv, { autoMetricsEnabled })
      : null,
    discoveryStore: configured
      ? createSupabaseDiscoveryStore(() => supabaseEnv, { autoMetricsEnabled })
      : null,
    mediaStorage,
    supabaseConfigured: configured,
    autoMetricsEnabled,
    sessionSecret: resolveSessionSecret(
      readEnvValue(env, 'SESSION_SECRET'),
      supabaseEnv.SUPABASE_SECRET_KEY
    ),
    adminPasscode: readEnvValue(env, 'ADMIN_PASSCODE'),
    groqApiKey,
    isProduction: readEnvValue(env, 'NODE_ENV') !== 'development',
    clientIp,
  };
});

export default {
  async fetch(request: Request, env: WorkerEnv, ctx?: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);
    const normalizedPath = url.pathname.replace(/\/{2,}/g, '/');

    if (
      normalizedPath === '/api' ||
      normalizedPath.startsWith('/api/') ||
      normalizedPath === '/sitemap.xml' ||
      normalizedPath === '/robots.txt'
    ) {
      if (normalizedPath !== url.pathname) {
        url.pathname = normalizedPath;
        const normalizedRequest = new Request(url.toString(), request);
        return apiApp.fetch(normalizedRequest, env, ctx);
      }
      return apiApp.fetch(request, env, ctx);
    }

    if (env?.ASSETS) {
      if (shouldInjectSeoHtml(request, normalizedPath)) {
        try {
          const shellReq = new Request(new URL('/', url.origin).toString(), {
            method: 'GET',
            headers: { accept: 'text/html' },
          });
          const assetRes = await env.ASSETS.fetch(shellReq);
          const contentType = assetRes.headers.get('content-type') || '';
          if (assetRes.ok && contentType.includes('text/html')) {
            const rawHtml = await assetRes.text();
            const supabaseEnv = resolveSupabaseEnv(env);
            const configured = isSupabaseConfigured(supabaseEnv);
            const autoMetricsEnabled = isAutoMetricsEnabled(
              readEnvValue(env, 'AUTO_METRICS_ENABLED')
            );
            const store = configured
              ? createSupabaseStore(() => supabaseEnv, { autoMetricsEnabled })
              : null;
            const resolved = await resolveRouteSeoForHtml(normalizedPath, store);
            const finalHtml = injectSeoIntoHtml(rawHtml, resolved);
            const headers = new Headers(assetRes.headers);
            headers.set('content-type', 'text/html; charset=utf-8');
            headers.set('cache-control', resolved.cacheControl);
            headers.delete('content-length');
            return new Response(request.method === 'HEAD' ? null : finalHtml, {
              status: resolved.status,
              headers,
            });
          }
        } catch (err) {
          console.error(
            'Worker HTML SEO enjeksiyonu hatası:',
            err instanceof Error ? err.message : String(err)
          );
        }
      }
      const assetRes = await env.ASSETS.fetch(request);
      if (assetRes.ok && (request.method === 'GET' || request.method === 'HEAD')) {
        let staticCacheControl: string | null = null;
        if (normalizedPath.startsWith('/assets/')) {
          staticCacheControl = 'public, max-age=31536000, immutable';
        } else if (normalizedPath.startsWith('/src/assets/images/')) {
          staticCacheControl = 'public, max-age=2592000';
        } else if (normalizedPath === '/favicon.svg') {
          staticCacheControl = 'public, max-age=604800';
        }
        if (staticCacheControl) {
          const headers = new Headers(assetRes.headers);
          headers.set('cache-control', staticCacheControl);
          return new Response(assetRes.body, {
            status: assetRes.status,
            statusText: assetRes.statusText,
            headers,
          });
        }
      }
      return assetRes;
    }

    return new Response('Statik varlık bağlamı (ASSETS) yapılandırılmamış.', { status: 500 });
  },

  async scheduled(
    controller: ScheduledControllerLike,
    env: WorkerEnv,
    ctx: ExecutionContext
  ): Promise<void> {
    const supabaseEnv = resolveSupabaseEnv(env);
    if (!isSupabaseConfigured(supabaseEnv)) {
      return;
    }
    const autoMetricsEnabled = isAutoMetricsEnabled(readEnvValue(env, 'AUTO_METRICS_ENABLED'));
    const discoveryStore = createSupabaseDiscoveryStore(() => supabaseEnv, { autoMetricsEnabled });
    const dataStore = createSupabaseStore(() => supabaseEnv, { autoMetricsEnabled });
    const tasks: Array<Promise<unknown>> = [
      dataStore.expireEndedAds().catch((err) => {
        console.error(
          'Zamanlanmış reklam/sunucu yayın süresi ve otomatik metrik kontrol hatası:',
          err instanceof Error ? err.message : String(err)
        );
      }),
    ];

    if (!controller?.cron || controller.cron === '0 3 * * *') {
      tasks.push(
        runCronDiscoveryScan(discoveryStore).catch((err) => {
          console.error(
            'Zamanlanmış keşif hatası:',
            err instanceof Error ? err.message : String(err)
          );
        })
      );
    }

    ctx.waitUntil(Promise.allSettled(tasks));
  },
};
