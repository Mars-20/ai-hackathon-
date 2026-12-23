-- Keep human ratings separate from execution outcomes. A rating describes
-- the user's perception of one assistant answer; it is not an execution
-- result and must not contribute latency, cost, or success measurements.
create table if not exists public.assistant_feedback (
  message_id uuid primary key references public.assistant_messages(id) on delete cascade,
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  conversation_id uuid not null references public.assistant_conversations(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  rating text not null check (rating in ('positive', 'negative')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);

alter table public.assistant_feedback enable row level security;

revoke all on public.assistant_feedback from public, anon;
revoke insert, update, delete on public.assistant_feedback from authenticated;
grant select on public.assistant_feedback to authenticated;
grant select, insert, update, delete on public.assistant_feedback to service_role;

create policy assistant_feedback_read_workspace_admins
  on public.assistant_feedback
  for select to authenticated
  using (
    deleted_at is null
    and private.workspace_role(workspace_id) in ('owner', 'admin')
  );

create index if not exists assistant_feedback_workspace_updated
  on public.assistant_feedback (workspace_id, updated_at desc)
  where deleted_at is null;

create index if not exists assistant_feedback_updated_message
  on public.assistant_feedback (updated_at, message_id)
  where deleted_at is null;

-- The analytics and weekly worker query these ranges repeatedly. Partial
-- indexes keep staged erasure rows out of the hot path.
create index if not exists improvement_signals_workspace_created_id
  on public.improvement_signals (workspace_id, created_at, id)
  where deleted_at is null;

create index if not exists improvement_signals_created_id
  on public.improvement_signals (created_at, id)
  where deleted_at is null;

create index if not exists improvement_signals_pack_created_id
  on public.improvement_signals (pack_id, created_at, id)
  where deleted_at is null and user_rating is null;

create index if not exists improvement_signals_workspace_pack_created_id
  on public.improvement_signals (workspace_id, pack_id, created_at, id)
  where deleted_at is null and user_rating is null;

-- Stable event keys make weekly cron retries idempotent for generated alerts.
alter table public.owner_alerts
  add column if not exists event_key text;

create unique index if not exists owner_alerts_event_key_unique
  on public.owner_alerts (event_key);

-- Preserve prior reports while giving scheduled retries a stable upsert key.
alter table public.improvement_weekly_reports
  add column if not exists report_key text;

update public.improvement_weekly_reports
  set report_key = 'legacy:' || id::text
  where report_key is null;

create unique index if not exists improvement_weekly_reports_report_key_unique
  on public.improvement_weekly_reports (report_key);

insert into public.tenant_data_tables (
  table_name,
  scope_kind,
  hop_chain,
  primary_key,
  created_at_column,
  soft_delete_column,
  retention_managed,
  erasure_managed
) values (
  'assistant_feedback', 'direct', '[]'::jsonb, array['message_id'],
  'created_at', 'deleted_at', true, true
)
on conflict (table_name) do nothing;
