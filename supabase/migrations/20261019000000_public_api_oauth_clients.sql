-- Phase 6: OAuth 2.0 clients for the Public API.
--
-- Req 4.8 requires external callers to authenticate with an API key OR with
-- OAuth 2.0. The API keys live in api_keys (Phase 1); this migration adds the
-- OAuth client table so the bearer-token path has a real store.
--
-- Only the token HASH is stored, never the token itself (Req 4.9 / 4.10).

create table if not exists public.oauth_clients (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  client_id text not null unique,
  client_secret_hash text not null,
  access_token_hash text not null unique,
  scopes text[] not null default '{}',
  expires_at timestamptz,
  is_active boolean not null default true,
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now()
);

create index if not exists idx_oauth_clients_workspace
  on public.oauth_clients (workspace_id);

create index if not exists idx_oauth_clients_expires
  on public.oauth_clients (expires_at)
  where is_active;

alter table public.oauth_clients enable row level security;

create policy oauth_clients_select on public.oauth_clients
  for select to authenticated
  using (workspace_id in (
    select workspace_id from public.workspace_members where user_id = auth.uid()
  ));

create policy oauth_clients_insert on public.oauth_clients
  for insert to authenticated
  with check (workspace_id in (
    select workspace_id from public.workspace_members where user_id = auth.uid()
  ));

create policy oauth_clients_update on public.oauth_clients
  for update to authenticated
  using (workspace_id in (
    select workspace_id from public.workspace_members where user_id = auth.uid()
  ))
  with check (workspace_id in (
    select workspace_id from public.workspace_members where user_id = auth.uid()
  ));

create policy oauth_clients_delete on public.oauth_clients
  for delete to authenticated
  using (workspace_id in (
    select workspace_id from public.workspace_members where user_id = auth.uid()
  ));

comment on table public.oauth_clients is
  'OAuth 2.0 clients for the Public API. Only token hashes are stored.';
