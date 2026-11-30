-- Additive migration: align or_model_library states with ModelLifecycleState
-- and extend or_sync_command / or_admit_request for allocation_lp, portfolio_mip, and mcda_wsm.

do $$
declare
  v_con record;
begin
  for v_con in
    select conname
    from pg_constraint
    where conrelid = 'public.or_model_library'::regclass
      and contype = 'c'
      and pg_get_constraintdef(oid) like '%state%'
  loop
    execute format('alter table public.or_model_library drop constraint if exists %I', v_con.conname);
  end loop;

  for v_con in
    select conname
    from pg_constraint
    where conrelid = 'public.or_model_registry_audit'::regclass
      and contype = 'c'
      and pg_get_constraintdef(oid) like '%action%'
  loop
    execute format('alter table public.or_model_registry_audit drop constraint if exists %I', v_con.conname);
  end loop;
end $$;

alter table public.or_model_library
  add constraint or_model_library_state_check
    check (state in ('draft', 'approved', 'canary', 'active', 'disabled', 'rolled_back', 'retired')),
  add constraint or_model_library_approved_at_check
    check ((state in ('approved', 'canary', 'active', 'disabled', 'rolled_back', 'retired')) = (approved_at is not null)),
  add constraint or_model_library_retired_at_check
    check ((state = 'retired') = (retired_at is not null));

alter table public.or_model_registry_audit
  add constraint or_model_registry_audit_action_check
    check (action in ('created', 'updated', 'approved', 'canary', 'active', 'disabled', 'rolled_back', 'retired'));

create or replace function private.or_audit_model_library_change()
returns trigger
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_action text;
begin
  if tg_op = 'INSERT' then
    if new.state in ('canary', 'active', 'disabled', 'rolled_back', 'retired') then
      raise exception using errcode = '23514', message = 'New model versions must start in draft or approved';
    end if;
    if new.state = 'approved' and new.approved_by is null then
      raise exception using errcode = '23514', message = 'Model approval requires an actor';
    end if;
    v_action := case when new.state = 'approved' then 'approved' else 'created' end;
  elsif old.state in ('approved', 'canary', 'active', 'disabled', 'rolled_back', 'retired') then
    if old.state = 'retired' then
      if new.state <> 'retired'
         or (new.approved_by is not null and new.approved_by is distinct from old.approved_by)
         or (to_jsonb(old) - 'updated_at' - 'approved_by')
            <> (to_jsonb(new) - 'updated_at' - 'approved_by') then
        raise exception using errcode = '55000', message = 'Retired model versions are immutable';
      end if;
      v_action := 'updated';
    elsif new.state = 'draft' then
      raise exception using errcode = '55000', message = 'Approved model versions cannot return to draft';
    elsif (new.approved_by is not null and new.approved_by is distinct from old.approved_by)
       or (to_jsonb(old) - 'state' - 'retired_at' - 'updated_at' - 'approved_by')
          <> (to_jsonb(new) - 'state' - 'retired_at' - 'updated_at' - 'approved_by') then
      raise exception using errcode = '55000', message = 'Approved model versions are immutable';
    else
      v_action := case when new.state <> old.state then new.state else 'updated' end;
    end if;
  elsif new.state = 'approved' then
    if new.approved_by is null then
      raise exception using errcode = '23514', message = 'Model approval requires an actor';
    end if;
    v_action := 'approved';
  elsif new.state <> 'draft' then
    raise exception using errcode = '55000', message = 'Draft model must be approved before rollout';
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
  if not found or v_model.state not in ('approved', 'canary', 'active')
     or v_model.profile_digest <> p_profile_digest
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

  update public.or_workspace_fences
     set monthly_run_count = monthly_run_count + 1,
         admissions_total = admissions_total + 1,
         updated_at = now()
   where workspace_id = p_workspace_id
   returning * into v_fence;

  insert into public.or_requests (
    id, workspace_id, created_by, idempotency_key, canonical_solve_key,
    spec_digest, model_key, model_version, profile_digest, state
  ) values (
    p_request_id, p_workspace_id, p_actor_id, p_idempotency_key, p_canonical_solve_key,
    p_spec_digest, p_model_key, p_model_version, p_profile_digest, 'accepted'
  );
  insert into public.or_problem_specs (
    id, workspace_id, request_id, spec_digest, spec_version, canonical_spec
  ) values (
    p_spec_id, p_workspace_id, p_request_id, p_spec_digest, p_spec_version, p_problem_spec
  );
  insert into public.or_runs (
    id, workspace_id, request_id, problem_spec_id, fence_generation, attempt_id, input_digest, state
  ) values (
    p_run_id, p_workspace_id, p_request_id, p_spec_id, v_fence.generation, p_attempt_id, p_canonical_solve_key, 'queued'
  );
  insert into public.or_jobs (
    id, workspace_id, request_id, run_id, attempt_id, status
  ) values (
    p_job_id, p_workspace_id, p_request_id, p_run_id, p_attempt_id, 'queued'
  );

  return jsonb_build_object(
    'status', 'accepted', 'request_id', p_request_id, 'spec_id', p_spec_id,
    'run_id', p_run_id, 'job_id', p_job_id, 'generation', v_fence.generation
  );
end;
$$;
revoke all on function public.or_admit_request(
  uuid, uuid, uuid, uuid, uuid, uuid, uuid, text, text, text, text, text, text, integer, jsonb
) from public, anon, authenticated;
grant execute on function public.or_admit_request(
  uuid, uuid, uuid, uuid, uuid, uuid, uuid, text, text, text, text, text, text, integer, jsonb
) to service_role;

create or replace function public.or_sync_command(p_workspace_id uuid, p_actor_id uuid, p_action text, p_data jsonb)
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
  requested_model_key text;
  requested_family text;
  stale_version constant jsonb := '{"status":"blocked","reason":"STALE_VERSION"}';
  stale_run constant jsonb := '{"status":"blocked","reason":"STALE_RUN"}';
  missing constant jsonb := '{"status":"blocked","reason":"NOT_FOUND"}';
  forbidden constant jsonb := '{"status":"blocked","reason":"NOT_AUTHORIZED"}';
begin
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

  if p_action not in ('read','load','run','cancel','decision','finish') then
    requested_model_key := coalesce(
      nullif(p_data->>'model_key', ''),
      nullif(p_data#>>'{model,key}', ''),
      case nullif(p_data->>'family', '')
        when 'portfolio_mip' then 'portfolio_mip_default'
        when 'mcda_wsm' then 'mcda_wsm_default'
        else 'allocation_lp_default'
      end
    );
    requested_family := coalesce(
      nullif(p_data->>'family', ''),
      case requested_model_key
        when 'portfolio_mip_default' then 'portfolio_mip'
        when 'mcda_wsm_default' then 'mcda_wsm'
        else 'allocation_lp'
      end
    );
    select * into model_row from public.or_model_library
      where model_key=requested_model_key
        and model_version='1.0.0'
        and family=requested_family
        and approved_at is not null
        and (state in ('approved','canary','active')
             or (state='retired' and (p_action='admit' or (p_action='model' and p_data->>'for_replay'='true'))))
      for share;
    if not found then return '{"status":"blocked","reason":"MODEL_NOT_APPROVED"}'; end if;
  end if;

  if p_action='model' then
    return jsonb_strip_nulls(jsonb_build_object(
      'family',model_row.family,'modelKey',model_row.model_key,'modelVersion',model_row.model_version,
      'solverProfileDigest',model_row.profile_digest,'absoluteTolerance',model_row.absolute_tolerance,
      'relativeTolerance',model_row.relative_tolerance,'integralityTolerance',model_row.integrality_tolerance,
      'tieTolerance',model_row.tie_tolerance,'displayDecimals',model_row.display_decimals,
      'zeroObjectiveGapPolicy',model_row.zero_objective_gap_policy,'maxVariables',model_row.max_variables,
      'maxConstraints',model_row.max_constraints,'deadlineMs',model_row.max_deadline_ms,'maxMagnitude',model_row.max_magnitude,
      'wsmNormalizationVersion',model_row.wsm_normalization_version
    ));
  end if;

  if p_action='draft' then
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
            if model_row.state not in ('approved','canary','active') then return '{"status":"blocked","reason":"MODEL_NOT_APPROVED"}'; end if;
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
