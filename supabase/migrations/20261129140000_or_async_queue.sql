-- Durable OR async queue & single-use worker ticket ledger (additive migration)

create table if not exists public.or_job_queue (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  job_id uuid not null,
  run_id uuid not null,
  attempt integer not null check (attempt >= 1),
  fence_generation integer not null check (fence_generation >= 0),
  spec_digest text not null,
  attempts integer not null default 0 check (attempts >= 0),
  max_attempts integer not null default 3 check (max_attempts >= 1),
  visible_at timestamptz not null default now(),
  claimed_at timestamptz,
  completed_at timestamptz,
  dead_lettered_at timestamptz,
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  deleted_at timestamptz,
  foreign key (workspace_id, job_id) references public.or_jobs(workspace_id, id) on delete cascade,
  foreign key (workspace_id, run_id) references public.or_runs(workspace_id, id) on delete cascade
);

create index if not exists or_job_queue_visible_idx
  on public.or_job_queue (visible_at, created_at)
  where completed_at is null and dead_lettered_at is null and archived_at is null and deleted_at is null;

create table if not exists public.or_worker_tickets (
  jti text primary key,
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  job_id uuid not null,
  run_id uuid not null,
  attempt integer not null,
  fence_generation integer not null,
  audience text not null check (audience in ('or-worker-claim', 'or-worker-complete')),
  expires_at timestamptz not null,
  consumed_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  deleted_at timestamptz,
  foreign key (workspace_id, job_id) references public.or_jobs(workspace_id, id) on delete cascade,
  foreign key (workspace_id, run_id) references public.or_runs(workspace_id, id) on delete cascade
);

alter table public.or_job_queue enable row level security;
alter table public.or_worker_tickets enable row level security;
revoke all on public.or_job_queue from anon, authenticated;
revoke all on public.or_worker_tickets from anon, authenticated;
grant select, delete on public.or_job_queue to service_role;
grant update (deleted_at) on public.or_job_queue to service_role;
grant select, delete on public.or_worker_tickets to service_role;
grant update (deleted_at) on public.or_worker_tickets to service_role;

insert into public.tenant_data_tables (table_name, scope_kind, hop_chain, primary_key, created_at_column, soft_delete_column, retention_managed, erasure_managed)
values
  ('or_job_queue', 'direct', '[]'::jsonb, array['id'], 'created_at', 'deleted_at', false, true),
  ('or_worker_tickets', 'direct', '[]'::jsonb, array['jti'], 'created_at', 'deleted_at', false, true)
on conflict (table_name) do nothing;

create or replace function public.or_enqueue_async_job(
  p_workspace_id uuid,
  p_job_id uuid,
  p_run_id uuid,
  p_attempt integer,
  p_fence_generation integer,
  p_spec_digest text,
  p_max_attempts integer default 3
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_fence text;
  v_queue_id uuid;
begin
  select state into v_fence
  from public.or_workspace_fences
  where workspace_id = p_workspace_id
  for update;

  if v_fence is distinct from 'active' then
    return jsonb_build_object('status', 'fenced');
  end if;

  insert into public.or_job_queue (
    workspace_id, job_id, run_id, attempt, fence_generation, spec_digest, max_attempts
  )
  values (
    p_workspace_id, p_job_id, p_run_id, p_attempt, p_fence_generation, p_spec_digest, greatest(1, p_max_attempts)
  )
  returning id into v_queue_id;

  return jsonb_build_object('status', 'enqueued', 'queue_id', v_queue_id);
end;
$$;

create or replace function public.or_claim_async_job(
  p_visibility_seconds integer default 60
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row public.or_job_queue%rowtype;
begin
  select q.* into v_row
  from public.or_job_queue q
  join public.or_workspace_fences f on f.workspace_id = q.workspace_id
  join public.or_jobs j on j.workspace_id = q.workspace_id and j.id = q.job_id
  join public.or_runs r on r.workspace_id = q.workspace_id and r.id = q.run_id
  where q.completed_at is null
    and q.dead_lettered_at is null
    and q.archived_at is null
    and q.deleted_at is null
    and q.visible_at <= now()
    and q.attempts < q.max_attempts
    and f.state = 'active'
    and j.status in ('queued', 'running')
    and r.fence_generation = q.fence_generation
  order by q.created_at asc
  for update of q skip locked
  limit 1;

  if not found then
    return jsonb_build_object('status', 'empty');
  end if;

  update public.or_job_queue
  set attempts = attempts + 1,
      claimed_at = now(),
      visible_at = now() + make_interval(secs => greatest(5, p_visibility_seconds))
  where id = v_row.id;

  update public.or_jobs
  set status = 'running'
  where workspace_id = v_row.workspace_id
    and id = v_row.job_id
    and status = 'queued';

  return jsonb_build_object(
    'status', 'claimed',
    'queue_id', v_row.id,
    'job_id', v_row.job_id,
    'run_id', v_row.run_id,
    'attempt', v_row.attempts + 1,
    'fence_generation', v_row.fence_generation,
    'spec_digest', v_row.spec_digest,
    'attempts', v_row.attempts + 1
  );
end;
$$;

create or replace function public.or_consume_worker_ticket(
  p_jti text,
  p_audience text,
  p_job_id uuid,
  p_run_id uuid,
  p_attempt integer,
  p_fence_generation integer,
  p_expires_at timestamptz
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_workspace_id uuid;
  v_fence text;
  v_job_state text;
  v_job_attempt integer;
  v_job_gen integer;
  v_inserted text;
begin
  if p_expires_at <= now() then
    return jsonb_build_object('status', 'expired');
  end if;

  select j.workspace_id, j.status, r.fence_generation
  into v_workspace_id, v_job_state, v_job_gen
  from public.or_jobs j
  join public.or_workspace_fences f on f.workspace_id = j.workspace_id and f.state = 'active'
  join public.or_runs r on r.workspace_id = j.workspace_id and r.id = j.run_id
  where j.id = p_job_id and j.run_id = p_run_id
  for update of j;

  if not found then
    return jsonb_build_object('status', 'not_found');
  end if;

  select state into v_fence
  from public.or_workspace_fences
  where workspace_id = v_workspace_id
  for update;

  if v_fence is distinct from 'active' then
    return jsonb_build_object('status', 'fenced');
  end if;

  if exists (select 1 from public.or_worker_tickets where jti = p_jti) then
    return jsonb_build_object('status', 'replayed');
  end if;

  select q.attempts into v_job_attempt
  from public.or_job_queue q
  where q.workspace_id = v_workspace_id
    and q.job_id = p_job_id
    and q.run_id = p_run_id
    and q.completed_at is null
    and q.dead_lettered_at is null
    and q.deleted_at is null
  for update;

  if not found or v_job_attempt <> p_attempt then
    return jsonb_build_object('status', 'stale');
  end if;

  if v_job_state in ('cancelled', 'failed', 'done')
     or v_job_gen <> p_fence_generation then
    return jsonb_build_object('status', 'stale');
  end if;

  insert into public.or_worker_tickets (
    jti, workspace_id, job_id, run_id, attempt, fence_generation, audience, expires_at
  )
  values (
    p_jti, v_workspace_id, p_job_id, p_run_id, p_attempt, p_fence_generation, p_audience, p_expires_at
  )
  on conflict (jti) do nothing
  returning jti into v_inserted;

  if v_inserted is null then
    return jsonb_build_object('status', 'replayed');
  end if;

  if p_audience = 'or-worker-complete' then
    update public.or_job_queue
    set completed_at = now()
    where workspace_id = v_workspace_id
      and job_id = p_job_id
      and attempts = p_attempt
      and completed_at is null;
  end if;

  return jsonb_build_object('status', 'ok', 'workspace_id', v_workspace_id);
end;
$$;

create or replace function public.or_get_async_job_context(
  p_job_id uuid,
  p_run_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_workspace_id uuid;
  v_attempt_id uuid;
  v_input_digest text;
  v_fence_generation bigint;
  v_request_id uuid;
  v_spec_digest text;
  v_model_key text;
  v_model_version text;
  v_profile_digest text;
  v_spec_version integer;
  v_canonical_spec jsonb;
  v_model public.or_model_library%rowtype;
begin
  select
    r.workspace_id, r.attempt_id, r.input_digest, r.fence_generation,
    req.id, req.spec_digest, req.model_key, req.model_version, req.profile_digest,
    ps.spec_version, ps.canonical_spec
  into
    v_workspace_id, v_attempt_id, v_input_digest, v_fence_generation,
    v_request_id, v_spec_digest, v_model_key, v_model_version, v_profile_digest,
    v_spec_version, v_canonical_spec
  from public.or_jobs j
  join public.or_workspace_fences f on f.workspace_id = j.workspace_id and f.state = 'active'
  join public.or_runs r on r.workspace_id = j.workspace_id and r.id = j.run_id
  join public.or_requests req on req.workspace_id = r.workspace_id and req.id = r.request_id
  join public.or_problem_specs ps on ps.workspace_id = r.workspace_id and ps.id = r.problem_spec_id
  where j.id = p_job_id
    and j.run_id = p_run_id
    and j.deleted_at is null
    and r.deleted_at is null
    and req.deleted_at is null
    and ps.deleted_at is null;

  if not found then
    return null;
  end if;

  select * into v_model
  from public.or_model_library m
  where m.model_key = v_model_key
    and m.model_version = v_model_version;

  return jsonb_build_object(
    'workspace_id', v_workspace_id,
    'attempt_id', v_attempt_id,
    'input_digest', v_input_digest,
    'fence_generation', v_fence_generation,
    'request_id', v_request_id,
    'spec_digest', v_spec_digest,
    'spec_version', v_spec_version,
    'canonical_spec', v_canonical_spec,
    'model', jsonb_build_object(
      'key', v_model_key,
      'version', v_model_version,
      'solver_profile_digest', v_profile_digest
    ),
    'policy', case when v_model.id is not null then jsonb_build_object(
      'family', v_model.family,
      'modelKey', v_model.model_key,
      'modelVersion', v_model.model_version,
      'solverProfileDigest', v_model.profile_digest,
      'absoluteTolerance', v_model.absolute_tolerance,
      'relativeTolerance', v_model.relative_tolerance,
      'integralityTolerance', v_model.integrality_tolerance,
      'tieTolerance', v_model.tie_tolerance,
      'displayDecimals', v_model.display_decimals,
      'zeroObjectiveGapPolicy', v_model.zero_objective_gap_policy,
      'maxVariables', v_model.max_variables,
      'maxConstraints', v_model.max_constraints,
      'deadlineMs', v_model.max_deadline_ms,
      'maxMagnitude', v_model.max_magnitude,
      'wsmNormalizationVersion', v_model.wsm_normalization_version
    ) else null end
  );
end;
$$;

create or replace function public.or_finalize_async_job(
  p_workspace_id uuid,
  p_run_id uuid,
  p_fence_generation bigint,
  p_attempt_id uuid,
  p_input_digest text,
  p_status text,
  p_response_digest text,
  p_response jsonb,
  p_report_digest text,
  p_report jsonb
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_finished boolean;
begin
  v_finished := public.or_finalize_run(
    p_workspace_id,
    p_run_id,
    p_fence_generation,
    p_attempt_id,
    p_input_digest,
    p_status,
    null,
    p_response_digest,
    p_response,
    now()
  );
  if not v_finished then
    return false;
  end if;
  if jsonb_typeof(p_report) = 'object' and p_report_digest is not null then
    insert into public.or_reports(workspace_id, run_id, report_version, report_digest, report_document)
    values (p_workspace_id, p_run_id, 'or.async-report.v1', p_report_digest, p_report)
    on conflict (workspace_id, run_id) do nothing;
  end if;
  return true;
end;
$$;

create or replace function public.or_reclaim_or_dead_letter_jobs()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_count integer;
begin
  update public.or_job_queue
  set dead_lettered_at = now()
  where completed_at is null
    and dead_lettered_at is null
    and archived_at is null
    and visible_at <= now()
    and attempts >= max_attempts;
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

revoke all on function public.or_enqueue_async_job(uuid, uuid, uuid, integer, integer, text, integer) from public, anon, authenticated;
grant execute on function public.or_enqueue_async_job(uuid, uuid, uuid, integer, integer, text, integer) to service_role;

revoke all on function public.or_claim_async_job(integer) from public, anon, authenticated;
grant execute on function public.or_claim_async_job(integer) to service_role;

revoke all on function public.or_consume_worker_ticket(text, text, uuid, uuid, integer, integer, timestamptz) from public, anon, authenticated;
grant execute on function public.or_consume_worker_ticket(text, text, uuid, uuid, integer, integer, timestamptz) to service_role;

revoke all on function public.or_reclaim_or_dead_letter_jobs() from public, anon, authenticated;
grant execute on function public.or_reclaim_or_dead_letter_jobs() to service_role;

revoke all on function public.or_get_async_job_context(uuid, uuid) from public, anon, authenticated;
grant execute on function public.or_get_async_job_context(uuid, uuid) to service_role;

revoke all on function public.or_finalize_async_job(uuid, uuid, bigint, uuid, text, text, text, jsonb, text, jsonb) from public, anon, authenticated;
grant execute on function public.or_finalize_async_job(uuid, uuid, bigint, uuid, text, text, text, jsonb, text, jsonb) to service_role;
