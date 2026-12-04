-- Legacy app-local copy. The canonical CLI migration is "supabase/migrations/20261204000000_telegram_user_links.sql"; do not apply both copies.
-- ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
-- Migration 0012: Telegram User Links
-- ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
-- FIX F-036: Store Telegram ↔ AI-OS user ID mappings
-- Users link their Telegram account to receive agent traces via /trace command

-- Table: telegram_user_links
-- Purpose: Map Telegram user IDs to AI-OS auth.users IDs
-- RLS: Users can read/write only their own links (service_role for admin)

CREATE TABLE IF NOT EXISTS public.telegram_user_links (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  telegram_user_id TEXT NOT NULL,
  telegram_username TEXT,
  linked_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_activity_at TIMESTAMPTZ,
  
  -- Constraints
  UNIQUE(user_id), -- One Telegram account per AI-OS user
  UNIQUE(telegram_user_id) -- One AI-OS account per Telegram user
);

-- Index for fast lookup by telegram_user_id (primary query path in webhook)
CREATE INDEX idx_telegram_user_links_telegram_user_id 
  ON public.telegram_user_links(telegram_user_id);

-- Index for fast lookup by user_id (UI settings page)
CREATE INDEX idx_telegram_user_links_user_id 
  ON public.telegram_user_links(user_id);

-- RLS Policies
ALTER TABLE public.telegram_user_links ENABLE ROW LEVEL SECURITY;

-- Users can read their own link
CREATE POLICY "Users can read their own Telegram link"
  ON public.telegram_user_links
  FOR SELECT
  USING (auth.uid() = user_id);

-- Users can insert their own link
CREATE POLICY "Users can link their own Telegram account"
  ON public.telegram_user_links
  FOR INSERT
  WITH CHECK (auth.uid() = user_id);

-- Users can update their own link (re-link or update username)
CREATE POLICY "Users can update their own Telegram link"
  ON public.telegram_user_links
  FOR UPDATE
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

-- Users can delete their own link (unlink)
CREATE POLICY "Users can unlink their Telegram account"
  ON public.telegram_user_links
  FOR DELETE
  USING (auth.uid() = user_id);

-- Service role (webhook) needs read-only access to map telegram_user_id → user_id
-- This is handled by service_role key which bypasses RLS

-- Verification query (run via service_role)
-- SELECT user_id FROM public.telegram_user_links WHERE telegram_user_id = $1 LIMIT 1;

COMMENT ON TABLE public.telegram_user_links IS 
  'F-036: Maps Telegram user IDs to AI-OS users for /trace command';
COMMENT ON COLUMN public.telegram_user_links.telegram_user_id IS 
  'Telegram user ID from update.message.from.id (stored as TEXT for safety)';
COMMENT ON COLUMN public.telegram_user_links.last_activity_at IS 
  'Last time user sent a command to bot (for cleanup/analytics)';
