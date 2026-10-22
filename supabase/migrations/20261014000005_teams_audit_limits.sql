-- Migration: Teams, Audit Trail, Usage Limits
-- Task 1.2 — Professional AI Harness
-- Requirements: 3.3, 3.4, 3.6, 3.9

-- Hierarchical teams within a workspace
create table if not exists workspace_teams (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete cascade,
  name text not null,
  description text,
  parent_team_id uuid references workspace_teams(id) on delete set null,
  created_by uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);

create table if not exists workspace_team_members (
  team_id uuid not null references workspace_teams(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null check (role in ('lead','member')),
  added_at timestamptz not null default now(),
  primary key (team_id, user_id)
);

-- Append-only audit trail (no UPDATE or DELETE policy allowed)
create table if not exists audit_trail (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete cascade,
  actor_id uuid not null references auth.users(id) on delete cascade,
  action_type text not null,
  entity_type text,
  entity_id uuid,
  pack_id text references skill_packs(id) on delete set null,
  payload jsonb not null default '{}',
  ip_address inet,
  created_at timestamptz(3) not null default now()
);

create index if not exists idx_audit_workspace_time
  on audit_trail(workspace_id, created_at desc);
create index if not exists idx_audit_actor
  on audit_trail(actor_id);
create index if not exists idx_audit_action_type
  on audit_trail(action_type);

-- Usage limits per member or team
create table if not exists workspace_usage_limits (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete cascade,
  scope_type text not null check (scope_type in ('member','team')),
  scope_id uuid not null,
  daily_cost_limit_usd numeric check (daily_cost_limit_usd > 0),
  daily_sessions_limit int check (daily_sessions_limit > 0),
  allowed_pack_ids jsonb default null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (workspace_id, scope_type, scope_id)
);

-- Enable RLS on all three new tables
alter table workspace_teams enable row level security;
alter table workspace_team_members enable row level security;
alter table audit_trail enable row level security;
alter table workspace_usage_limits enable row level security;

-- RLS policies: tenant isolation via workspace_members
create policy "workspace_teams_tenant_isolation"
  on workspace_teams
  for all
  using (
    workspace_id in (
      select workspace_id from workspace_members where user_id = auth.uid()
    )
  );

create policy "workspace_team_members_tenant_isolation"
  on workspace_team_members
  for all
  using (
    team_id in (
      select id from workspace_teams
      where workspace_id in (
        select workspace_id from workspace_members where user_id = auth.uid()
      )
    )
  );

create policy "audit_trail_tenant_isolation"
  on audit_trail
  for all
  using (
    workspace_id in (
      select workspace_id from workspace_members where user_id = auth.uid()
    )
  );

create policy "workspace_usage_limits_tenant_isolation"
  on workspace_usage_limits
  for all
  using (
    workspace_id in (
      select workspace_id from workspace_members where user_id = auth.uid()
    )
  );
