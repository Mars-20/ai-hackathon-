-- Local Task 5 supplement. No approvals, entitlement changes or backfill.
create table public.or_sync_drafts (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  draft_id uuid not null,
  version integer not null check (version > 0),
  state text not null default 'draft' check (state in ('draft','complete','selected','confirmed')),
  spec jsonb, spec_digest text, model jsonb, confirmation jsonb,
  confirmed_by uuid references auth.users(id) on delete set null,
  confirmed_at timestamptz,
  created_at timestamptz not null default now(), deleted_at timestamptz,
  unique (workspace_id, id),
  unique (workspace_id, draft_id, version)
);
create table public.or_sync_keys (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  idempotency_key text not null check (length(idempotency_key) between 16 and 128),
  payload_digest text not null check (payload_digest ~ '^sha256:[a-f0-9]{64}$'),
  run_id uuid not null,
  draft_row_id uuid not null,
  foreign key (workspace_id, draft_row_id) references public.or_sync_drafts(workspace_id, id) on delete cascade,
  created_at timestamptz not null default now(), deleted_at timestamptz,
  unique (workspace_id, id),
  unique (workspace_id, idempotency_key),
  foreign key (workspace_id, run_id) references public.or_runs(workspace_id, id) on delete cascade
);
create unique index or_requests_workspace_solve_key on public.or_requests(workspace_id, canonical_solve_key);
alter table public.or_sync_drafts enable row level security;
alter table public.or_sync_keys enable row level security;
revoke all on public.or_sync_drafts, public.or_sync_keys from public, anon, authenticated, service_role;
-- Erasure staging/sweep must retain access through the existing compliance store.
grant select,delete on public.or_sync_drafts, public.or_sync_keys to service_role;
grant update(deleted_at) on public.or_sync_drafts, public.or_sync_keys to service_role;
insert into public.tenant_data_tables (
  table_name,scope_kind,hop_chain,primary_key,created_at_column,soft_delete_column,retention_managed,erasure_managed
) values
  ('or_sync_drafts','direct','[]'::jsonb,array['id'],'created_at','deleted_at',false,true),
  ('or_sync_keys','direct','[]'::jsonb,array['id'],'created_at','deleted_at',false,true)
on conflict (table_name) do nothing;

create function public.or_sync_command(p_workspace_id uuid, p_actor_id uuid, p_action text, p_data jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  member_role text;
  controls public.or_privacy_controls%rowtype;
  fence public.or_workspace_fences%rowtype;
  model_row public.or_model_library%rowtype;
  draft public.or_sync_drafts%rowtype;
  bound_key public.or_sync_keys%rowtype;
  run public.or_runs%rowtype;
  report public.or_reports%rowtype;
  decision public.or_decisions%rowtype;
  admission jsonb;
  current_version integer;
  canonical_run uuid;
  job_state text;
  finished boolean;
  stale_version constant jsonb := '{"status":"blocked","reason":"STALE_VERSION"}';
  stale_run constant jsonb := '{"status":"blocked","reason":"STALE_RUN"}';
  missing constant jsonb := '{"status":"blocked","reason":"NOT_FOUND"}';
  forbidden constant jsonb := '{"status":"blocked","reason":"NOT_AUTHORIZED"}';
begin
  -- Same lock order as erasure and admission; even a read/replay rechecks its tenant.
  perform 1 from public.workspaces where id=p_workspace_id and status='active' for update;
  if not found then return forbidden; end if;
  select wm.role into member_role from public.workspace_members wm
    where wm.workspace_id=p_workspace_id and wm.user_id=p_actor_id for share;
  if not found or member_role not in ('viewer','member','manager','admin','owner') then return forbidden; end if;
  if p_action not in ('read','load','run','model','draft','complete','select','revise','confirm','admit','finish','cancel','decision')
    then return forbidden; end if;
  if p_action in ('confirm','admit','finish','cancel','decision') and member_role not in ('owner','admin')
    then return forbidden; end if;
  if p_action in ('draft','complete','select','revise') and member_role='viewer' then return forbidden; end if;
  select * into controls from public.or_privacy_controls where singleton_key='global' for share;
  if not found or controls.tenant_retention_approved_at is null or controls.report_decision_approved_at is null
    or controls.report_decision_erasure_approved_at is null or controls.tombstone_approved_at is null
    or controls.report_erasure_mode is distinct from 'erase' or controls.decision_erasure_mode is distinct from 'erase'
    then return '{"status":"blocked","reason":"PRIVACY_POLICY_PENDING"}'; end if;
  if exists(select from public.erasure_requests where workspace_id=p_workspace_id and status in ('requested','soft_deleted','completed','confirmed'))
    or exists(select from public.or_workspace_admission_tombstones where workspace_digest=private.or_workspace_digest(p_workspace_id) and expires_at>now())
    then return '{"status":"blocked","reason":"WORKSPACE_FENCED"}'; end if;
  select * into fence from public.or_workspace_fences where workspace_id=p_workspace_id for update;
  if found and fence.state<>'active' then return '{"status":"blocked","reason":"WORKSPACE_FENCED"}'; end if;

  -- Historical reads, decisions and transitions on previously admitted runs
  -- use their immutable snapshots. Retirement stops new solves, including races.
  if p_action not in ('read','load','run','cancel','decision','finish') then
    select * into model_row from public.or_model_library where model_key='allocation_lp_default'
      and model_version='1.0.0' and family='allocation_lp' and approved_at is not null
      and (state='approved' or (state='retired' and
        (p_action='admit' or (p_action='model' and p_data->>'for_replay'='true')))) for share;
    if not found then return '{"status":"blocked","reason":"MODEL_NOT_APPROVED"}'; end if;
  end if;
  if p_action='model' then
    return jsonb_build_object('family',model_row.family,'modelKey',model_row.model_key,'modelVersion',model_row.model_version,
      'solverProfileDigest',model_row.profile_digest,'absoluteTolerance',model_row.absolute_tolerance,
      'relativeTolerance',model_row.relative_tolerance,'integralityTolerance',model_row.integrality_tolerance,
      'tieTolerance',model_row.tie_tolerance,'displayDecimals',model_row.display_decimals,
      'zeroObjectiveGapPolicy',model_row.zero_objective_gap_policy,'maxVariables',model_row.max_variables,
      'maxConstraints',model_row.max_constraints,'deadlineMs',model_row.max_deadline_ms,'maxMagnitude',model_row.max_magnitude);
  end if;

  if p_action='draft' then
    -- A draft-only tenant has OR history for tombstoning, even before its first charged solve.
    insert into public.or_workspace_fences(workspace_id,admissions_total) values (p_workspace_id,1)
      on conflict (workspace_id) do update set admissions_total=public.or_workspace_fences.admissions_total+1,updated_at=now();
    insert into public.or_sync_drafts(workspace_id,draft_id,version) values(p_workspace_id,gen_random_uuid(),1)
      returning * into draft;
  elsif p_action in ('read','load','revise','complete','select','confirm','admit') then
    select max(d.version) into current_version from public.or_sync_drafts d
      where d.workspace_id=p_workspace_id and d.draft_id=(p_data->>'draft_id')::uuid and d.deleted_at is null;
    select * into draft from public.or_sync_drafts d where d.workspace_id=p_workspace_id
      and d.draft_id=(p_data->>'draft_id')::uuid and d.deleted_at is null
      and d.version=coalesce((p_data->>'version')::int,current_version) for update;
    if not found then return missing; end if;
    if p_action not in ('admit','load') and draft.version<>current_version then return stale_version; end if;
    if p_action='revise' then
      if draft.state='confirmed' and member_role not in ('owner','admin') then return forbidden; end if;
      insert into public.or_sync_drafts(workspace_id,draft_id,version) values(p_workspace_id,draft.draft_id,draft.version+1)
        returning * into draft;
    elsif p_action='complete' then
      if draft.state<>'draft' then return stale_version; end if;
      update public.or_sync_drafts set state='complete',spec=p_data->'spec',spec_digest=p_data->>'spec_digest'
        where id=draft.id and workspace_id=p_workspace_id returning * into draft;
    elsif p_action in ('select','confirm','admit') then
      if draft.spec_digest is distinct from p_data->>'spec_digest'
        or model_row.profile_digest is distinct from p_data#>>'{model,solver_profile_digest}'
        or model_row.model_key is distinct from p_data#>>'{model,key}'
        or model_row.model_version is distinct from p_data#>>'{model,version}'
        or model_row.family is distinct from draft.spec->>'family' then return stale_version; end if;
      if p_action='select' then
        if draft.state<>'complete' then return stale_version; end if;
        update public.or_sync_drafts set state='selected',model=p_data->'model',confirmation=p_data->'confirmation'
          where id=draft.id and workspace_id=p_workspace_id returning * into draft;
      else
        if draft.confirmation is distinct from p_data->'confirmation' or draft.model is distinct from p_data->'model'
          then return stale_version; end if;
        if p_action='confirm' then
          if draft.state<>'selected' then return stale_version; end if;
          update public.or_sync_drafts set state='confirmed',confirmed_by=p_actor_id,confirmed_at=now()
            where id=draft.id and workspace_id=p_workspace_id returning * into draft;
        else
          if draft.state<>'confirmed' or draft.confirmed_by is distinct from p_actor_id then return forbidden; end if;
          select * into bound_key from public.or_sync_keys where workspace_id=p_workspace_id
            and idempotency_key=p_data->>'idempotency_key' and deleted_at is null;
          if found then
            if bound_key.payload_digest is distinct from p_data->>'payload_digest'
              then return '{"status":"conflict","reason":"IDEMPOTENCY_KEY_REUSED"}'; end if;
            return jsonb_build_object('status','duplicate','run_id',bound_key.run_id);
          end if;
          if exists(select from public.or_requests q where q.workspace_id=p_workspace_id
            and q.idempotency_key=p_data->>'idempotency_key' and q.canonical_solve_key<>p_data->>'key')
            then return '{"status":"conflict","reason":"IDEMPOTENCY_KEY_REUSED"}'; end if;
          if draft.version<>current_version then return stale_version; end if;
          select r.id into canonical_run from public.or_requests q join public.or_runs r
            on r.workspace_id=q.workspace_id and r.request_id=q.id
            where q.workspace_id=p_workspace_id and q.canonical_solve_key = p_data->>'key'
              and q.deleted_at is null and r.deleted_at is null;
          if found then
            admission=jsonb_build_object('status','duplicate','run_id',canonical_run);
          else
            if model_row.state<>'approved' then return '{"status":"blocked","reason":"MODEL_NOT_APPROVED"}'; end if;
            admission=public.or_admit_request(p_workspace_id,p_actor_id,gen_random_uuid(),gen_random_uuid(),
              gen_random_uuid(),gen_random_uuid(),(p_data->>'attempt_id')::uuid,p_data->>'idempotency_key',
              p_data->>'key',draft.spec_digest,model_row.model_key,model_row.model_version,model_row.profile_digest,
              draft.version,draft.spec);
            if admission->>'status' not in ('accepted','duplicate') then return admission; end if;
            if admission->>'status'='accepted' then
              update public.or_runs set state='running',started_at=now() where workspace_id=p_workspace_id and id=(admission->>'run_id')::uuid;
              update public.or_jobs set status='running' where workspace_id=p_workspace_id and id=(admission->>'job_id')::uuid;
              update public.or_requests set state='running' where workspace_id=p_workspace_id and id=(admission->>'request_id')::uuid;
            end if;
          end if;
          insert into public.or_sync_keys(workspace_id,idempotency_key,payload_digest,run_id,draft_row_id)
            values(p_workspace_id,p_data->>'idempotency_key',p_data->>'payload_digest',(admission->>'run_id')::uuid,draft.id);
          return admission;
        end if;
      end if;
    end if;
  else
    select * into run from public.or_runs where workspace_id=p_workspace_id and id=(p_data->>'run_id')::uuid
      and deleted_at is null for update;
    if not found then return missing; end if;
    if p_action in ('cancel','finish') then
      select status into job_state from public.or_jobs where workspace_id=p_workspace_id and run_id=run.id
        and attempt_id=run.attempt_id and deleted_at is null for update;
      if not found or run.state not in ('queued','running') then return stale_run; end if;
      if p_action='finish' then
        if job_state not in ('queued','running') or job_state='cancel_requested' then return stale_run; end if;
        if not exists(select from public.or_requests where workspace_id=p_workspace_id
          and id=run.request_id and created_by=p_actor_id and deleted_at is null) then return forbidden; end if;
        finished=public.or_finalize_run(p_workspace_id,run.id,(p_data->>'generation')::bigint,(p_data->>'attempt_id')::uuid,
          p_data->>'key',p_data->>'status',null,p_data->>'response_digest',p_data->'response',now());
        if not finished then return stale_run; end if;
        if jsonb_typeof(p_data->'report')='object' then
          insert into public.or_reports(workspace_id,run_id,report_version,report_digest,report_document)
            values(p_workspace_id,run.id,'or.sync-report.v1',p_data->>'report_digest',p_data->'report');
        end if;
      else
        finished=public.or_finalize_run(p_workspace_id,run.id,run.fence_generation,run.attempt_id,run.input_digest,'CANCELLED',
          null,'sha256:'||encode(extensions.digest('{"status":"CANCELLED"}','sha256'),'hex'),'{"status":"CANCELLED"}',now());
        if not finished then return stale_run; end if;
      end if;
      select * into run from public.or_runs where workspace_id=p_workspace_id and id=run.id;
    end if;
    select * into report from public.or_reports where workspace_id=p_workspace_id and run_id=run.id and deleted_at is null;
    if p_action='decision' then
      if report.id is null or report.report_digest is distinct from p_data->>'report_digest'
        or report.report_document->>'kind' is distinct from 'verified' then return stale_run; end if;
      if p_data->>'decision'='accepted' and run.solver_status='TIMEOUT_WITH_FEASIBLE' then return stale_run; end if;
      select * into decision from public.or_decisions where workspace_id=p_workspace_id and report_id=report.id and deleted_at is null;
      if found then
        if decision.decision_digest is distinct from p_data->>'decision_digest' then return stale_run; end if;
      else
        insert into public.or_decisions(workspace_id,report_id,decision_state,decided_by,decision_digest)
          values(p_workspace_id,report.id,p_data->>'decision',p_actor_id,p_data->>'decision_digest') returning * into decision;
      end if;
      return jsonb_build_object('decision_id',decision.id,'decision',decision.decision_state,'run_id',run.id);
    end if;
    return jsonb_build_object('run_id',run.id,'state',case when run.solver_status='CANCELLED' then 'cancelled' else run.state end,'status',run.solver_status,'report',report.report_document,
      'report_digest',report.report_digest);
  end if;
  return jsonb_build_object('id',draft.draft_id,'version',draft.version,'state',draft.state,'spec',draft.spec,
    'spec_digest',draft.spec_digest,'model',draft.model,'confirmation',draft.confirmation,'confirmed_by',draft.confirmed_by);
end;
$$;
revoke all on function public.or_sync_command(uuid,uuid,text,jsonb) from public, anon, authenticated;
grant execute on function public.or_sync_command(uuid,uuid,text,jsonb) to service_role;
