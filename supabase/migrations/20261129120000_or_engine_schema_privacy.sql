-- OR Engine persistence, workspace fencing, erasure coordination, and privacy gates.
-- Additive only. This migration is local implementation work and must not be
-- applied to a live database until the explicit retention policy gates below
-- have been approved and a production backfill preflight has been reviewed.

create schema if not exists extensions;
create extension if not exists pgcrypto with schema extensions;
create schema if not exists private;

-- Add tenant-aware candidate key so queue request/workspace linkage cannot
-- point across tenants even if an application bug supplies mismatched IDs.
create unique index if not exists uq_erasure_requests_workspace_id
  on public.erasure_requests (workspace_id, id);
do $$ begin
  if not exists (
    select 1 from pg_constraint
     where conname = 'erasure_queue_workspace_request_fkey'
       and conrelid = 'public.erasure_queue'::regclass
  ) then
    alter table public.erasure_queue
      add constraint erasure_queue_workspace_request_fkey
      foreign key (workspace_id, request_id)
      references public.erasure_requests (workspace_id, id) on delete cascade;
  end if;
end $$;

-- Global privacy controls start closed. OR admission is disabled until the
-- product/privacy owner records a versioned retention basis for tenant records,
-- reports/decisions, and hashed admission tombstones.
create table if not exists public.or_privacy_controls (
  singleton_key text primary key check (singleton_key = 'global'),
  tenant_retention_policy_version text,
  tenant_retention_approved_at timestamptz,
  tenant_retention_months integer,
  report_retention_months integer,
  decision_retention_months integer,
  report_decision_policy_version text,
  report_decision_approved_at timestamptz,
  report_erasure_mode text check (report_erasure_mode is null or report_erasure_mode in ('erase', 'retain', 'anonymize')),
  decision_erasure_mode text check (decision_erasure_mode is null or decision_erasure_mode in ('erase', 'retain', 'anonymize')),
  report_decision_erasure_policy_version text,
  report_decision_erasure_approved_at timestamptz,
  tombstone_retention_months integer,
  tombstone_policy_version text,
  tombstone_approved_at timestamptz,
  updated_at timestamptz not null default now(),
  check (report_retention_months is null or report_retention_months > 0),
  check (decision_retention_months is null or decision_retention_months > 0),
  check (tombstone_retention_months is null or tombstone_retention_months > 0),
  check (tenant_retention_months is null or tenant_retention_months > 0),
  check ((tenant_retention_approved_at is null) = (tenant_retention_policy_version is null)),
  check ((report_decision_approved_at is null) = (report_decision_policy_version is null)),
  check ((report_decision_erasure_approved_at is null) = (report_decision_erasure_policy_version is null)),
  check ((tombstone_approved_at is null) = (tombstone_policy_version is null)),
  check (report_decision_approved_at is null or
    (report_retention_months is not null and decision_retention_months is not null)),
  check (report_decision_erasure_approved_at is null or
    (report_erasure_mode is not null and decision_erasure_mode is not null)),
  check (tenant_retention_approved_at is null or tenant_retention_months is not null),
  check (tombstone_approved_at is null or tombstone_retention_months is not null),
  check (tenant_retention_policy_version is null or length(btrim(tenant_retention_policy_version)) > 0),
  check (report_decision_policy_version is null or length(btrim(report_decision_policy_version)) > 0),
  check (report_decision_erasure_policy_version is null or length(btrim(report_decision_erasure_policy_version)) > 0),
  check (tombstone_policy_version is null or length(btrim(tombstone_policy_version)) > 0)
);
insert into public.or_privacy_controls (singleton_key)
values ('global')
on conflict (singleton_key) do nothing;

-- Global registry contains typed metadata only. There are no executable
-- expressions, scripts, module names, URLs, or arbitrary solver options.
create table if not exists public.or_model_library (
  id uuid primary key default gen_random_uuid(),
  model_key text not null check (model_key ~ '^[a-z][a-z0-9_]{0,79}$'),
  model_version text not null check (model_version ~ '^[0-9]+\.[0-9]+\.[0-9]+$'),
  family text not null check (family in ('allocation_lp', 'portfolio_mip', 'mcda_wsm')),
  profile_digest text not null check (profile_digest ~ '^sha256:[a-f0-9]{64}$'),
  state text not null default 'draft' check (state in ('draft', 'approved', 'retired')),
  max_variables integer not null check (max_variables between 1 and 500),
  max_constraints integer not null check (max_constraints between 1 and 1000),
  max_deadline_ms integer not null check (max_deadline_ms between 100 and 20000),
  max_magnitude numeric not null check (max_magnitude > 0 and max_magnitude <= 1000000000000),
  absolute_tolerance numeric not null check (absolute_tolerance > 0),
  relative_tolerance numeric not null check (relative_tolerance >= 0),
  integrality_tolerance numeric not null check (integrality_tolerance >= 0 and integrality_tolerance < 0.5),
  tie_tolerance numeric not null check (tie_tolerance >= 0),
  display_decimals integer not null check (display_decimals between 0 and 12),
  zero_objective_gap_policy text not null check (zero_objective_gap_policy in ('absolute', 'reject_nonzero_gap')),
  wsm_normalization_version text,
  approved_by uuid references auth.users(id) on delete set null,
  approved_at timestamptz,
  retired_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (model_key, model_version),
  check ((family = 'mcda_wsm') = (wsm_normalization_version is not null)),
  check ((state in ('approved', 'retired')) = (approved_at is not null)),
  check ((state = 'retired') = (retired_at is not null))
);
create index if not exists idx_or_model_library_state
  on public.or_model_library (state, model_key, model_version);

create table if not exists public.or_model_registry_audit (
  id uuid primary key default gen_random_uuid(),
  model_key text not null,
  model_version text not null,
  action text not null check (action in ('created', 'updated', 'approved', 'retired')),
  actor_id uuid references auth.users(id) on delete set null,
  profile_digest text check (profile_digest is null or profile_digest ~ '^sha256:[a-f0-9]{64}$'),
  created_at timestamptz not null default now()
);
create index if not exists idx_or_model_registry_audit_model
  on public.or_model_registry_audit (model_key, model_version, created_at desc);

create or replace function private.or_audit_model_library_change()
returns trigger
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_action text;
begin
  if tg_op = 'INSERT' then
    if new.state = 'retired' then
      raise exception using errcode = '23514', message = 'Models must be retired from an existing version';
    end if;
    if new.state = 'approved' and new.approved_by is null then
      raise exception using errcode = '23514', message = 'Model approval requires an actor';
    end if;
    v_action := case when new.state = 'approved' then 'approved' else 'created' end;
  elsif old.state in ('approved', 'retired') then
    if old.state = 'retired' then
      if new.state <> 'retired'
         or (new.approved_by is not null and new.approved_by is distinct from old.approved_by)
         or (to_jsonb(old) - 'updated_at' - 'approved_by')
            <> (to_jsonb(new) - 'updated_at' - 'approved_by') then
        raise exception using errcode = '55000', message = 'Retired model versions are immutable';
      end if;
      v_action := 'updated';
    elsif new.state = 'approved' then
      if (new.approved_by is not null and new.approved_by is distinct from old.approved_by)
         or (to_jsonb(old) - 'updated_at' - 'approved_by')
         <> (to_jsonb(new) - 'updated_at' - 'approved_by') then
        raise exception using errcode = '55000', message = 'Approved model versions are immutable';
      end if;
      v_action := 'updated';
    elsif new.state = 'retired' then
      if (new.approved_by is not null and new.approved_by is distinct from old.approved_by)
         or (to_jsonb(old) - 'state' - 'retired_at' - 'updated_at' - 'approved_by')
         <> (to_jsonb(new) - 'state' - 'retired_at' - 'updated_at' - 'approved_by') then
        raise exception using errcode = '55000', message = 'Approved model versions are immutable';
      end if;
      v_action := 'retired';
    else
      raise exception using errcode = '55000', message = 'Approved model versions cannot return to draft';
    end if;
  elsif new.state = 'approved' then
    if new.approved_by is null then
      raise exception using errcode = '23514', message = 'Model approval requires an actor';
    end if;
    v_action := 'approved';
  else
    v_action := 'updated';
  end if;

  insert into public.or_model_registry_audit (
    model_key, model_version, action, actor_id, profile_digest
  ) values (
    new.model_key, new.model_version, v_action, coalesce(auth.uid(), new.approved_by), new.profile_digest
  );
  return new;
end;
$$;
revoke all on function private.or_audit_model_library_change() from public, anon, authenticated;
drop trigger if exists trg_or_model_library_audit on public.or_model_library;
create trigger trg_or_model_library_audit
  after insert or update on public.or_model_library
  for each row execute function private.or_audit_model_library_change();

-- This global tombstone stores only a one-way digest of the workspace UUID.
-- There is intentionally no workspace FK and no cascade path from erasure or
-- tenant retention sweeps. The table remains empty while its policy is pending.
create table if not exists public.or_workspace_admission_tombstones (
  id uuid primary key default gen_random_uuid(),
  workspace_digest text not null unique check (workspace_digest ~ '^[a-f0-9]{64}$'),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  policy_version text not null,
  check (expires_at > created_at)
);
create index if not exists idx_or_tombstone_expiry
  on public.or_workspace_admission_tombstones (expires_at);

-- One durable fence per tenant. The default quota of zero is fail-closed; a
-- server-side entitlement path must set it only after approvals/configuration.
create table if not exists public.or_workspace_fences (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null unique references public.workspaces(id) on delete cascade,
  state text not null default 'active' check (state in ('active', 'deleting', 'deleted')),
  generation bigint not null default 0 check (generation >= 0),
  admissions_total bigint not null default 0 check (admissions_total >= 0),
  monthly_quota_limit integer not null default 0 check (monthly_quota_limit >= 0),
  quota_month date not null default date_trunc('month', now())::date,
  monthly_run_count integer not null default 0 check (monthly_run_count >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (workspace_id, id)
);
create index if not exists idx_or_workspace_fences_state
  on public.or_workspace_fences (state, updated_at desc);

create table if not exists public.or_requests (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  created_by uuid references auth.users(id) on delete set null,
  idempotency_key text not null check (length(idempotency_key) between 16 and 128),
  canonical_solve_key text not null check (canonical_solve_key ~ '^sha256:[a-f0-9]{64}$'),
  spec_digest text not null check (spec_digest ~ '^sha256:[a-f0-9]{64}$'),
  model_key text not null,
  model_version text not null,
  profile_digest text not null check (profile_digest ~ '^sha256:[a-f0-9]{64}$'),
  state text not null default 'accepted' check (state in ('accepted', 'running', 'completed', 'failed', 'cancelled')),
  created_at timestamptz not null default now(),
  deleted_at timestamptz,
  unique (workspace_id, id),
  unique (workspace_id, idempotency_key)
);
create index if not exists idx_or_requests_workspace_created
  on public.or_requests (workspace_id, created_at desc);

create table if not exists public.or_problem_specs (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  request_id uuid not null,
  spec_digest text not null check (spec_digest ~ '^sha256:[a-f0-9]{64}$'),
  spec_version integer not null check (spec_version > 0),
  canonical_spec jsonb not null check (jsonb_typeof(canonical_spec) = 'object'),
  created_at timestamptz not null default now(),
  deleted_at timestamptz,
  unique (workspace_id, id),
  unique (workspace_id, request_id),
  unique (workspace_id, request_id, id),
  foreign key (workspace_id, request_id)
    references public.or_requests (workspace_id, id) on delete cascade
);
create index if not exists idx_or_problem_specs_workspace_created
  on public.or_problem_specs (workspace_id, created_at desc);

create table if not exists public.or_runs (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  request_id uuid not null,
  problem_spec_id uuid not null,
  fence_generation bigint not null check (fence_generation >= 0),
  attempt_id uuid not null,
  input_digest text not null check (input_digest ~ '^sha256:[a-f0-9]{64}$'),
  state text not null default 'queued' check (state in ('queued', 'running', 'completed', 'failed', 'cancelled', 'verification_failed')),
  solver_status text,
  solver_version text,
  response_digest text check (response_digest is null or response_digest ~ '^sha256:[a-f0-9]{64}$'),
  solver_response jsonb check (solver_response is null or jsonb_typeof(solver_response) = 'object'),
  started_at timestamptz,
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  deleted_at timestamptz,
  unique (workspace_id, id),
  unique (workspace_id, request_id, id),
  foreign key (workspace_id, request_id)
    references public.or_requests (workspace_id, id) on delete cascade,
  foreign key (workspace_id, request_id, problem_spec_id)
    references public.or_problem_specs (workspace_id, request_id, id) on delete cascade
);
create index if not exists idx_or_runs_workspace_created
  on public.or_runs (workspace_id, created_at desc);
create index if not exists idx_or_runs_workspace_state
  on public.or_runs (workspace_id, state, created_at);

create table if not exists public.or_jobs (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  request_id uuid not null,
  run_id uuid not null,
  attempt_id uuid not null,
  status text not null default 'queued' check (status in ('queued', 'running', 'cancel_requested', 'done', 'failed', 'cancelled')),
  attempts integer not null default 0 check (attempts >= 0),
  lease_expires_at timestamptz,
  queued_at timestamptz not null default now(),
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  deleted_at timestamptz,
  unique (workspace_id, id),
  unique (workspace_id, request_id, run_id),
  foreign key (workspace_id, request_id)
    references public.or_requests (workspace_id, id) on delete cascade,
  foreign key (workspace_id, request_id, run_id)
    references public.or_runs (workspace_id, request_id, id) on delete cascade
);
create index if not exists idx_or_jobs_due
  on public.or_jobs (status, queued_at) where deleted_at is null;
create index if not exists idx_or_jobs_workspace_created
  on public.or_jobs (workspace_id, created_at desc);

create table if not exists public.or_reports (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  run_id uuid not null,
  report_version text not null,
  report_digest text not null check (report_digest ~ '^sha256:[a-f0-9]{64}$'),
  report_document jsonb not null check (jsonb_typeof(report_document) = 'object'),
  created_at timestamptz not null default now(),
  deleted_at timestamptz,
  unique (workspace_id, id),
  unique (workspace_id, run_id),
  foreign key (workspace_id, run_id)
    references public.or_runs (workspace_id, id) on delete cascade
);
create index if not exists idx_or_reports_workspace_created
  on public.or_reports (workspace_id, created_at desc);

create table if not exists public.or_decisions (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  report_id uuid not null,
  decision_state text not null check (decision_state in ('accepted', 'modified', 'rejected')),
  decided_by uuid references auth.users(id) on delete set null,
  decision_digest text not null check (decision_digest ~ '^sha256:[a-f0-9]{64}$'),
  created_at timestamptz not null default now(),
  deleted_at timestamptz,
  unique (workspace_id, id),
  foreign key (workspace_id, report_id)
    references public.or_reports (workspace_id, id) on delete cascade
);
create index if not exists idx_or_decisions_workspace_created
  on public.or_decisions (workspace_id, created_at desc);

create table if not exists public.or_outcomes (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  decision_id uuid not null,
  outcome_at timestamptz not null,
  outcome_digest text not null check (outcome_digest ~ '^sha256:[a-f0-9]{64}$'),
  outcome_metrics jsonb not null check (jsonb_typeof(outcome_metrics) = 'object'),
  created_at timestamptz not null default now(),
  deleted_at timestamptz,
  unique (workspace_id, id),
  foreign key (workspace_id, decision_id)
    references public.or_decisions (workspace_id, id) on delete cascade
);
create index if not exists idx_or_outcomes_workspace_created
  on public.or_outcomes (workspace_id, created_at desc);

-- Tenant registry extension. OR records remain disabled until retention approval.
insert into public.tenant_data_tables (
  table_name, scope_kind, hop_chain, primary_key, created_at_column,
  soft_delete_column, retention_managed, erasure_managed
)
values
  ('or_decisions', 'direct', '[]'::jsonb, array['id'], 'created_at', 'deleted_at', false, true),
  ('or_jobs', 'direct', '[]'::jsonb, array['id'], 'created_at', 'deleted_at', false, true),
  ('or_outcomes', 'direct', '[]'::jsonb, array['id'], 'created_at', 'deleted_at', false, true),
  ('or_problem_specs', 'direct', '[]'::jsonb, array['id'], 'created_at', 'deleted_at', false, true),
  ('or_reports', 'direct', '[]'::jsonb, array['id'], 'created_at', 'deleted_at', false, true),
  ('or_requests', 'direct', '[]'::jsonb, array['id'], 'created_at', 'deleted_at', false, true),
  ('or_runs', 'direct', '[]'::jsonb, array['id'], 'created_at', 'deleted_at', false, true),
  -- The fence is a control row; keep it until the workspace cascade after the
  -- tombstone commits, rather than erasing it as tenant content.
  ('or_workspace_fences', 'direct', '[]'::jsonb, array['id'], 'created_at', null, false, false)
on conflict (table_name) do update
  set scope_kind = excluded.scope_kind,
      hop_chain = excluded.hop_chain,
      primary_key = excluded.primary_key,
      created_at_column = excluded.created_at_column,
      soft_delete_column = excluded.soft_delete_column,
      retention_managed = excluded.retention_managed,
      erasure_managed = excluded.erasure_managed;

-- All OR tenant tables are server-only and have no anon/authenticated policies.
do $$
declare
  v_table text;
begin
  foreach v_table in array array[
    'or_workspace_fences', 'or_requests', 'or_problem_specs', 'or_runs',
    'or_jobs', 'or_reports', 'or_decisions', 'or_outcomes'
  ] loop
    execute format('alter table public.%I enable row level security', v_table);
    execute format('revoke all on table public.%I from public, anon, authenticated', v_table);
    execute format('grant all on table public.%I to service_role', v_table);
  end loop;
end;
$$;
revoke insert, update, delete, truncate on table public.or_workspace_fences from service_role;
grant select on table public.or_workspace_fences to service_role;
alter table public.or_model_library enable row level security;
alter table public.or_model_registry_audit enable row level security;
alter table public.or_workspace_admission_tombstones enable row level security;
alter table public.or_privacy_controls enable row level security;
revoke all on table public.or_model_library, public.or_model_registry_audit,
  public.or_workspace_admission_tombstones, public.or_privacy_controls
  from public, anon, authenticated;
grant all on table public.or_model_library, public.or_model_registry_audit,
  public.or_workspace_admission_tombstones, public.or_privacy_controls
  to service_role;
revoke delete, truncate on table public.or_model_library from service_role;
revoke insert, update, delete, truncate on table public.or_model_registry_audit from service_role;
revoke insert, update, delete, truncate on table public.or_workspace_admission_tombstones,
  public.or_privacy_controls from service_role;
grant select on table public.or_model_library, public.or_model_registry_audit,
  public.or_workspace_admission_tombstones, public.or_privacy_controls to service_role;

create or replace function private.or_workspace_digest(p_workspace_id uuid)
returns text
language sql immutable security definer
set search_path = ''
as $$
  select encode(extensions.digest(p_workspace_id::text, 'sha256'), 'hex');
$$;
revoke all on function private.or_workspace_digest(uuid) from public, anon, authenticated;
grant execute on function private.or_workspace_digest(uuid) to service_role;

-- Legacy preflight is non-destructive and returns counts only. Backfill always
-- fences open requests and records OR activity before any erasure cascade. A
-- completed/confirmed OR request is tombstoned only after policy approval.
create or replace function public.or_backfill_legacy_erasure_fences()
returns jsonb
language plpgsql security definer
set search_path = public, private, extensions, pg_temp
as $$
declare
  v_row record;
  v_tombstone_approved boolean;
  v_tombstone_months integer;
  v_tombstone_version text;
  v_open integer := 0;
  v_completed integer := 0;
  v_tombstoned integer := 0;
  v_pending integer := 0;
begin
  select tombstone_approved_at is not null, tombstone_retention_months,
         tombstone_policy_version
    into v_tombstone_approved, v_tombstone_months, v_tombstone_version
    from public.or_privacy_controls where singleton_key = 'global' for share;

  insert into public.or_workspace_fences (workspace_id, admissions_total)
    select r.workspace_id, count(*)
      from public.or_requests r
     group by r.workspace_id
  on conflict (workspace_id) do update
    set admissions_total = greatest(public.or_workspace_fences.admissions_total, excluded.admissions_total),
        updated_at = now();

  for v_row in
    select distinct on (er.workspace_id) er.workspace_id, er.status,
      (select count(*) from public.or_requests r where r.workspace_id = er.workspace_id) as admissions_total
      from public.erasure_requests er
     where er.status in ('requested', 'soft_deleted', 'completed', 'confirmed')
     order by er.workspace_id,
       case when er.status in ('requested', 'soft_deleted') then 0 else 1 end,
       er.requested_at desc
  loop
    insert into public.or_workspace_fences (workspace_id, state, generation, monthly_quota_limit, admissions_total)
    values (
      v_row.workspace_id,
      case when v_row.status in ('requested', 'soft_deleted') then 'deleting' else 'deleted' end,
      1,
      0,
      v_row.admissions_total
    )
    on conflict (workspace_id) do update
      set state = case
        when public.or_workspace_fences.state = 'deleted' then 'deleted'
        else excluded.state
      end,
      generation = greatest(public.or_workspace_fences.generation, excluded.generation),
      admissions_total = greatest(public.or_workspace_fences.admissions_total, excluded.admissions_total),
      updated_at = now();

    if v_row.status in ('requested', 'soft_deleted') then
      v_open := v_open + 1;
    else
      v_completed := v_completed + 1;
      if v_row.admissions_total > 0 and v_tombstone_approved then
        insert into public.or_workspace_admission_tombstones
          (workspace_digest, expires_at, policy_version)
        values (
          private.or_workspace_digest(v_row.workspace_id),
          now() + make_interval(months => v_tombstone_months),
          v_tombstone_version
        ) on conflict (workspace_digest) do nothing;
        v_tombstoned := v_tombstoned + 1;
      elsif v_row.admissions_total > 0 then
        v_pending := v_pending + 1;
      end if;
    end if;
  end loop;

  return jsonb_build_object(
    'open_fences', v_open,
    'legacy_completed', v_completed,
    'tombstoned', v_tombstoned,
    'privacy_approval_pending', v_pending
  );
end;
$$;
revoke all on function public.or_backfill_legacy_erasure_fences() from public, anon, authenticated;
grant execute on function public.or_backfill_legacy_erasure_fences() to service_role;
select public.or_backfill_legacy_erasure_fences();

-- Admission transaction: entitlement/quota reservation, idempotency, canonical
-- request/spec/run/job insert, and workspace fence are one database transaction.
create or replace function public.or_admit_request(
  p_workspace_id uuid,
  p_actor_id uuid,
  p_request_id uuid,
  p_spec_id uuid,
  p_run_id uuid,
  p_job_id uuid,
  p_attempt_id uuid,
  p_idempotency_key text,
  p_canonical_solve_key text,
  p_spec_digest text,
  p_model_key text,
  p_model_version text,
  p_profile_digest text,
  p_spec_version integer,
  p_problem_spec jsonb
)
returns jsonb
language plpgsql security definer
set search_path = public, private, extensions, pg_temp
as $$
declare
  v_workspace_status text;
  v_fence public.or_workspace_fences%rowtype;
  v_controls public.or_privacy_controls%rowtype;
  v_model public.or_model_library%rowtype;
  v_existing public.or_requests%rowtype;
  v_run_id uuid;
  v_job_id uuid;
  v_quota_month date := date_trunc('month', now())::date;
begin
  select w.status into v_workspace_status
    from public.workspaces w where w.id = p_workspace_id for update;
  if not found or v_workspace_status <> 'active' then
    return jsonb_build_object('status', 'blocked', 'reason', 'WORKSPACE_UNAVAILABLE');
  end if;
  if not exists (
    select 1 from public.workspace_members wm
     where wm.workspace_id = p_workspace_id and wm.user_id = p_actor_id
       and wm.role in ('owner', 'admin')
     for key share
  ) then
    return jsonb_build_object('status', 'blocked', 'reason', 'NOT_AUTHORIZED');
  end if;

  select * into v_controls from public.or_privacy_controls
   where singleton_key = 'global' for share;

  -- Fence and reconcile legacy erasures before any policy or idempotency return.
  insert into public.or_workspace_fences (workspace_id)
  values (p_workspace_id) on conflict (workspace_id) do nothing;
  select * into v_fence from public.or_workspace_fences
   where workspace_id = p_workspace_id for update;

  if exists (
    select 1 from public.erasure_requests er
     where er.workspace_id = p_workspace_id
       and er.status in ('requested', 'soft_deleted')
  ) then
    update public.or_workspace_fences
       set state = 'deleting', generation = generation + 1, updated_at = now()
     where workspace_id = p_workspace_id and state <> 'deleting';
    return jsonb_build_object('status', 'blocked', 'reason', 'ERASURE_IN_PROGRESS');
  end if;
  if exists (
    select 1 from public.erasure_requests er
     where er.workspace_id = p_workspace_id and er.status in ('completed', 'confirmed')
  ) then
    update public.or_workspace_fences
       set state = 'deleted', generation = generation + 1, updated_at = now()
     where workspace_id = p_workspace_id and state <> 'deleted';
    if v_fence.admissions_total > 0 and v_controls.tombstone_approved_at is not null then
      insert into public.or_workspace_admission_tombstones
        (workspace_digest, expires_at, policy_version)
      values (
        private.or_workspace_digest(p_workspace_id),
        now() + make_interval(months => v_controls.tombstone_retention_months),
        v_controls.tombstone_policy_version
      ) on conflict (workspace_digest) do nothing;
    end if;
    return jsonb_build_object('status', 'blocked', 'reason', 'WORKSPACE_ERASED');
  end if;

  if v_controls.tenant_retention_approved_at is null
     or v_controls.report_decision_approved_at is null
     or v_controls.report_decision_erasure_approved_at is null
     or v_controls.report_erasure_mode <> 'erase'
     or v_controls.decision_erasure_mode <> 'erase'
     or v_controls.tombstone_approved_at is null then
    return jsonb_build_object('status', 'blocked', 'reason', 'PRIVACY_POLICY_PENDING');
  end if;
  if exists (
    select 1 from public.or_workspace_admission_tombstones t
     where t.workspace_digest = private.or_workspace_digest(p_workspace_id)
       and t.expires_at > now()
  ) then
    return jsonb_build_object('status', 'blocked', 'reason', 'WORKSPACE_ERASED');
  end if;

  if v_fence.state <> 'active' then
    return jsonb_build_object('status', 'blocked', 'reason', 'WORKSPACE_FENCED');
  end if;

  select * into v_model from public.or_model_library
   where model_key = p_model_key and model_version = p_model_version for share;
  if not found or v_model.state <> 'approved' or v_model.profile_digest <> p_profile_digest
     or v_model.family is distinct from p_problem_spec->>'family' then
    return jsonb_build_object('status', 'blocked', 'reason', 'MODEL_NOT_APPROVED');
  end if;
  if p_spec_digest is null or p_spec_digest !~ '^sha256:[a-f0-9]{64}$'
     or p_canonical_solve_key is null or p_canonical_solve_key !~ '^sha256:[a-f0-9]{64}$'
     or p_profile_digest is null or p_profile_digest !~ '^sha256:[a-f0-9]{64}$'
     or p_spec_version is null or p_spec_version < 1
     or jsonb_typeof(p_problem_spec) is distinct from 'object' then
    return jsonb_build_object('status', 'blocked', 'reason', 'INVALID_ENVELOPE');
  end if;

  select * into v_existing from public.or_requests
   where workspace_id = p_workspace_id and idempotency_key = p_idempotency_key;
  if found then
    if v_existing.canonical_solve_key <> p_canonical_solve_key
       or v_existing.spec_digest <> p_spec_digest
       or v_existing.profile_digest <> p_profile_digest then
      return jsonb_build_object('status', 'conflict', 'reason', 'IDEMPOTENCY_KEY_REUSED');
    end if;
    select r.id, j.id into v_run_id, v_job_id
      from public.or_runs r join public.or_jobs j
        on j.workspace_id = r.workspace_id and j.run_id = r.id
     where r.workspace_id = p_workspace_id and r.request_id = v_existing.id;
    return jsonb_build_object(
      'status', 'duplicate', 'request_id', v_existing.id,
      'run_id', v_run_id, 'job_id', v_job_id,
      'generation', v_fence.generation
    );
  end if;

  if v_fence.quota_month <> v_quota_month then
    update public.or_workspace_fences
       set quota_month = v_quota_month, monthly_run_count = 0, updated_at = now()
     where workspace_id = p_workspace_id
     returning * into v_fence;
  end if;
  if v_fence.monthly_quota_limit <= 0 then
    return jsonb_build_object('status', 'blocked', 'reason', 'QUOTA_NOT_CONFIGURED');
  end if;
  if v_fence.monthly_run_count >= v_fence.monthly_quota_limit then
    return jsonb_build_object('status', 'blocked', 'reason', 'QUOTA_EXCEEDED');
  end if;

  insert into public.or_requests (
    id, workspace_id, created_by, idempotency_key, canonical_solve_key,
    spec_digest, model_key, model_version, profile_digest
  ) values (
    p_request_id, p_workspace_id, p_actor_id, p_idempotency_key,
    p_canonical_solve_key, p_spec_digest, p_model_key, p_model_version, p_profile_digest
  );
  insert into public.or_problem_specs (
    id, workspace_id, request_id, spec_digest, spec_version, canonical_spec
  ) values (
    p_spec_id, p_workspace_id, p_request_id, p_spec_digest, p_spec_version, p_problem_spec
  );
  insert into public.or_runs (
    id, workspace_id, request_id, problem_spec_id, fence_generation,
    attempt_id, input_digest
  ) values (
    p_run_id, p_workspace_id, p_request_id, p_spec_id, v_fence.generation,
    p_attempt_id, p_canonical_solve_key
  );
  insert into public.or_jobs (
    id, workspace_id, request_id, run_id, attempt_id
  ) values (
    p_job_id, p_workspace_id, p_request_id, p_run_id, p_attempt_id
  );
  update public.or_workspace_fences
     set monthly_run_count = monthly_run_count + 1,
         admissions_total = admissions_total + 1,
         updated_at = now()
   where workspace_id = p_workspace_id;
  return jsonb_build_object(
    'status', 'accepted', 'request_id', p_request_id,
    'run_id', p_run_id, 'job_id', p_job_id,
    'generation', v_fence.generation
  );
end;
$$;
revoke all on function public.or_admit_request(uuid, uuid, uuid, uuid, uuid, uuid, uuid, text, text, text, text, text, text, integer, jsonb)
  from public, anon, authenticated;
grant execute on function public.or_admit_request(uuid, uuid, uuid, uuid, uuid, uuid, uuid, text, text, text, text, text, text, integer, jsonb)
  to service_role;

-- Begin legacy/new erasure under the same workspace->fence lock order as OR admission.
create or replace function public.or_begin_erasure(
  p_workspace_id uuid,
  p_actor_id uuid,
  p_request_id uuid,
  p_requested_at timestamptz,
  p_soft_deleted_at timestamptz,
  p_hard_delete_due_at timestamptz,
  p_confirmation_email text
)
returns jsonb
language plpgsql security definer
set search_path = public, private, extensions, pg_temp
as $$
declare
  v_workspace_status text;
  v_fence public.or_workspace_fences%rowtype;
  v_open public.erasure_requests%rowtype;
  v_existing public.erasure_requests%rowtype;
  v_controls public.or_privacy_controls%rowtype;
begin
  select w.status into v_workspace_status from public.workspaces w
   where w.id = p_workspace_id for update;
  if not found then
    return jsonb_build_object('status', 'blocked', 'reason', 'WORKSPACE_NOT_FOUND');
  end if;
  if not exists (
    select 1 from public.workspace_members wm
     where wm.workspace_id = p_workspace_id and wm.user_id = p_actor_id and wm.role = 'owner'
     for key share
  ) then
    return jsonb_build_object('status', 'blocked', 'reason', 'NOT_AUTHORIZED');
  end if;

  insert into public.or_workspace_fences (workspace_id)
  values (p_workspace_id) on conflict (workspace_id) do nothing;
  select * into v_fence from public.or_workspace_fences
   where workspace_id = p_workspace_id for update;
  select * into v_controls from public.or_privacy_controls
   where singleton_key = 'global' for share;

  select * into v_open from public.erasure_requests
   where workspace_id = p_workspace_id and status in ('requested', 'soft_deleted')
   order by requested_at desc limit 1 for update;
  if found then
    if v_fence.state <> 'deleting' then
      update public.or_workspace_fences
         set state = 'deleting', generation = generation + 1, updated_at = now()
       where workspace_id = p_workspace_id
       returning * into v_fence;
    end if;
    insert into public.erasure_queue (request_id, workspace_id, due_at, status)
      values (v_open.id, p_workspace_id, v_open.hard_delete_due_at, 'queued')
      on conflict (request_id) do nothing;
    return jsonb_build_object(
      'status', 'duplicate', 'request_id', v_open.id, 'request_status', v_open.status,
      'requested_at', v_open.requested_at, 'soft_deleted_at', v_open.soft_deleted_at,
      'hard_delete_due_at', v_open.hard_delete_due_at,
      'deleted_tables', v_open.deleted_tables, 'fence_generation', v_fence.generation
    );
  end if;

  select * into v_existing from public.erasure_requests
   where workspace_id = p_workspace_id and status in ('completed', 'confirmed')
   order by completed_at desc nulls last limit 1;
  if found then
    update public.or_workspace_fences set state = 'deleted', updated_at = now()
     where workspace_id = p_workspace_id;
    if v_controls.tombstone_approved_at is not null then
      insert into public.or_workspace_admission_tombstones
        (workspace_digest, expires_at, policy_version)
      values (
        private.or_workspace_digest(p_workspace_id),
        now() + make_interval(months => v_controls.tombstone_retention_months),
        v_controls.tombstone_policy_version
      ) on conflict (workspace_digest) do nothing;
    end if;
    return jsonb_build_object('status', 'blocked', 'reason', 'ERASURE_ALREADY_COMPLETED');
  end if;

  update public.or_workspace_fences
     set state = 'deleting', generation = generation + 1, updated_at = now()
   where workspace_id = p_workspace_id
   returning * into v_fence;

  insert into public.erasure_requests (
    id, workspace_id, requested_by, requested_at, soft_deleted_at,
    hard_delete_due_at, status, confirmation_email, deleted_tables
  ) values (
    p_request_id, p_workspace_id, p_actor_id, p_requested_at, null,
    p_hard_delete_due_at, 'requested', left(p_confirmation_email, 320), '[]'::jsonb
  );
  insert into public.erasure_queue (request_id, workspace_id, due_at, status)
    values (p_request_id, p_workspace_id, p_hard_delete_due_at, 'queued');
  return jsonb_build_object(
    'status', 'created', 'request_id', p_request_id,
    'requested_at', p_requested_at, 'soft_deleted_at', null,
    'hard_delete_due_at', p_hard_delete_due_at, 'deleted_tables', '[]'::jsonb,
    'fence_generation', v_fence.generation
  );
end;
$$;
revoke all on function public.or_begin_erasure(uuid, uuid, uuid, timestamptz, timestamptz, timestamptz, text)
  from public, anon, authenticated;
grant execute on function public.or_begin_erasure(uuid, uuid, uuid, timestamptz, timestamptz, timestamptz, text)
  to service_role;

create or replace function public.or_mark_erasure_soft_deleted(
  p_request_id uuid,
  p_workspace_id uuid,
  p_soft_deleted_at timestamptz,
  p_deleted_tables jsonb
)
returns boolean
language plpgsql security definer
set search_path = public, private, pg_temp
as $$
declare
  v_fence public.or_workspace_fences%rowtype;
begin
  if p_deleted_tables is not null and jsonb_typeof(p_deleted_tables) <> 'array' then
    return false;
  end if;
  perform 1 from public.workspaces where id = p_workspace_id for update;
  if not found then return false; end if;
  select * into v_fence from public.or_workspace_fences
   where workspace_id = p_workspace_id for update;
  if not found or v_fence.state <> 'deleting' then return false; end if;
  update public.erasure_requests
     set status = 'soft_deleted', soft_deleted_at = coalesce(soft_deleted_at, p_soft_deleted_at),
         deleted_tables = (
           select coalesce(jsonb_agg(names.table_name order by names.table_name), '[]'::jsonb)
             from (
               select distinct staged_table.table_name
                 from jsonb_array_elements_text(
                   coalesce(public.erasure_requests.deleted_tables, '[]'::jsonb)
                   || coalesce(p_deleted_tables, '[]'::jsonb)
                 ) as staged_table(table_name)
             ) as names
         )
   where id = p_request_id and workspace_id = p_workspace_id
     and status in ('requested', 'soft_deleted');
  if not found then return false; end if;
  return true;
end;
$$;
revoke all on function public.or_mark_erasure_soft_deleted(uuid, uuid, timestamptz, jsonb)
  from public, anon, authenticated;
grant execute on function public.or_mark_erasure_soft_deleted(uuid, uuid, timestamptz, jsonb)
  to service_role;

-- Run before any hard deletion. Generic workspace erasures with no OR activity
-- retain the existing behavior; OR records remain staged until every privacy
-- decision, including separate report/decision erasure modes, is approved.
create or replace function public.or_erasure_preflight(p_workspace_id uuid)
returns jsonb
language plpgsql security definer
set search_path = public, private, pg_temp
as $$
declare
  v_fence public.or_workspace_fences%rowtype;
  v_controls public.or_privacy_controls%rowtype;
begin
  perform 1 from public.workspaces where id = p_workspace_id for update;
  if not found then
    return jsonb_build_object('status', 'blocked', 'reason', 'WORKSPACE_NOT_FOUND');
  end if;
  select * into v_fence from public.or_workspace_fences
   where workspace_id = p_workspace_id for update;
  if not found or v_fence.state <> 'deleting' then
    return jsonb_build_object('status', 'blocked', 'reason', 'WORKSPACE_NOT_FENCED');
  end if;
  if v_fence.admissions_total = 0 then
    return jsonb_build_object('status', 'ready', 'requires_tombstone', false);
  end if;

  select * into v_controls from public.or_privacy_controls
   where singleton_key = 'global' for share;
  if v_controls.tenant_retention_approved_at is null
     or v_controls.report_decision_approved_at is null
     or v_controls.report_decision_erasure_approved_at is null
     or v_controls.report_erasure_mode <> 'erase'
     or v_controls.decision_erasure_mode <> 'erase'
     or v_controls.tombstone_approved_at is null then
    return jsonb_build_object('status', 'blocked', 'reason', 'PRIVACY_POLICY_PENDING');
  end if;
  return jsonb_build_object('status', 'ready', 'requires_tombstone', true);
end;
$$;
revoke all on function public.or_erasure_preflight(uuid) from public, anon, authenticated;
grant execute on function public.or_erasure_preflight(uuid) to service_role;

create or replace function public.or_complete_erasure(
  p_request_id uuid,
  p_workspace_id uuid,
  p_completed_at timestamptz,
  p_deleted_tables jsonb
)
returns jsonb
language plpgsql security definer
set search_path = public, private, extensions, pg_temp
as $$
declare
  v_request public.erasure_requests%rowtype;
  v_fence public.or_workspace_fences%rowtype;
  v_controls public.or_privacy_controls%rowtype;
begin
  perform 1 from public.workspaces where id = p_workspace_id for update;
  if not found then
    return jsonb_build_object('status', 'blocked', 'reason', 'WORKSPACE_NOT_FOUND');
  end if;
  select * into v_fence from public.or_workspace_fences
   where workspace_id = p_workspace_id for update;
  if not found or v_fence.state is distinct from 'deleting' then
    return jsonb_build_object('status', 'blocked', 'reason', 'WORKSPACE_NOT_FENCED');
  end if;
  select * into v_request from public.erasure_requests
   where id = p_request_id and workspace_id = p_workspace_id for update;
  if not found or v_request.status is distinct from 'soft_deleted'
     or p_completed_at is null or p_completed_at < v_request.hard_delete_due_at
     then
    return jsonb_build_object('status', 'blocked', 'reason', 'STALE_ERASURE');
  end if;
  select * into v_controls from public.or_privacy_controls
   where singleton_key = 'global' for share;
  if v_fence.admissions_total > 0 and (
       v_controls.tenant_retention_approved_at is null
       or v_controls.report_decision_approved_at is null
       or v_controls.report_decision_erasure_approved_at is null
       or v_controls.report_erasure_mode <> 'erase'
       or v_controls.decision_erasure_mode <> 'erase'
       or v_controls.tombstone_approved_at is null
     ) then
    return jsonb_build_object('status', 'blocked', 'reason', 'PRIVACY_POLICY_PENDING');
  end if;

  if v_fence.admissions_total > 0 then
    insert into public.or_workspace_admission_tombstones
      (workspace_digest, expires_at, policy_version)
    values (
      private.or_workspace_digest(p_workspace_id),
      p_completed_at + make_interval(months => v_controls.tombstone_retention_months),
      v_controls.tombstone_policy_version
    ) on conflict (workspace_digest) do nothing;
  end if;

  update public.erasure_requests
     set status = 'completed', completed_at = p_completed_at,
         deleted_tables = coalesce(p_deleted_tables, '[]'::jsonb)
   where id = p_request_id and workspace_id = p_workspace_id;
  update public.erasure_queue
     set status = 'done', attempts = greatest(attempts, 1)
   where request_id = p_request_id and workspace_id = p_workspace_id;
  update public.or_workspace_fences
     set state = 'deleted', generation = generation + 1, updated_at = p_completed_at
   where workspace_id = p_workspace_id;
  return jsonb_build_object('status', 'completed', 'request_id', p_request_id);
end;
$$;
revoke all on function public.or_complete_erasure(uuid, uuid, timestamptz, jsonb)
  from public, anon, authenticated;
grant execute on function public.or_complete_erasure(uuid, uuid, timestamptz, jsonb)
  to service_role;

create or replace function public.or_record_erasure_confirmation(p_request_id uuid, p_recorded_at timestamptz)
returns boolean
language plpgsql security definer
set search_path = public, pg_temp
as $$
begin
  update public.erasure_requests
     set status = 'confirmed', confirmation_recorded_at = p_recorded_at
   where id = p_request_id and status in ('completed', 'confirmed');
  return found;
end;
$$;
revoke all on function public.or_record_erasure_confirmation(uuid, timestamptz)
  from public, anon, authenticated;
grant execute on function public.or_record_erasure_confirmation(uuid, timestamptz)
  to service_role;

-- Fenced result finalization rejects erased/suspended workspaces, revoked
-- membership, stale generation, stale inputs, and stale attempts.
create or replace function public.or_finalize_run(
  p_workspace_id uuid,
  p_run_id uuid,
  p_fence_generation bigint,
  p_attempt_id uuid,
  p_input_digest text,
  p_solver_status text,
  p_solver_version text,
  p_response_digest text,
  p_solver_response jsonb,
  p_completed_at timestamptz
)
returns boolean
language plpgsql security definer
set search_path = public, private, pg_temp
as $$
declare
  v_workspace_status text;
  v_fence public.or_workspace_fences%rowtype;
  v_run public.or_runs%rowtype;
  v_job public.or_jobs%rowtype;
  v_actor uuid;
  v_rows integer;
begin
  select status into v_workspace_status from public.workspaces
   where id = p_workspace_id for update;
  if not found or v_workspace_status <> 'active' then return false; end if;
  select * into v_fence from public.or_workspace_fences
   where workspace_id = p_workspace_id for update;
  if not found or v_fence.state <> 'active' or v_fence.generation <> p_fence_generation then return false; end if;
  select * into v_run from public.or_runs
   where workspace_id = p_workspace_id and id = p_run_id for update;
  if not found or v_run.state not in ('queued', 'running')
     or v_run.fence_generation is distinct from p_fence_generation
     or v_run.attempt_id is distinct from p_attempt_id
     or v_run.input_digest is distinct from p_input_digest then return false; end if;
  select j.* into v_job
    from public.or_jobs j
   where j.workspace_id = p_workspace_id and j.request_id = v_run.request_id
     and j.run_id = p_run_id and j.attempt_id = p_attempt_id
     and j.status in ('queued', 'running', 'cancel_requested')
   for update;
  if not found then return false; end if;
  select r.created_by into v_actor
    from public.or_requests r where r.workspace_id = p_workspace_id and r.id = v_run.request_id;
  if v_actor is null or not exists (
    select 1 from public.workspace_members wm
     where wm.workspace_id = p_workspace_id and wm.user_id = v_actor
     for key share
  ) then return false; end if;
  if jsonb_typeof(p_solver_response) is distinct from 'object'
     or p_response_digest is null or p_response_digest !~ '^sha256:[a-f0-9]{64}$' then return false; end if;
  if p_solver_status is null or p_solver_status not in (
    'OPTIMAL','FEASIBLE','INFEASIBLE','UNBOUNDED','TIMEOUT_WITH_FEASIBLE',
    'TIMEOUT_NO_SOLUTION','UNKNOWN','MODEL_INVALID','NUMERICAL_ERROR','CANCELLED',
    'SERVICE_ERROR','VERIFICATION_FAILED','UNSUPPORTED_SIZE'
  ) then return false; end if;

  update public.or_jobs
     set status = case when p_solver_status in ('CANCELLED') then 'cancelled'
                       when p_solver_status in ('OPTIMAL','FEASIBLE','TIMEOUT_WITH_FEASIBLE') then 'done'
                       else 'failed' end,
         completed_at = p_completed_at
   where workspace_id = p_workspace_id and id = v_job.id
     and run_id = p_run_id and attempt_id = p_attempt_id
     and status in ('queued', 'running', 'cancel_requested');
  get diagnostics v_rows = row_count;
  if v_rows <> 1 then
    raise exception using errcode = '40001', message = 'OR job changed during finalization';
  end if;

  update public.or_runs
     set state = case when p_solver_status in ('OPTIMAL','FEASIBLE','TIMEOUT_WITH_FEASIBLE')
                      then 'completed' else 'failed' end,
         solver_status = p_solver_status,
         solver_version = p_solver_version,
         response_digest = p_response_digest,
         solver_response = p_solver_response,
         completed_at = p_completed_at
   where workspace_id = p_workspace_id and id = p_run_id;
  update public.or_requests
     set state = case when p_solver_status in ('CANCELLED') then 'cancelled'
                      when p_solver_status in ('OPTIMAL','FEASIBLE','TIMEOUT_WITH_FEASIBLE') then 'completed'
                      else 'failed' end
   where workspace_id = p_workspace_id and id = v_run.request_id;
  return found;
end;
$$;
revoke all on function public.or_finalize_run(uuid, uuid, bigint, uuid, text, text, text, text, jsonb, timestamptz)
  from public, anon, authenticated;
grant execute on function public.or_finalize_run(uuid, uuid, bigint, uuid, text, text, text, text, jsonb, timestamptz)
  to service_role;

-- Update quotas only through the server-side entitlement path. Zero disables
-- admission. No user-provided limit reaches this function.
create or replace function public.or_set_workspace_quota(p_workspace_id uuid, p_monthly_quota_limit integer)
returns boolean
language plpgsql security definer
set search_path = public, pg_temp
as $$
begin
  if p_monthly_quota_limit < 0 then return false; end if;
  update public.or_workspace_fences
     set monthly_quota_limit = p_monthly_quota_limit, updated_at = now()
   where workspace_id = p_workspace_id and state = 'active';
  return found;
end;
$$;
revoke all on function public.or_set_workspace_quota(uuid, integer) from public, anon, authenticated;
grant execute on function public.or_set_workspace_quota(uuid, integer) to service_role;

-- This trigger is the last defense against a direct workspace cascade. Only a
-- workspace that held OR activity needs the non-cascading OR tombstone; generic
-- legacy erasures keep their existing completion behavior.
create or replace function private.or_workspace_delete_guard()
returns trigger
language plpgsql security definer
set search_path = public, private, extensions, pg_temp
as $$
declare
  v_has_or_history boolean;
  v_has_tombstone boolean;
begin
  select exists (
    select 1 from public.or_requests r where r.workspace_id = old.id
    union all select 1 from public.or_workspace_fences f
      where f.workspace_id = old.id and f.admissions_total > 0
  ) into v_has_or_history;
  if not v_has_or_history then return old; end if;
  select exists (
    select 1 from public.or_workspace_admission_tombstones t
     where t.workspace_digest = private.or_workspace_digest(old.id)
       and t.expires_at > now()
  ) into v_has_tombstone;
  if not v_has_tombstone then
    raise exception using errcode = '55000', message = 'Workspace deletion is blocked until OR erasure is completed and tombstoned';
  end if;
  update public.or_workspace_fences
     set state = 'deleted', generation = generation + 1, updated_at = now()
   where workspace_id = old.id;
  return old;
end;
$$;
revoke all on function private.or_workspace_delete_guard() from public, anon, authenticated;
drop trigger if exists trg_or_workspace_delete_guard on public.workspaces;
create trigger trg_or_workspace_delete_guard
  before delete on public.workspaces
  for each row execute function private.or_workspace_delete_guard();

-- Fail closed for old in-progress erasures, including when their row is
-- returned idempotently by the route. Completed legacy requests remain fenced
-- until the approved tombstone backfill has populated the global table.
