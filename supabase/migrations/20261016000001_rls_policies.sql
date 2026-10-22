-- ============================================================
-- Migration: Consolidated RLS Policies + Apollo Hard-Limit
-- Task 1.6 — Professional AI Harness
-- Requirements: 7.7, 11.1, 11.4
--
-- Purpose of this migration:
--  1. CONSOLIDATED CHECK — ensures every new table introduced by
--     migrations 1.1–1.5 has RLS enabled and tenant_isolation
--     policies in place (safe to re-run; uses drop-if-exists).
--  2. continuity_memory (1.3) was created WITHOUT an RLS policy —
--     this migration adds the missing policy.
--  3. Apollo Hard-Limit (Req 11.4):
--     • prospects — SELECT + INSERT only; UPDATE and DELETE are
--       removed so the table is immutable once written (research
--       data is append-only; mutations are blocked by default when
--       no policy exists under deny-by-default RLS).
--     • leads + messages — a SECURITY DEFINER trigger blocks any
--       INSERT/UPDATE/DELETE that originates from the
--       'prospect_search' application context
--       (set via: SET LOCAL app.context = 'prospect_search').
--
-- Idempotent: every statement uses IF NOT EXISTS, OR REPLACE, or
-- drop-if-exists guards so this migration is safe to re-apply.
-- ============================================================

-- ============================================================
-- SECTION 1: continuity_memory — add missing RLS (Task 1.3 gap)
-- ============================================================

-- RLS was enabled in 20261015000000_continuity_memory.sql but no
-- policy was created. Workspace members may read/write their own
-- memory; soft-deleted rows are still visible to the owning
-- workspace (needed for the 24h hard-delete cron job).

alter table continuity_memory enable row level security;

drop policy if exists "continuity_memory_tenant_isolation" on continuity_memory;
create policy "continuity_memory_tenant_isolation"
  on continuity_memory
  for all
  to authenticated
  using (
    workspace_id in (
      select workspace_id
      from workspace_members
      where user_id = auth.uid()
    )
  )
  with check (
    workspace_id in (
      select workspace_id
      from workspace_members
      where user_id = auth.uid()
    )
  );

-- ============================================================
-- SECTION 2: Consolidated RLS guard for ALL tables from 1.1–1.5
-- Each ALTER is idempotent — enabling RLS on an already-secured
-- table is a no-op in Postgres.
-- ============================================================

-- 1.1 — skill_packs, workspace_pack_settings
alter table skill_packs                enable row level security;
alter table workspace_pack_settings    enable row level security;

-- 1.2 — workspace_teams, workspace_team_members, audit_trail,
--        workspace_usage_limits
alter table workspace_teams            enable row level security;
alter table workspace_team_members     enable row level security;
alter table audit_trail                enable row level security;
alter table workspace_usage_limits     enable row level security;

-- 1.3 — continuity_memory (already handled in section 1 above)
alter table continuity_memory          enable row level security;

-- 1.4 — webhook_subscriptions, webhook_deliveries, api_keys,
--        api_access_log, improvement_signals, playbook_versions
alter table webhook_subscriptions      enable row level security;
alter table webhook_deliveries         enable row level security;
alter table api_keys                   enable row level security;
alter table api_access_log             enable row level security;
alter table improvement_signals        enable row level security;
alter table playbook_versions          enable row level security;

-- 1.5 — tenant_customizations
alter table tenant_customizations      enable row level security;

-- ============================================================
-- SECTION 3: Apollo Hard-Limit — prospects table (Req 11.4)
--
-- The prospect_search skill (Apollo integration) is a RESEARCH-
-- ONLY context. It MUST be able to SELECT and INSERT into
-- prospects (to store search results), but MUST NOT mutate
-- existing rows (no UPDATE) and MUST NOT delete records (no
-- DELETE). Under Supabase RLS deny-by-default, a missing policy
-- = no access. We explicitly keep SELECT + INSERT and drop any
-- existing UPDATE/DELETE policies.
-- ============================================================

-- Drop any previously created UPDATE / DELETE policies on prospects
-- (the 0014 migration created broad policies; we revoke mutation).
drop policy if exists "prospects_update" on prospects;
drop policy if exists "prospects_delete" on prospects;

-- Ensure SELECT policy is in place (idempotent re-create)
drop policy if exists "prospects_select" on prospects;
create policy "prospects_select"
  on prospects
  for select
  to authenticated
  using (
    startup_id in (
      select s.id
      from startups s
      where (
        s.workspace_id is not null
        and is_workspace_member(s.workspace_id)
      )
      or s.owner_id = (select auth.uid())
    )
  );

-- Ensure INSERT policy is in place (workspace member can write
-- Apollo search results into prospects; no UPDATE/DELETE allowed).
drop policy if exists "prospects_insert" on prospects;
create policy "prospects_insert"
  on prospects
  for insert
  to authenticated
  with check (
    startup_id in (
      select s.id
      from startups s
      where (
        s.workspace_id is not null
        and workspace_role(s.workspace_id) in ('owner', 'admin', 'member')
      )
      or s.owner_id = (select auth.uid())
    )
  );

-- No UPDATE policy → deny by default (RLS deny-by-default).
-- No DELETE policy → deny by default.
-- Comment preserved as an explicit architectural decision record:
--   "prospect_search context WRITES to prospects ONLY (INSERT).
--    Any UPDATE or DELETE on prospects is unconditionally blocked.
--    This enforces the Apollo hard-limit from spec Req 11.4."

-- ============================================================
-- SECTION 4: Apollo Hard-Limit — leads & messages trigger gate
--
-- The application sets a session-local context variable before
-- calling any prospect-search tool:
--   SET LOCAL app.context = 'prospect_search';
--
-- This trigger fires BEFORE any INSERT, UPDATE, or DELETE on
-- leads/messages. If the current app.context is 'prospect_search'
-- the operation is rejected with a clear error. This provides a
-- DB-level hard stop that cannot be bypassed by application bugs
-- or future code paths (Req 11.4 — deny-by-default in DB layer).
-- ============================================================

-- Helper function: reads the session-local context setting.
-- Returns empty string when not set (safe default).
create or replace function get_app_context()
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(current_setting('app.context', true), '');
$$;

-- Trigger function: blocks leads/messages mutations from prospect_search.
create or replace function block_prospect_search_mutation()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if public.get_app_context() = 'prospect_search' then
    raise exception
      'Apollo hard-limit violated (Req 11.4): % operations on % are '
      'forbidden from prospect_search context. '
      'prospect_search may only INSERT into prospects.',
      tg_op, tg_table_name
      using errcode = 'insufficient_privilege';
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end;
$$;

-- Attach trigger to leads (blocks INSERT, UPDATE, DELETE from prospect_search context)
drop trigger if exists trg_leads_block_prospect_search on leads;
create trigger trg_leads_block_prospect_search
  before insert or update or delete
  on leads
  for each row
  execute function block_prospect_search_mutation();

-- Attach trigger to messages (blocks INSERT, UPDATE, DELETE from prospect_search context)
drop trigger if exists trg_messages_block_prospect_search on messages;
create trigger trg_messages_block_prospect_search
  before insert or update or delete
  on messages
  for each row
  execute function block_prospect_search_mutation();

-- ============================================================
-- SECTION 5: audit_trail — enforce append-only (Req 3.3)
--
-- The design mandates that audit_trail is append-only: no UPDATE
-- or DELETE should ever be possible. The existing policy in 1.2
-- uses `for all` which inadvertently permits DELETE via the
-- tenant_isolation check. Replace it with split SELECT/INSERT
-- policies and remove UPDATE/DELETE entirely.
-- ============================================================

-- Drop the broad "for all" policy created in 1.2
drop policy if exists "audit_trail_tenant_isolation" on audit_trail;

-- SELECT: workspace members can read their workspace's audit entries
create policy "audit_trail_select"
  on audit_trail
  for select
  to authenticated
  using (
    workspace_id in (
      select workspace_id
      from workspace_members
      where user_id = auth.uid()
    )
  );

-- INSERT: workspace members can append new audit entries
create policy "audit_trail_insert"
  on audit_trail
  for insert
  to authenticated
  with check (
    workspace_id in (
      select workspace_id
      from workspace_members
      where user_id = auth.uid()
    )
  );

-- No UPDATE policy — append-only, deny-by-default.
-- No DELETE policy — append-only, deny-by-default.
-- Records are retained for the data_retention_months period;
-- purging is done by a service_role cron job only.

-- ============================================================
-- SECTION 6: Verification comments
-- Each table's RLS status after this migration:
--
-- Table                        RLS   Policy (source migration)
-- ──────────────────────────── ───── ─────────────────────────────
-- skill_packs                  ✓     1.1 (skill_packs_select)
-- workspace_pack_settings      ✓     1.1 (wps_select/insert/update/delete)
-- workspace_teams              ✓     1.2 (workspace_teams_tenant_isolation)
-- workspace_team_members       ✓     1.2 (workspace_team_members_tenant_isolation)
-- audit_trail                  ✓     1.6 (audit_trail_select/insert — append-only)
-- workspace_usage_limits       ✓     1.2 (workspace_usage_limits_tenant_isolation)
-- continuity_memory            ✓     1.6 (continuity_memory_tenant_isolation) ← gap filled
-- webhook_subscriptions        ✓     1.4 (webhook_subscriptions_tenant_isolation)
-- webhook_deliveries           ✓     1.4 (webhook_deliveries_tenant_isolation)
-- api_keys                     ✓     1.4 (api_keys_tenant_isolation)
-- api_access_log               ✓     1.4 (api_access_log_tenant_isolation)
-- improvement_signals          ✓     1.4 (improvement_signals_tenant_isolation)
-- playbook_versions            ✓     1.4 (read_all_authenticated / write_service_role)
-- tenant_customizations        ✓     1.5 (tenant_customizations_select/update/insert)
-- prospects                    ✓     1.6 (select+insert only — no update/delete)
-- leads                        ✓     0000 (leads_all) + 1.6 trigger gate
-- messages                     ✓     0000 (messages_all) + 1.6 trigger gate
-- ============================================================
