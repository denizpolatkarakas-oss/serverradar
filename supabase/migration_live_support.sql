-- ============================================================================
-- ServerRadar – Yapay Zekâ Destekli Canlı Destek Sistemi Migration (Aşama 1)
-- Mevcut kullanıcı, sunucu, reklam, ödeme ve keşif tablolarına dokunmaz.
-- Supabase Dashboard -> SQL Editor içinde güvenle tekrar çalıştırılabilir (Idempotent).
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- 1. Destek Görüşme Oturumları
CREATE TABLE IF NOT EXISTS public.support_conversations (
  id BIGSERIAL PRIMARY KEY,
  public_uuid UUID NOT NULL UNIQUE DEFAULT gen_random_uuid(),
  user_id UUID REFERENCES public.users(id) ON DELETE SET NULL,
  guest_token_hash TEXT,
  visitor_name TEXT NOT NULL DEFAULT 'Ziyaretçi',
  visitor_email TEXT,
  visitor_hash TEXT NOT NULL DEFAULT '',
  mode TEXT NOT NULL DEFAULT 'ai' CHECK (mode IN ('ai', 'waiting_admin', 'human', 'closed')),
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed')),
  assigned_admin_id UUID REFERENCES public.users(id) ON DELETE SET NULL,
  handoff_reason TEXT,
  ai_summary TEXT,
  unread_for_admin INT NOT NULL DEFAULT 0 CHECK (unread_for_admin >= 0),
  unread_for_user INT NOT NULL DEFAULT 0 CHECK (unread_for_user >= 0),
  last_message_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  closed_at TIMESTAMPTZ,
  closed_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 2. Destek Mesaj Geçmişi
CREATE TABLE IF NOT EXISTS public.support_messages (
  id BIGSERIAL PRIMARY KEY,
  conversation_id BIGINT NOT NULL REFERENCES public.support_conversations(id) ON DELETE CASCADE,
  sender_type TEXT NOT NULL CHECK (sender_type IN ('user', 'ai', 'admin', 'system')),
  sender_user_id UUID REFERENCES public.users(id) ON DELETE SET NULL,
  sender_label TEXT NOT NULL DEFAULT '',
  content TEXT NOT NULL,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 3. İndeksler (Mevcut sorgular ve delta polling performansı)
CREATE INDEX IF NOT EXISTS idx_support_conv_status_mode_last
  ON public.support_conversations(status, mode, last_message_at DESC);

CREATE INDEX IF NOT EXISTS idx_support_conv_user_open
  ON public.support_conversations(user_id, status, updated_at DESC)
  WHERE user_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_support_conv_guest_open
  ON public.support_conversations(guest_token_hash, status, updated_at DESC)
  WHERE guest_token_hash IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_support_msg_conv_id
  ON public.support_messages(conversation_id, id ASC);

-- 4. Row Level Security (RLS) ve Rol Yetkileri
-- Tüm destek işlemleri yalnızca backend (service_role / SUPABASE_SECRET_KEY) üzerinden yürütülür.
ALTER TABLE public.support_conversations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.support_messages ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "support_conversations_service_all" ON public.support_conversations;
CREATE POLICY "support_conversations_service_all" ON public.support_conversations
  FOR ALL
  TO service_role
  USING (true)
  WITH CHECK (true);

DROP POLICY IF EXISTS "support_messages_service_all" ON public.support_messages;
CREATE POLICY "support_messages_service_all" ON public.support_messages
  FOR ALL
  TO service_role
  USING (true)
  WITH CHECK (true);

GRANT ALL PRIVILEGES ON TABLE
  public.support_conversations,
  public.support_messages
TO service_role;

GRANT USAGE, SELECT ON SEQUENCE
  public.support_conversations_id_seq,
  public.support_messages_id_seq
TO service_role;

REVOKE ALL ON TABLE
  public.support_conversations,
  public.support_messages
FROM anon, authenticated;
