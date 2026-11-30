import { createClient, type SupabaseClient } from '@supabase/supabase-js';

export interface SupabaseRuntimeEnv {
  SUPABASE_URL?: string;
  SUPABASE_SECRET_KEY?: string;
}

let cachedUrl = '';
let cachedSecret = '';
let cachedClient: SupabaseClient | null = null;

function resolveSupabaseCredentials(env?: SupabaseRuntimeEnv): {
  url: string;
  secret: string;
} {
  const procEnv = typeof process !== 'undefined' ? process.env : undefined;
  const url = (env?.SUPABASE_URL ?? procEnv?.SUPABASE_URL ?? '').trim();
  const secret = (env?.SUPABASE_SECRET_KEY ?? procEnv?.SUPABASE_SECRET_KEY ?? '').trim();
  return { url, secret };
}

export function isSupabaseConfigured(env?: SupabaseRuntimeEnv): boolean {
  const { url, secret } = resolveSupabaseCredentials(env);
  return Boolean(url && secret);
}

export function getSupabaseServerClient(env?: SupabaseRuntimeEnv): SupabaseClient {
  const { url, secret } = resolveSupabaseCredentials(env);
  if (!url || !secret) {
    throw new Error('SUPABASE_URL ve SUPABASE_SECRET_KEY sunucu ortam değişkenleri tanımlı değil.');
  }
  if (!cachedClient || cachedUrl !== url || cachedSecret !== secret) {
    cachedUrl = url;
    cachedSecret = secret;
    cachedClient = createClient(url, secret, {
      auth: {
        autoRefreshToken: false,
        persistSession: false,
      },
    });
  }
  return cachedClient;
}
