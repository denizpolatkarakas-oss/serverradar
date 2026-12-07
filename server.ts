import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import express, { type NextFunction, type Request, type Response } from 'express';
import { createServer as createViteServer } from 'vite';
import { createApiApp } from './server/api.ts';
import { isAutoMetricsEnabled } from './server/auto-metrics.ts';
import { resolveSessionSecret } from './server/auth.ts';
import { createSqliteDiscoveryStore } from './server/discovery/repo-sqlite.ts';
import { createSupabaseDiscoveryStore } from './server/discovery/repo-supabase.ts';
import { injectSeoIntoHtml, resolveRouteSeoForHtml } from './server/seo-html.ts';
import { createLocalMediaStorage } from './server/storage-local.ts';
import { createSupabaseMediaStorage } from './server/storage-supabase.ts';
import { getStore } from './server/store.ts';
import { isSupabaseConfigured } from './server/supabase.ts';

const PORT = Number(process.env.PORT || 3000);
const isProduction = process.env.NODE_ENV === 'production';

const store = getStore();
const discoveryStore =
  store.mode === 'supabase' ? createSupabaseDiscoveryStore() : createSqliteDiscoveryStore();
const mediaStorage =
  store.mode === 'supabase' ? createSupabaseMediaStorage() : createLocalMediaStorage();

const apiApp = createApiApp((c) => {
  const clientIp =
    c.req.header('cf-connecting-ip') ||
    c.req.header('x-forwarded-for')?.split(',')[0]?.trim() ||
    'unknown';

  return {
    store,
    discoveryStore,
    mediaStorage,
    supabaseConfigured: isSupabaseConfigured(),
    autoMetricsEnabled: isAutoMetricsEnabled(process.env.AUTO_METRICS_ENABLED),
    sessionSecret: resolveSessionSecret(
      process.env.SESSION_SECRET,
      process.env.SUPABASE_SECRET_KEY
    ),
    adminPasscode: process.env.ADMIN_PASSCODE?.trim(),
    groqApiKey: process.env.GROQ_API_KEY?.trim(),
    isProduction,
    clientIp,
  };
});

function readRawRequestBody(req: Request, maxBytes = 1024 * 1024): Promise<Buffer | undefined> {
  if (req.method === 'GET' || req.method === 'HEAD') {
    return Promise.resolve(undefined);
  }
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    req.on('data', (chunk: Buffer) => {
      total += chunk.length;
      if (total > maxBytes) {
        reject(new Error('PAYLOAD_TOO_LARGE'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      resolve(chunks.length > 0 ? Buffer.concat(chunks) : undefined);
    });
    req.on('error', reject);
  });
}

async function startServer() {
  const app = express();
  app.set('trust proxy', true);

  const forwardToApiApp = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const origin = `${req.protocol}://${req.get('host') || `localhost:${PORT}`}`;
      const fullUrl = new URL(req.originalUrl, origin).toString();
      const headers = new Headers();
      for (const [key, value] of Object.entries(req.headers)) {
        if (typeof value === 'string') {
          headers.set(key, value);
        } else if (Array.isArray(value)) {
          for (const v of value) headers.append(key, v);
        }
      }
      if (!headers.has('x-forwarded-for') && req.ip) {
        headers.set('x-forwarded-for', req.ip);
      }

      const isUploadRoute =
        req.originalUrl.startsWith('/api/user/ad-uploads') ||
        req.originalUrl.startsWith('/api/admin/ad-uploads');
      const rawBody = await readRawRequestBody(
        req,
        isUploadRoute ? 6 * 1024 * 1024 : 1024 * 1024
      );
      const webReq = new Request(fullUrl, {
        method: req.method,
        headers,
        body: rawBody ? new Uint8Array(rawBody) : undefined,
      });

      const webRes = await apiApp.fetch(webReq);
      res.status(webRes.status);
      webRes.headers.forEach((value, key) => {
        res.setHeader(key, value);
      });
      const buf = Buffer.from(await webRes.arrayBuffer());
      res.send(buf);
    } catch (err) {
      if (err instanceof Error && err.message === 'PAYLOAD_TOO_LARGE') {
        res.status(413).json({ error: 'İstek gövdesi izin verilen boyut sınırını aşıyor.' });
        return;
      }
      next(err);
    }
  };

  app.use('/api', forwardToApiApp);
  app.all(['/sitemap.xml', '/robots.txt'], forwardToApiApp);

  const isHtmlDocumentRequest = (req: Request): boolean => {
    if (req.method !== 'GET' && req.method !== 'HEAD') return false;
    const reqPath = req.path || '/';
    if (
      reqPath === '/api' ||
      reqPath.startsWith('/api/') ||
      reqPath.startsWith('/@') ||
      reqPath.startsWith('/src/') ||
      reqPath.startsWith('/node_modules/') ||
      reqPath.startsWith('/assets/') ||
      reqPath === '/sitemap.xml' ||
      reqPath === '/robots.txt'
    ) {
      return false;
    }
    if (/\.[a-z0-9]{1,8}$/i.test(reqPath)) return false;
    const accept = String(req.headers.accept || '*/*');
    return accept.includes('text/html') || accept.includes('*/*');
  };

  if (!isProduction) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });

    app.use(async (req: Request, res: Response, next: NextFunction) => {
      if (!isHtmlDocumentRequest(req)) {
        next();
        return;
      }
      try {
        const indexPath = path.resolve(process.cwd(), 'index.html');
        const rawTemplate = fs.readFileSync(indexPath, 'utf-8');
        const transformed = await vite.transformIndexHtml(req.originalUrl, rawTemplate);
        const resolved = await resolveRouteSeoForHtml(req.path, store);
        const finalHtml = injectSeoIntoHtml(transformed, resolved);
        res.status(resolved.status);
        res.setHeader('Content-Type', 'text/html; charset=utf-8');
        res.setHeader('Cache-Control', resolved.cacheControl);
        res.send(req.method === 'HEAD' ? undefined : finalHtml);
      } catch (err) {
        vite.ssrFixStacktrace(err as Error);
        next(err);
      }
    });

    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(
      express.static(distDir, {
        index: false,
        setHeaders(res, filePath) {
          const normalized = filePath.replace(/\\/g, '/');
          if (normalized.includes('/assets/')) {
            res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
          } else if (normalized.includes('/src/assets/images/')) {
            res.setHeader('Cache-Control', 'public, max-age=2592000');
          } else if (normalized.endsWith('/favicon.svg')) {
            res.setHeader('Cache-Control', 'public, max-age=604800');
          }
        },
      })
    );
    app.get('*', async (req, res, next) => {
      try {
        const rawTemplate = fs.readFileSync(path.join(distDir, 'index.html'), 'utf-8');
        const resolved = await resolveRouteSeoForHtml(req.path, store);
        const finalHtml = injectSeoIntoHtml(rawTemplate, resolved);
        res.status(resolved.status);
        res.setHeader('Content-Type', 'text/html; charset=utf-8');
        res.setHeader('Cache-Control', resolved.cacheControl);
        res.send(req.method === 'HEAD' ? undefined : finalHtml);
      } catch (err) {
        next(err);
      }
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    const modeLabel =
      store.mode === 'supabase' ? 'Supabase (PostgreSQL) Modu' : 'Yerel SQLite Geliştirme Modu';
    console.log(`ServerRadar sunucusu http://0.0.0.0:${PORT} adresinde çalışıyor (${modeLabel}).`);
  });

  const expiryInterval = setInterval(() => {
    store.expireEndedAds().catch((err) => {
      console.error('Arka plan reklam/sunucu yayın süre kontrol hatası:', err);
    });
  }, 60 * 1000);
  expiryInterval.unref();
}

startServer().catch((err) => {
  console.error('Sunucu başlatma hatası:', err);
  process.exit(1);
});
