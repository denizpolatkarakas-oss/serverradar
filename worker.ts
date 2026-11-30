import { Hono } from 'hono';
import { createApiApp } from './server/api.ts';
import { createSupabaseStore } from './server/store-supabase.ts';
import { isSupabaseConfigured, type SupabaseRuntimeEnv } from './server/supabase.ts';

export interface WorkerEnv extends SupabaseRuntimeEnv {
  ASSETS: {
    fetch(request: Request): Promise<Response>;
  };
  SESSION_SECRET?: string;
  ADMIN_PASSCODE?: string;
  NODE_ENV?: string;
}

function readEnvValue(env: WorkerEnv | undefined, key: keyof WorkerEnv): string | undefined {
  const fromBinding = env?.[key];
  if (typeof fromBinding === 'string' && fromBinding.trim()) {
    return fromBinding.trim();
  }
  const procEnv = typeof process !== 'undefined' ? process.env : undefined;
  const fromProcess = procEnv?.[key as string];
  if (typeof fromProcess === 'string' && fromProcess.trim()) {
    return fromProcess.trim();
  }
  return undefined;
}

const apiApp = createApiApp((c) => {
  const env = (c.env || {}) as WorkerEnv;
  const supabaseEnv: SupabaseRuntimeEnv = {
    SUPABASE_URL: readEnvValue(env, 'SUPABASE_URL'),
    SUPABASE_SECRET_KEY: readEnvValue(env, 'SUPABASE_SECRET_KEY'),
  };
  const configured = isSupabaseConfigured(supabaseEnv);
  const clientIp =
    c.req.header('cf-connecting-ip') ||
    c.req.header('x-forwarded-for')?.split(',')[0]?.trim() ||
    'unknown';

  return {
    store: configured ? createSupabaseStore(() => supabaseEnv) : null,
    supabaseConfigured: configured,
    sessionSecret: readEnvValue(env, 'SESSION_SECRET'),
    adminPasscode: readEnvValue(env, 'ADMIN_PASSCODE'),
    isProduction: readEnvValue(env, 'NODE_ENV') !== 'development',
    clientIp,
  };
});

const workerApp = new Hono<{ Bindings: WorkerEnv }>();

workerApp.route('/', apiApp);

workerApp.all('*', async (c) => {
  if (c.env?.ASSETS) {
    return await c.env.ASSETS.fetch(c.req.raw);
  }
  return c.text('Statik varlık bağlamı (ASSETS) yapılandırılmamış.', 500);
});

export default workerApp;
