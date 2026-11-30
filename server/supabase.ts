import { createClient, type SupabaseClient } from '@supabase/supabase-js';

let serverClient: SupabaseClient | null = null;

export function isSupabaseConfigured(): boolean {
  const url = process.env.SUPABASE_URL?.trim();
  const secret = process.env.SUPABASE_SECRET_KEY?.trim();
  return Boolean(url && secret);
}

export function getSupabaseServerClient(): SupabaseClient {
  const url = process.env.SUPABASE_URL?.trim();
  const secret = process.env.SUPABASE_SECRET_KEY?.trim();
  if (!url || !secret) {
    throw new Error('SUPABASE_URL ve SUPABASE_SECRET_KEY sunucu ortam değişkenleri tanımlı değil.');
  }
  if (!serverClient) {
    serverClient = createClient(url, secret, {
      auth: {
        autoRefreshToken: false,
        persistSession: false,
      },
    });
  }
  return serverClient;
}
