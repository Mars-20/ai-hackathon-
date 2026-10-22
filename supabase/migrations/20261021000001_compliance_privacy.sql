-- ============================================================
-- Compliance & Privacy (Professional AI Harness, Phase 10)
-- Req 11.2 / 11.3 / 11.4 / 11.5 / 11.6
-- Property 18 (Apollo hard limit) + Property 19 (consent gate)
--
-- Additive-only and idempotent (IF NOT EXISTS / OR REPLACE / drop-if-exists).
-- Runs after 20261021000000_tenant_custom_packs_and_notices.sql.
--
-- What this adds:
--  1. At-rest encryption inventory + column encryption helpers (Req 11.6).
--  2. The Apollo hard limit at the database level (Req 11.4 / Property 18):
--     - provenance triggers: a lead may NEVER carry Apollo provenance
--       unless it was manually converted by the founder, and a message may
--       NEVER be attached to an Apollo-derived lead;
--     - a transaction-local write scope: a scoped transaction may only
--       write to the scoped table. `public.apollo_prospect_insert` is the
--       sanctioned scope-pinned Apollo write path.
--  3. The consent gate at the database level (Req 11.5 / Property 19):
--     a message that would leave the platform needs consent_given = true
--     and unsubscribed = false on the linked lead.
--  4. The tenant data registry `public.tenant_data_tables`: one row per
--     tenant-owned table, with the scope kind, the hop chain, the
--     retention column and the soft-delete column. The TypeScript registry
--     in `apps/web/src/lib/compliance/tenant-tables.ts` mirrors it and a
--     test asserts the two stay equal.
--  5. The Right to Erasure tables `public.erasure_requests` and
--     `public.erasure_queue` (Req 11.3).
--  6. `deleted_at` columns on the tenant tables that support the staged
--     soft-delete -> hard-delete flow.
--
-- Conventions (Supabase RLS best practices):
--  * SECURITY DEFINER helpers with a fixed search_path
--  * policies scoped TO authenticated, split per operation
--  * indexes on every policy filter column
-- ============================================================

-- -- 1. At-rest encryption (Req 11.6) -------------------------
-- Supabase encrypts the whole volume at rest (AES-256). On top of that
-- this migration enables pgsodium/pgcrypto so a sensitive column can be
-- sealed per value, and records the inventory of the tables that hold
-- personal data (Req 11.6 names them explicitly).
create schema if not exists extensions;

do $$
begin
  execute 'create extension if not exists pgsodium with schema extensions';
exception
  when insufficient_privilege then
    raise notice 'pgsodium was not created (insufficient privilege); the platform volume encryption still applies.';
end;
$$;

do $$
begin
  execute 'create extension if not exists pgcrypto with schema extensions';
exception
  when insufficient_privilege then
    raise notice 'pgcrypto was not created (insufficient privilege); the platform volume encryption still applies.';
end;
$$;

create table if not exists public.encryption_inventory (
  table_name text primary key,
  encrypted_at_rest boolean not null default true,
  encryption_backend text not null default 'pgsodium',
  created_at timestamptz not null default now()
);

insert into public.encryption_inventory (table_name, encrypted_at_rest, encryption_backend)
values
  ('leads', true, 'pgsodium'),
  ('messages', true, 'pgsodium'),
  ('prospects', true, 'pgsodium'),
  ('improvement_signals', true, 'pgsodium')
on conflict (table_name) do update
  set encrypted_at_rest = excluded.encrypted_at_rest,
      encryption_backend = excluded.encryption_backend;

-- The key is never stored in the database: it is supplied per session as
-- `app.encryption_key` (set by the server, never by a client).
create or replace function public.encryption_key()
returns text
language sql
stable
security definer
set search_path = public, extensions, pg_temp
as $$
  select nullif(btrim(coalesce(current_setting('app.encryption_key', true), '')), '');
$$;

create or replace function public.encrypt_sensitive_text(plaintext text)
returns bytea
language plpgsql
volatile
security definer
set search_path = public, extensions, pg_temp
as $$
declare
  v_key text;
begin
  if plaintext is null then
    return null;
  end if;
  v_key := public.encryption_key();
  if v_key is null then
    raise exception 'Encryption key is not configured (app.encryption_key)';
  end if;
  return pgp_sym_encrypt(plaintext, v_key);
end;
$$;

create or replace function public.decrypt_sensitive_text(ciphertext bytea)
returns text
language plpgsql
volatile
security definer
set search_path = public, extensions, pg_temp
as $$
declare
  v_key text;
begin
  if ciphertext is null then
    return null;
  end if;
  v_key := public.encryption_key();
  if v_key is null then
    raise exception 'Encryption key is not configured (app.encryption_key)';
  end if;
  return pgp_sym_decrypt(ciphertext, v_key);
end;
$$;

-- -- 2. The write scope (Req 11.4 / Property 18) --------------
-- The scope is transaction-local (`set_config(..., true)`), so it never
-- leaks between pooled connections and it dies with the transaction.
--
-- An empty or unset scope means "no scope pinned": the scope triggers are
-- a no-op then, and the provenance triggers below still hold.
create or replace function public.set_write_scope(scope text)
returns void
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $$
begin
  if scope is null or btrim(scope) = '' then
    raise exception 'A write scope is required';
  end if;
  perform set_config('app.write_scope', scope, true);
end;
$$;

create or replace function public.assert_write_scope(expected_scope text)
returns void
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $$
declare
  v_scope text;
begin
  v_scope := nullif(btrim(coalesce(current_setting('app.write_scope', true), '')), '');
  if v_scope is null then
    return;
  end if;
  if v_scope <> expected_scope then
    raise exception 'Write scope violation (403): this transaction is scoped to % and may not write to %',
      v_scope, expected_scope
      using errcode = '42501';
  end if;
end;
$$;

create or replace function public.leads_enforce_write_scope()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  perform public.assert_write_scope('leads');
  return new;
end;
$$;

create or replace function public.messages_enforce_write_scope()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  perform public.assert_write_scope('messages');
  return new;
end;
$$;

create or replace function public.prospects_enforce_write_scope()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  perform public.assert_write_scope('prospects');
  return new;
end;
$$;

drop trigger if exists trg_leads_write_scope on public.leads;
create trigger trg_leads_write_scope
  before insert or update on public.leads
  for each row execute function public.leads_enforce_write_scope();

drop trigger if exists trg_messages_write_scope on public.messages;
create trigger trg_messages_write_scope
  before insert or update on public.messages
  for each row execute function public.messages_enforce_write_scope();

drop trigger if exists trg_prospects_write_scope on public.prospects;
create trigger trg_prospects_write_scope
  before insert or update on public.prospects
  for each row execute function public.prospects_enforce_write_scope();

-- -- 2b. Apollo provenance (Req 11.4 / Property 18) -----------
-- The hard limit is unconditional: it does not depend on a session flag.
-- An Apollo search result may only ever live in `prospects`. Turning it
-- into a lead requires the founder to convert it by hand
-- (source = 'prospect_manual_convert'); anything else is rejected.
create or replace function public.leads_reject_apollo_provenance()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  if new.source = 'apollo' then
    raise exception 'Apollo hard limit (403): Apollo research data must never be written to leads. Write to prospects instead.';
  end if;
  if new.source_prospect_id is not null and new.source <> 'prospect_manual_convert' then
    raise exception 'Apollo hard limit (403): a lead derived from a prospect requires source=''prospect_manual_convert'' (founder manual conversion only).';
  end if;
  return new;
end;
$$;

create or replace function public.messages_reject_apollo_provenance()
returns trigger
language plpgsql
security definer
set search_path = '' as $$
declare
  v_source text;
  v_prospect_id uuid;
begin
  select l.source, l.source_prospect_id
    into v_source, v_prospect_id
    from public.leads l
   where l.id = new.lead_id;
  if v_prospect_id is not null and v_source <> 'prospect_manual_convert' then
    raise exception 'Apollo hard limit (403): this lead carries Apollo provenance; a message may only be attached to a manually converted lead.';
  end if;
  return new;
end;
$$;

drop trigger if exists trg_leads_reject_apollo_provenance on public.leads;
create trigger trg_leads_reject_apollo_provenance
  before insert or update on public.leads
  for each row execute function public.leads_reject_apollo_provenance();

drop trigger if exists trg_messages_reject_apollo_provenance on public.messages;
create trigger trg_messages_reject_apollo_provenance
  before insert or update on public.messages
  for each row execute function public.messages_reject_apollo_provenance();

-- The sanctioned, scope-pinned Apollo write path. The scope is pinned to
-- 'prospects' for the rest of the transaction, so a write to `leads` or
-- `messages` inside the same transaction is rejected at the database level.
create or replace function public.apollo_prospect_insert(p_rows jsonb)
returns integer
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_count integer;
begin
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' then
    raise exception 'The prospect rows must be a JSON array';
  end if;
  perform public.set_write_scope('prospects');
  insert into public.prospects (
    startup_id,
    apollo_id,
    company_name,
    contact_name,
    name,
    company,
    title,
    email,
    match_reason
  )
  select
    (r->>'startup_id')::uuid,
    r->>'apollo_id',
    r->>'company_name',
    r->>'contact_name',
    r->>'name',
    r->>'company',
    r->>'title',
    r->>'email',
    r->>'match_reason'
  from jsonb_array_elements(p_rows) as r;
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

-- -- 3. The consent gate (Req 11.5 / Property 19) -------------
-- A message only leaves the platform when the linked lead carries
-- consent_given = true and has not unsubscribed. Inbound traffic and
-- queued messages are not affected.
create or replace function public.messages_require_lead_consent()
returns trigger
language plpgsql
security definer
set search_path = '' as $$
declare
  v_consent boolean;
  v_unsubscribed boolean;
begin
  if new.direction <> 'outbound' then
    return new;
  end if;
  if new.status not in ('sent', 'delivered', 'replied') and new.sent_at is null then
    return new;
  end if;
  select l.consent_given, l.unsubscribed
    into v_consent, v_unsubscribed
    from public.leads l
   where l.id = new.lead_id;
  if not found then
    raise exception 'Consent required (403): the lead does not exist';
  end if;
  if v_consent is not true then
    raise exception 'Consent required (403): consent_given is false for this lead';
  end if;
  if v_unsubscribed is true then
    raise exception 'Consent required (403): the lead has unsubscribed';
  end if;
  return new;
end;
$$;

drop trigger if exists trg_messages_lead_consent on public.messages;
create trigger trg_messages_lead_consent
  before insert or update on public.messages
  for each row execute function public.messages_require_lead_consent();

-- -- 4. The tenant data registry ------------------------------
-- One row per tenant-owned table. `scope_kind` = 'direct' when the table
-- carries a workspace_id column, 'hop' when it is reached through the
-- parent tables listed in `hop_chain` (the deepest hop first).
create table if not exists public.tenant_data_tables (
  table_name text primary key,
  scope_kind text not null check (scope_kind in ('direct', 'hop')),
  hop_chain jsonb not null default '[]'::jsonb,
  primary_key text[] not null default array['id'],
  created_at_column text,
  soft_delete_column text,
  retention_managed boolean not null default true,
  erasure_managed boolean not null default true,
  created_at timestamptz not null default now()
);

alter table public.tenant_data_tables
  add column if not exists primary_key text[] not null default array['id'];

insert into public.tenant_data_tables (
  table_name, scope_kind, hop_chain, primary_key, created_at_column, soft_delete_column, retention_managed, erasure_managed
)
values
  ('api_access_log', 'direct', '[]'::jsonb, array['id'], 'created_at', 'deleted_at', true, true),
  ('api_keys', 'direct', '[]'::jsonb, array['id'], 'created_at', 'deleted_at', true, true),
  ('assumptions', 'hop', '["startups"]'::jsonb, array['id'], 'created_at', 'deleted_at', true, true),
  ('audit_trail', 'direct', '[]'::jsonb, array['id'], 'created_at', 'deleted_at', false, true),
  ('continuity_memory', 'direct', '[]'::jsonb, array['id'], 'created_at', 'deleted_at', true, true),
  ('decisions', 'hop', '["startups"]'::jsonb, array['id'], 'created_at', 'deleted_at', true, true),
  ('evidence', 'hop', '["startups"]'::jsonb, array['id'], 'collected_at', 'deleted_at', true, true),
  ('experiments', 'hop', '["startups"]'::jsonb, array['id'], 'created_at', 'deleted_at', true, true),
  ('improvement_signals', 'direct', '[]'::jsonb, array['id'], 'created_at', 'deleted_at', true, true),
  ('improvement_weekly_reports', 'direct', '[]'::jsonb, array['id'], 'generated_at', 'deleted_at', true, true),
  ('leads', 'hop', '["startups"]'::jsonb, array['id'], 'created_at', 'deleted_at', true, true),
  ('messages', 'hop', '["startups","leads"]'::jsonb, array['id'], 'created_at', 'deleted_at', true, true),
  ('prospects', 'hop', '["startups"]'::jsonb, array['id'], 'created_at', 'deleted_at', true, true),
  ('startups', 'direct', '[]'::jsonb, array['id'], 'created_at', 'deleted_at', true, true),
  ('tenant_custom_packs', 'direct', '[]'::jsonb, array['id'], 'created_at', 'deleted_at', true, true),
  ('tenant_customizations', 'direct', '[]'::jsonb, array['workspace_id'], 'updated_at', 'deleted_at', true, true),
  ('trace_events', 'direct', '[]'::jsonb, array['id'], 'created_at', 'deleted_at', true, true),
  ('webhook_deliveries', 'hop', '["webhook_subscriptions"]'::jsonb, array['id'], 'created_at', 'deleted_at', true, true),
  ('webhook_subscriptions', 'direct', '[]'::jsonb, array['id'], 'created_at', 'deleted_at', true, true),
  ('workspace_invites', 'direct', '[]'::jsonb, array['id'], 'created_at', 'deleted_at', true, true),
  ('workspace_pack_settings', 'direct', '[]'::jsonb, array['id'], 'enabled_at', 'deleted_at', true, true),
  ('workspace_team_members', 'hop', '["workspace_teams"]'::jsonb, array['team_id','user_id'], 'added_at', 'deleted_at', true, true),
  ('workspace_teams', 'direct', '[]'::jsonb, array['id'], 'created_at', 'deleted_at', true, true),
  ('workspace_usage_limits', 'direct', '[]'::jsonb, array['workspace_id','scope_type','scope_id'], 'created_at', 'deleted_at', true, true)
on conflict (table_name) do update
  set scope_kind = excluded.scope_kind,
      hop_chain = excluded.hop_chain,
      primary_key = excluded.primary_key,
      created_at_column = excluded.created_at_column,
      soft_delete_column = excluded.soft_delete_column,
      retention_managed = excluded.retention_managed,
      erasure_managed = excluded.erasure_managed;

-- -- 5. Right to Erasure (Req 11.3) ---------------------------
create table if not exists public.erasure_requests (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete cascade,
  requested_by uuid not null references auth.users(id) on delete restrict,
  requested_at timestamptz not null default now(),
  soft_deleted_at timestamptz,
  hard_delete_due_at timestamptz not null,
  status text not null default 'requested'
    check (status in ('requested', 'soft_deleted', 'completed', 'confirmed')),
  confirmation_email text,
  confirmation_sent_at timestamptz,
  completed_at timestamptz,
  deleted_tables jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists idx_erasure_requests_workspace
  on public.erasure_requests (workspace_id, requested_at desc);
create index if not exists idx_erasure_requests_status
  on public.erasure_requests (status, hard_delete_due_at);

create table if not exists public.erasure_queue (
  id uuid primary key default gen_random_uuid(),
  request_id uuid not null unique references public.erasure_requests(id) on delete cascade,
  workspace_id uuid not null references workspaces(id) on delete cascade,
  queued_at timestamptz not null default now(),
  due_at timestamptz not null,
  status text not null default 'queued'
    check (status in ('queued', 'processing', 'done', 'failed')),
  attempts int not null default 0,
  last_error text,
  created_at timestamptz not null default now()
);

create index if not exists idx_erasure_queue_due
  on public.erasure_queue (status, due_at);

alter table public.erasure_requests enable row level security;
alter table public.erasure_queue enable row level security;

drop policy if exists "erasure_requests_select" on public.erasure_requests;
create policy "erasure_requests_select" on public.erasure_requests for select to authenticated
  using (private.is_workspace_member(workspace_id));

drop policy if exists "erasure_requests_insert" on public.erasure_requests;
create policy "erasure_requests_insert" on public.erasure_requests for insert to authenticated
  with check (private.workspace_role(workspace_id) in ('owner', 'admin'));

drop policy if exists "erasure_requests_update" on public.erasure_requests;
create policy "erasure_requests_update" on public.erasure_requests for update to authenticated
  using (private.workspace_role(workspace_id) in ('owner', 'admin'))
  with check (private.workspace_role(workspace_id) in ('owner', 'admin'));

drop policy if exists "erasure_queue_select" on public.erasure_queue;
create policy "erasure_queue_select" on public.erasure_queue for select to authenticated
  using (private.is_workspace_member(workspace_id));

-- -- 6. Soft delete columns -----------------------------------
-- The staged erasure marks the rows first and removes them later. Every tenant
-- table needs the column: a table without one cannot be staged and would be
-- destroyed during the request instead of after the 30 day deadline.
-- (continuity_memory already had deleted_at from the Right to Forget work).
alter table public.api_access_log add column if not exists deleted_at timestamptz;
alter table public.api_keys add column if not exists deleted_at timestamptz;
alter table public.assumptions add column if not exists deleted_at timestamptz;
alter table public.audit_trail add column if not exists deleted_at timestamptz;
alter table public.decisions add column if not exists deleted_at timestamptz;
alter table public.evidence add column if not exists deleted_at timestamptz;
alter table public.experiments add column if not exists deleted_at timestamptz;
alter table public.improvement_signals add column if not exists deleted_at timestamptz;
alter table public.improvement_weekly_reports add column if not exists deleted_at timestamptz;
alter table public.leads add column if not exists deleted_at timestamptz;
alter table public.messages add column if not exists deleted_at timestamptz;
alter table public.prospects add column if not exists deleted_at timestamptz;
alter table public.startups add column if not exists deleted_at timestamptz;
alter table public.tenant_custom_packs add column if not exists deleted_at timestamptz;
alter table public.tenant_customizations add column if not exists deleted_at timestamptz;
alter table public.trace_events add column if not exists deleted_at timestamptz;
alter table public.webhook_deliveries add column if not exists deleted_at timestamptz;
alter table public.webhook_subscriptions add column if not exists deleted_at timestamptz;
alter table public.workspace_invites add column if not exists deleted_at timestamptz;
alter table public.workspace_pack_settings add column if not exists deleted_at timestamptz;
alter table public.workspace_team_members add column if not exists deleted_at timestamptz;
alter table public.workspace_teams add column if not exists deleted_at timestamptz;
alter table public.workspace_usage_limits add column if not exists deleted_at timestamptz;

create index if not exists idx_api_access_log_deleted on public.api_access_log (deleted_at);
create index if not exists idx_improvement_signals_deleted on public.improvement_signals (deleted_at);
create index if not exists idx_leads_deleted on public.leads (deleted_at);
create index if not exists idx_messages_deleted on public.messages (deleted_at);
create index if not exists idx_prospects_deleted on public.prospects (deleted_at);
create index if not exists idx_trace_events_deleted on public.trace_events (deleted_at);
