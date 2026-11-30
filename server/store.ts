import { initializeDatabase } from './db.ts';
import { createSqliteStore } from './store-sqlite.ts';
import { createSupabaseStore } from './store-supabase.ts';
import type { DataStore } from './store-types.ts';
import { isSupabaseConfigured } from './supabase.ts';

let activeStore: DataStore | null = null;

export function getStore(): DataStore {
  if (!activeStore) {
    initializeDatabase();
    activeStore = isSupabaseConfigured() ? createSupabaseStore() : createSqliteStore();
  }
  return activeStore;
}

export function getSupabaseConfigured(): boolean {
  return isSupabaseConfigured();
}
