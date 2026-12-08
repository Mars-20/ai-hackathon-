-- Bot-issued, short-lived challenge tokens for the Telegram -> platform flow.
CREATE TABLE IF NOT EXISTS public.telegram_platform_link_tokens (
  token_hash TEXT PRIMARY KEY CHECK (char_length(token_hash) = 64),
  telegram_user_id TEXT NOT NULL,
  telegram_username TEXT,
  expires_at TIMESTAMPTZ NOT NULL,
  consumed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS telegram_platform_link_tokens_expiry_idx
  ON public.telegram_platform_link_tokens (expires_at);

ALTER TABLE public.telegram_platform_link_tokens ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.telegram_platform_link_tokens FROM anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.telegram_platform_link_tokens TO service_role;

CREATE OR REPLACE FUNCTION public.complete_telegram_platform_link(
  p_token_hash TEXT,
  p_user_id UUID
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_telegram_user_id TEXT;
  v_telegram_username TEXT;
BEGIN
  IF p_token_hash IS NULL OR p_token_hash !~ '^[a-f0-9]{64}$' OR p_user_id IS NULL THEN
    RETURN FALSE;
  END IF;

  SELECT t.telegram_user_id, t.telegram_username
    INTO v_telegram_user_id, v_telegram_username
    FROM public.telegram_platform_link_tokens AS t
   WHERE t.token_hash = p_token_hash
     AND t.consumed_at IS NULL
     AND t.expires_at > NOW()
   FOR UPDATE;

  IF NOT FOUND THEN
    RETURN FALSE;
  END IF;

  INSERT INTO public.telegram_user_links
    (user_id, telegram_user_id, telegram_username, linked_at, last_activity_at)
  VALUES
    (p_user_id, v_telegram_user_id, NULLIF(v_telegram_username, ''), NOW(), NOW())
  ON CONFLICT (user_id) DO UPDATE SET
    telegram_user_id = EXCLUDED.telegram_user_id,
    telegram_username = EXCLUDED.telegram_username,
    linked_at = NOW(),
    last_activity_at = NOW();

  UPDATE public.telegram_platform_link_tokens
     SET consumed_at = NOW()
   WHERE token_hash = p_token_hash;

  RETURN TRUE;
EXCEPTION WHEN unique_violation THEN
  -- The Telegram account is already linked to a different platform user.
  RETURN FALSE;
END;
$$;

REVOKE ALL ON FUNCTION public.complete_telegram_platform_link(TEXT, UUID)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.complete_telegram_platform_link(TEXT, UUID)
  TO service_role;
