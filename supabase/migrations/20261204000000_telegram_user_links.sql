-- Canonical Supabase migration for Telegram account links.
-- Kept in the root migration tree so the CLI and deployment scripts apply it remotely.

CREATE TABLE IF NOT EXISTS public.telegram_user_links (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  telegram_user_id TEXT NOT NULL,
  telegram_username TEXT,
  linked_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_activity_at TIMESTAMPTZ,
  UNIQUE (user_id),
  UNIQUE (telegram_user_id)
);

CREATE INDEX IF NOT EXISTS idx_telegram_user_links_telegram_user_id
  ON public.telegram_user_links (telegram_user_id);
CREATE INDEX IF NOT EXISTS idx_telegram_user_links_user_id
  ON public.telegram_user_links (user_id);

ALTER TABLE public.telegram_user_links ENABLE ROW LEVEL SECURITY;

-- Linking, relinking and unlinking are performed by authenticated server
-- routes through service_role after their own authorization checks. Keep the
-- Data API policy read-only so clients cannot claim or transfer Telegram IDs.
DROP POLICY IF EXISTS "Users can read their own Telegram link"
  ON public.telegram_user_links;
CREATE POLICY "Users can read their own Telegram link"
  ON public.telegram_user_links FOR SELECT
  USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can link their own Telegram account"
  ON public.telegram_user_links;

DROP POLICY IF EXISTS "Users can update their own Telegram link"
  ON public.telegram_user_links;

DROP POLICY IF EXISTS "Users can unlink their own Telegram account"
  ON public.telegram_user_links;

COMMENT ON TABLE public.telegram_user_links IS
  'Maps Telegram user IDs to AI-OS users for Telegram bot commands';
