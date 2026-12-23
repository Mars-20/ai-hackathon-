-- Workspace-aware Telegram account linking and bot conversation state.
create table if not exists public.telegram_user_links (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  telegram_user_id text not null,
  telegram_username text,
  linked_at timestamptz not null default now(),
  last_activity_at timestamptz,
  unique (user_id),
  unique (telegram_user_id)
);

alter table public.telegram_user_links
  add column if not exists workspace_id uuid references public.workspaces(id) on delete set null,
  add column if not exists startup_id uuid references public.startups(id) on delete set null,
  add column if not exists assistant_conversation_id uuid references public.assistant_conversations(id) on delete set null;

alter table public.assistant_conversations
  add column if not exists workspace_id uuid references public.workspaces(id) on delete set null,
  add column if not exists startup_id uuid references public.startups(id) on delete set null;

create index if not exists assistant_conversations_workspace_idx
  on public.assistant_conversations (user_id, workspace_id, updated_at desc);

alter table public.telegram_user_links enable row level security;
drop policy if exists "Users can read their own Telegram link" on public.telegram_user_links;
create policy "Users can read their own Telegram link"
  on public.telegram_user_links for select to authenticated
  using ((select auth.uid()) = user_id);
drop policy if exists "Users can link their own Telegram account" on public.telegram_user_links;
drop policy if exists "Users can update their own Telegram link" on public.telegram_user_links;
drop policy if exists "Users can unlink their Telegram account" on public.telegram_user_links;
revoke insert, update, delete on public.telegram_user_links from anon, authenticated;
grant select on public.telegram_user_links to authenticated;
grant all on public.telegram_user_links to service_role;

create table if not exists public.telegram_link_tokens (
  token_hash text primary key check (char_length(token_hash) = 64),
  user_id uuid not null references auth.users(id) on delete cascade,
  expires_at timestamptz not null,
  consumed_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists telegram_link_tokens_expiry_idx
  on public.telegram_link_tokens (expires_at);

alter table public.telegram_link_tokens enable row level security;
revoke all on public.telegram_link_tokens from anon, authenticated;
grant select, insert, update, delete on public.telegram_link_tokens to service_role;

create or replace function public.consume_telegram_link_token(
  p_token_hash text,
  p_telegram_user_id text,
  p_telegram_username text default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid;
begin
  if p_token_hash is null or p_telegram_user_id is null or p_telegram_user_id = '' then
    return null;
  end if;

  select t.user_id into v_user_id
    from public.telegram_link_tokens t
   where t.token_hash = p_token_hash
     and t.consumed_at is null
     and t.expires_at > now()
   for update;

  if v_user_id is null then
    return null;
  end if;

  -- The unique Telegram ID constraint prevents silently stealing an account
  -- already linked to a different AI-OS user.
  insert into public.telegram_user_links
    (user_id, telegram_user_id, telegram_username, linked_at, last_activity_at)
  values
    (v_user_id, p_telegram_user_id, nullif(p_telegram_username, ''), now(), now())
  on conflict (user_id) do update set
    telegram_user_id = excluded.telegram_user_id,
    telegram_username = excluded.telegram_username,
    linked_at = now(),
    last_activity_at = now(),
    workspace_id = null,
    startup_id = null,
    assistant_conversation_id = null;

  update public.telegram_link_tokens
     set consumed_at = now()
   where token_hash = p_token_hash;
  return v_user_id;
exception when unique_violation then
  return null;
end;
$$;

revoke all on function public.consume_telegram_link_token(text, text, text) from public, anon, authenticated;
grant execute on function public.consume_telegram_link_token(text, text, text) to service_role;
