-- Repeated confirmation on another device should report the already completed
-- link as successful, but only for the AI-OS user that owns that exact mapping.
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
  v_consumed_at TIMESTAMPTZ;
  v_expires_at TIMESTAMPTZ;
BEGIN
  IF p_token_hash IS NULL OR p_token_hash !~ '^[a-f0-9]{64}$' OR p_user_id IS NULL THEN
    RETURN FALSE;
  END IF;

  SELECT t.telegram_user_id, t.telegram_username, t.consumed_at, t.expires_at
    INTO v_telegram_user_id, v_telegram_username, v_consumed_at, v_expires_at
    FROM public.telegram_platform_link_tokens AS t
   WHERE t.token_hash = p_token_hash
   FOR UPDATE;

  IF NOT FOUND THEN
    RETURN FALSE;
  END IF;

  IF v_consumed_at IS NOT NULL THEN
    RETURN EXISTS (
      SELECT 1
        FROM public.telegram_user_links AS l
       WHERE l.user_id = p_user_id
         AND l.telegram_user_id = v_telegram_user_id
    );
  END IF;

  IF v_expires_at <= NOW() THEN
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
  -- Never transfer a Telegram account already owned by another AI-OS user.
  RETURN FALSE;
END;
$$;

REVOKE ALL ON FUNCTION public.complete_telegram_platform_link(TEXT, UUID)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.complete_telegram_platform_link(TEXT, UUID)
  TO service_role;

-- A Telegram deep link can be opened on several devices. Replaying the same
-- /start token is successful only when it already created this exact mapping.
CREATE OR REPLACE FUNCTION public.consume_telegram_link_token(
  p_token_hash TEXT,
  p_telegram_user_id TEXT,
  p_telegram_username TEXT DEFAULT NULL
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user_id UUID;
  v_consumed_at TIMESTAMPTZ;
  v_expires_at TIMESTAMPTZ;
BEGIN
  IF p_token_hash IS NULL
     OR p_token_hash !~ '^[a-f0-9]{64}$'
     OR p_telegram_user_id IS NULL
     OR p_telegram_user_id = '' THEN
    RETURN NULL;
  END IF;

  SELECT t.user_id, t.consumed_at, t.expires_at
    INTO v_user_id, v_consumed_at, v_expires_at
    FROM public.telegram_link_tokens AS t
   WHERE t.token_hash = p_token_hash
   FOR UPDATE;

  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  IF v_consumed_at IS NOT NULL THEN
    IF EXISTS (
      SELECT 1
        FROM public.telegram_user_links AS l
       WHERE l.user_id = v_user_id
         AND l.telegram_user_id = p_telegram_user_id
    ) THEN
      RETURN v_user_id;
    END IF;
    RETURN NULL;
  END IF;

  IF v_expires_at <= NOW() THEN
    RETURN NULL;
  END IF;

  INSERT INTO public.telegram_user_links
    (user_id, telegram_user_id, telegram_username, linked_at, last_activity_at)
  VALUES
    (v_user_id, p_telegram_user_id, NULLIF(p_telegram_username, ''), NOW(), NOW())
  ON CONFLICT (user_id) DO UPDATE SET
    telegram_user_id = EXCLUDED.telegram_user_id,
    telegram_username = EXCLUDED.telegram_username,
    linked_at = NOW(),
    last_activity_at = NOW(),
    workspace_id = NULL,
    startup_id = NULL,
    assistant_conversation_id = NULL;

  UPDATE public.telegram_link_tokens
     SET consumed_at = NOW()
   WHERE token_hash = p_token_hash;

  RETURN v_user_id;
EXCEPTION WHEN unique_violation THEN
  -- Do not allow a Telegram identity to be transferred between platform users.
  RETURN NULL;
END;
$$;

REVOKE ALL ON FUNCTION public.consume_telegram_link_token(TEXT, TEXT, TEXT)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.consume_telegram_link_token(TEXT, TEXT, TEXT)
  TO service_role;
