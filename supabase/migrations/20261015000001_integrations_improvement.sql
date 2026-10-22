-- Migration: Webhooks, API Keys, Self-Improvement
-- Task 1.4 — Professional AI Harness
-- Requirements: 4.1, 4.2, 4.8, 4.9, 6.1, 6.8

create table if not exists webhook_subscriptions (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete cascade,
  event_type text not null,
  endpoint_url text not null,
  secret_hash text not null,
  is_active boolean not null default true,
  created_by uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);

create table if not exists webhook_deliveries (
  id uuid primary key default gen_random_uuid(),
  subscription_id uuid not null references webhook_subscriptions(id) on delete cascade,
  event_payload jsonb not null,
  attempt_count int not null default 0,
  last_attempt_at timestamptz,
  next_retry_at timestamptz,
  status text not null default 'pending'
    check (status in ('pending','delivered','failed','exhausted')),
  response_status_code int,
  created_at timestamptz not null default now()
);

create table if not exists api_keys (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete cascade,
  name text not null,
  key_hash text not null unique,
  key_prefix text not null,
  scopes text[] not null default '{}',
  rate_limit_per_minute int not null default 100,
  last_used_at timestamptz,
  expires_at timestamptz,
  is_active boolean not null default true,
  created_by uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);

create table if not exists api_access_log (
  id uuid primary key default gen_random_uuid(),
  api_key_id uuid references api_keys(id) on delete set null,
  workspace_id uuid references workspaces(id) on delete cascade,
  client_identity text,
  endpoint text not null,
  method text not null,
  request_body_hash text,
  response_status int,
  latency_ms int,
  created_at timestamptz not null default now()
);

create table if not exists improvement_signals (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete cascade,
  pack_id text references skill_packs(id) on delete set null,
  tool_name text,
  session_id text,
  outcome text not null check (outcome in ('success','failure','partial')),
  user_rating text check (user_rating in ('positive','negative')),
  verifier_accepted boolean not null,
  latency_ms int,
  cost_usd numeric,
  created_at timestamptz not null default now()
);

create table if not exists playbook_versions (
  id uuid primary key default gen_random_uuid(),
  pack_id text not null references skill_packs(id) on delete cascade,
  version text not null,
  content text not null,
  change_source text not null check (change_source in ('manual','auto_improvement')),
  changed_by uuid references auth.users(id) on delete set null,
  acceptance_criteria_validated boolean not null default false,
  rollback_of uuid references playbook_versions(id) on delete set null,
  created_at timestamptz not null default now(),
  unique (pack_id, version)
);

-- ============================================================
-- Row Level Security
-- ============================================================

alter table webhook_subscriptions enable row level security;
alter table webhook_deliveries enable row level security;
alter table api_keys enable row level security;
alter table api_access_log enable row level security;
alter table improvement_signals enable row level security;
alter table playbook_versions enable row level security;

-- ----------------------------------------------------------------
-- webhook_subscriptions — tenant isolation via workspace membership
-- ----------------------------------------------------------------
create policy "webhook_subscriptions_tenant_isolation"
  on webhook_subscriptions
  for all
  using (
    workspace_id in (
      select workspace_id
      from workspace_members
      where user_id = auth.uid()
    )
  );

-- ----------------------------------------------------------------
-- webhook_deliveries — tenant isolation via parent subscription
-- ----------------------------------------------------------------
create policy "webhook_deliveries_tenant_isolation"
  on webhook_deliveries
  for all
  using (
    subscription_id in (
      select ws.id
      from webhook_subscriptions ws
      inner join workspace_members wm on wm.workspace_id = ws.workspace_id
      where wm.user_id = auth.uid()
    )
  );

-- ----------------------------------------------------------------
-- api_keys — tenant isolation via workspace membership
-- ----------------------------------------------------------------
create policy "api_keys_tenant_isolation"
  on api_keys
  for all
  using (
    workspace_id in (
      select workspace_id
      from workspace_members
      where user_id = auth.uid()
    )
  );

-- ----------------------------------------------------------------
-- api_access_log — tenant isolation via api_key_id subquery
-- ----------------------------------------------------------------
create policy "api_access_log_tenant_isolation"
  on api_access_log
  for all
  using (
    api_key_id in (
      select ak.id
      from api_keys ak
      inner join workspace_members wm on wm.workspace_id = ak.workspace_id
      where wm.user_id = auth.uid()
    )
  );

-- ----------------------------------------------------------------
-- improvement_signals — tenant isolation via workspace membership
-- ----------------------------------------------------------------
create policy "improvement_signals_tenant_isolation"
  on improvement_signals
  for all
  using (
    workspace_id in (
      select workspace_id
      from workspace_members
      where user_id = auth.uid()
    )
  );

-- ----------------------------------------------------------------
-- playbook_versions — tenant isolation via skill_packs (global registry)
-- All authenticated users can read; only admins/owners write via app logic
-- ----------------------------------------------------------------
create policy "playbook_versions_read_all_authenticated"
  on playbook_versions
  for select
  using (auth.uid() is not null);

create policy "playbook_versions_write_service_role"
  on playbook_versions
  for all
  using (auth.role() = 'service_role');
