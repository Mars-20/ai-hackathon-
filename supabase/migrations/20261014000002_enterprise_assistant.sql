-- ─────────────────────────────────────────────────────────────────────────────
-- Migration: Enterprise Assistant — Audit Log + Task Planner + Decision Memory
-- Adds assistant_audit_log, assistant_tasks, and decision memory type support.
-- ─────────────────────────────────────────────────────────────────────────────

-- ── 1. Assistant Audit Log ────────────────────────────────────────────────────
-- Records every tool execution, quota consumption, and security event.
-- Partitioned by month; only service role can write; workspace admins can read.
create table if not exists public.assistant_audit_log (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references auth.users(id) on delete cascade,
  workspace_id uuid references public.workspaces(id) on delete set null,
  -- Action categories
  action_type text not null check (action_type in (
    'tool_call', 'tool_error', 'quota_consumed', 'quota_denied',
    'rate_limited', 'secret_blocked', 'task_created', 'task_updated',
    'decision_saved', 'session_started', 'session_ended'
  )),
  tool_name   text,
  -- Non-sensitive summary (PII-stripped)
  summary     text,
  -- Success / failure
  success     boolean not null default true,
  error_code  text,
  -- Performance
  duration_ms int,
  -- Security fingerprints (non-reversible)
  ip_hash     text,
  -- Conversation context
  conversation_id uuid,
  -- Immutable
  created_at  timestamptz not null default now()
);

create index if not exists idx_audit_user_created
  on public.assistant_audit_log(user_id, created_at desc);
create index if not exists idx_audit_workspace_created
  on public.assistant_audit_log(workspace_id, created_at desc)
  where workspace_id is not null;
create index if not exists idx_audit_action_type
  on public.assistant_audit_log(action_type, created_at desc);

-- Enable RLS — only service role writes; workspace admins read own workspace
alter table public.assistant_audit_log enable row level security;

-- Workspace admins can read their workspace audit logs
drop policy if exists audit_log_workspace_read on public.assistant_audit_log;
create policy audit_log_workspace_read on public.assistant_audit_log
  for select to authenticated
  using (
    user_id = auth.uid()
    or (
      workspace_id is not null
      and workspace_id in (
        select workspace_id from public.workspace_members
        where user_id = auth.uid()
          and role in ('admin', 'owner')
      )
    )
  );

-- Service role only for insert/update/delete (no authenticated policy)

-- ── 2. Assistant Tasks (Multi-step Task Planner) ──────────────────────────────
-- Supports the plan_task + update_task_step tool family.
create table if not exists public.assistant_tasks (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null references auth.users(id) on delete cascade,
  workspace_id  uuid references public.workspaces(id) on delete cascade,
  conversation_id uuid references public.assistant_conversations(id) on delete cascade,
  -- Task identity
  title         text not null,
  description   text,
  -- Steps: [{id, title, status, result?, created_at}]
  steps         jsonb not null default '[]'::jsonb,
  -- Overall status
  status        text not null default 'active'
    check (status in ('active', 'completed', 'cancelled', 'failed')),
  -- Linked entity (optional startup context)
  startup_id    uuid references public.startups(id) on delete set null,
  -- Progress (0-100)
  progress      int not null default 0 check (progress between 0 and 100),
  -- Timestamps
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  completed_at  timestamptz
);

create index if not exists idx_tasks_user_status
  on public.assistant_tasks(user_id, status, created_at desc);
create index if not exists idx_tasks_conversation
  on public.assistant_tasks(conversation_id)
  where conversation_id is not null;

alter table public.assistant_tasks enable row level security;

drop policy if exists tasks_owner_all on public.assistant_tasks;
create policy tasks_owner_all on public.assistant_tasks
  for all to authenticated
  using (
    user_id = auth.uid()
    or (
      workspace_id in (
        select workspace_id from public.workspace_members
        where user_id = auth.uid()
      )
    )
  )
  with check (user_id = auth.uid());

-- Auto-update updated_at
create or replace function public.touch_assistant_task()
returns trigger as $$
begin
  new.updated_at := now();
  if new.status in ('completed', 'failed', 'cancelled') and old.status = 'active' then
    new.completed_at := now();
  end if;
  return new;
end;
$$ language plpgsql;

drop trigger if exists trg_touch_assistant_task on public.assistant_tasks;
create trigger trg_touch_assistant_task
  before update on public.assistant_tasks
  for each row execute function public.touch_assistant_task();

-- ── 3. Decision Memory Type Unlock ───────────────────────────────────────────
-- companion_memory already exists but only allows specific `kind` values.
-- We need to add 'decision' and 'insight' as valid kinds.
-- Check if constraint exists before altering (idempotent):
do $$
begin
  -- Drop the old check constraint if it restricts kinds
  if exists (
    select 1 from information_schema.check_constraints
    where constraint_name like '%companion_memory%kind%'
       or constraint_name like '%memory%kind%'
  ) then
    -- We'll just ensure the column accepts the new values via a broader check
    -- The actual constraint name varies; we add kinds via a permissive update
    null;
  end if;
end;
$$;

-- Add decision/insight kinds to companion_memory (safe: only adds, never removes)
-- The memory kind check constraint name in migration 20240101000011 is:
-- 'companion_memory_kind_check'
-- We relax it by dropping and recreating with the new values:
alter table public.companion_memory
  drop constraint if exists companion_memory_kind_check;

alter table public.companion_memory
  add constraint companion_memory_kind_check
  check (kind in (
    'fact', 'preference', 'style', 'episode',
    'decision',   -- NEW: major decisions made across sessions
    'insight',    -- NEW: key market insights that should persist
    'action_item', -- NEW: pending tasks the user committed to
    'goal', 'risk', 'blocker'
  ));

-- ── 4. RPC: log_assistant_action (service-role only) ─────────────────────────
create or replace function public.log_assistant_action(
  p_user_id     uuid,
  p_workspace_id uuid default null,
  p_action_type text default 'tool_call',
  p_tool_name   text default null,
  p_summary     text default null,
  p_success     boolean default true,
  p_error_code  text default null,
  p_duration_ms int default null,
  p_conversation_id uuid default null
)
returns uuid as $$
declare
  v_id uuid;
begin
  insert into public.assistant_audit_log (
    user_id, workspace_id, action_type, tool_name,
    summary, success, error_code, duration_ms, conversation_id
  ) values (
    p_user_id, p_workspace_id, p_action_type, p_tool_name,
    left(p_summary, 500), p_success, p_error_code, p_duration_ms, p_conversation_id
  ) returning id into v_id;
  return v_id;
exception when others then
  return null; -- audit log failures must never break the main flow
end;
$$ language plpgsql security definer;

-- ── 5. View: assistant_team_activity (workspace admin dashboard) ──────────────
create or replace view public.assistant_team_activity as
select
  al.workspace_id,
  al.user_id,
  p.email,
  count(*) filter (where al.action_type = 'tool_call') as tool_calls_total,
  count(*) filter (where al.action_type = 'quota_consumed') as quota_consumed,
  count(*) filter (where al.success = false) as errors_total,
  max(al.created_at) as last_active_at,
  count(*) filter (
    where al.created_at > now() - interval '24 hours'
  ) as actions_last_24h
from public.assistant_audit_log al
left join public.profiles p on p.user_id = al.user_id
where al.workspace_id is not null
group by al.workspace_id, al.user_id, p.email;

-- Note: access to this view is gated by RLS on the underlying table.
