-- Phase 7: storage for the self-improvement pipeline.
--
-- 1. owner_alerts gains the two kinds the self-improvement pipeline produces:
--    a pack regression alert (the success rate dropped by more than 10 points)
--    and a manual review request (an auto-update conflicted with the approved
--    acceptance criteria). The old check constraint only allowed
--    'subscription_request' and the ref_id was a uuid, but a Skill Pack id is
--    text, so ref_key carries the pack and payload carries the details.
-- 2. improvement_weekly_reports stores the report produced by the weekly
--    analysis, so the owner dashboard can show trends over time.

alter table public.owner_alerts
  drop constraint if exists owner_alerts_kind_check;

alter table public.owner_alerts
  add constraint owner_alerts_kind_check
  check (kind in ('subscription_request', 'pack_regression', 'manual_review'));

alter table public.owner_alerts
  add column if not exists ref_key text null;

alter table public.owner_alerts
  add column if not exists payload jsonb null;

alter table public.owner_alerts
  alter column ref_id drop not null;

alter table public.owner_alerts
  add constraint owner_alerts_kind_ref_check
  check (kind <> 'subscription_request' or ref_id is not null);

create index if not exists owner_alerts_ref_key on public.owner_alerts (ref_key)
  where ref_key is not null;

create table if not exists public.improvement_weekly_reports (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  range_start timestamptz not null,
  range_end timestamptz not null,
  total_signals integer not null default 0,
  success_rate numeric not null default 0,
  report jsonb not null default '{}'::jsonb,
  generated_at timestamptz not null default now()
);

create index if not exists improvement_weekly_reports_workspace
  on public.improvement_weekly_reports (workspace_id, generated_at desc);

alter table public.improvement_weekly_reports enable row level security;

create policy improvement_weekly_reports_tenant_isolation
  on public.improvement_weekly_reports
  for all
  using (
    workspace_id in (
      select workspace_id from public.workspace_members where user_id = auth.uid()
    )
  )
  with check (
    workspace_id in (
      select workspace_id from public.workspace_members where user_id = auth.uid()
    )
  );

comment on table public.improvement_weekly_reports is
  'Weekly self-improvement report per workspace (Req 6.2).';
