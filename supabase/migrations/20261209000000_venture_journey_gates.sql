-- Evidence-linked, founder-defined readiness assessments for the optional
-- venture_journey track. Targets remain project-specific; the product never
-- applies one numeric benchmark to every business model.
create table if not exists public.startup_stage_gate_assessments (
  id uuid primary key default gen_random_uuid(),
  startup_id uuid not null references public.startups(id) on delete cascade,
  workspace_id uuid references public.workspaces(id) on delete cascade,
  stage_key text not null,
  gate_version integer not null default 1 check (gate_version > 0),
  criterion_key text not null,
  status text not null default 'pending'
    check (status in ('pending','testing','passed','needs_work')),
  planned_experiment text not null default '',
  due_date date,
  owner_id uuid references auth.users(id) on delete set null,
  target text not null default '',
  observed text not null default '',
  rationale text not null default '',
  evidence_ids uuid[] not null default '{}',
  updated_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (startup_id, stage_key, criterion_key),
  check (
    status not in ('testing','passed') or
    (length(trim(planned_experiment)) > 0 and due_date is not null
      and length(trim(target)) > 0)
  ),
  check (
    status <> 'passed' or
    (length(trim(planned_experiment)) > 0 and due_date is not null
      and length(trim(target)) > 0 and length(trim(observed)) > 0
      and length(trim(rationale)) > 0 and cardinality(evidence_ids) > 0)
  )
);

create index if not exists startup_stage_gate_assessments_startup_stage_idx
  on public.startup_stage_gate_assessments (startup_id, stage_key);

alter table public.startup_stage_gate_assessments enable row level security;

drop policy if exists "stage_gate_assessments_all" on public.startup_stage_gate_assessments;
create policy "stage_gate_assessments_all" on public.startup_stage_gate_assessments
  for all to authenticated
  using (
    startup_id in (
      select s.id from public.startups s
      where (s.workspace_id is not null and private.is_workspace_member(s.workspace_id))
         or s.owner_id = (select auth.uid())
    )
  )
  with check (
    startup_id in (
      select s.id from public.startups s
      where (s.workspace_id is not null and private.workspace_role(s.workspace_id) in ('owner','admin','member'))
         or s.owner_id = (select auth.uid())
    )
  );
