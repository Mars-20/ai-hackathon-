-- Make stage changes and their audit records one database transaction.
-- The RPC is callable by signed-in users only and rechecks ownership, freezes,
-- transition order, and venture evidence under row locks.

create or replace function public.commit_startup_stage_transition(
  p_startup_id uuid,
  p_mode text,
  p_expected_stage text,
  p_expected_track text,
  p_target_stage text,
  p_target_track text,
  p_target_order jsonb default null,
  p_gate_version integer default null
)
returns table (stage text, history_id uuid)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_startup public.startups%rowtype;
  v_allowed_order text[];
  v_current_index integer;
  v_history_id uuid;
  v_bad_order boolean;
  v_gate_incomplete boolean;
  v_supporting_refs jsonb;
begin
  if (select auth.uid()) is null then
    raise exception using errcode = '42501', message = 'authentication required';
  end if;
  if p_mode is null or p_mode not in ('advance', 'track') then
    raise exception using errcode = '22023', message = 'invalid transition mode';
  end if;

  select s.* into v_startup
    from public.startups as s
    where s.id = p_startup_id
    for update;
  if not found then
    raise exception using errcode = 'P0002', message = 'startup not found';
  end if;
  if v_startup.owner_id <> (select auth.uid())
     and (v_startup.workspace_id is null
       or private.workspace_role(v_startup.workspace_id) not in ('owner', 'admin', 'member')) then
    raise exception using errcode = '42501', message = 'startup write access denied';
  end if;
  if v_startup.is_frozen then
    raise exception using errcode = '55000', message = 'startup is frozen';
  end if;
  if v_startup.stage is distinct from p_expected_stage
     or v_startup.stage_track is distinct from p_expected_track then
    raise exception using errcode = '40001', message = 'startup stage changed; reload and retry';
  end if;

  if p_mode = 'advance' then
    if p_target_stage is null
       or p_target_track is distinct from v_startup.stage_track
       or p_target_order is not null
       or p_target_stage = v_startup.stage then
      raise exception using errcode = '22023', message = 'invalid stage transition';
    end if;
    if jsonb_typeof(v_startup.stage_order) = 'array' then
      select array_agg(lower(step->>'key') order by ordinal)
        into v_allowed_order
        from jsonb_array_elements(v_startup.stage_order) with ordinality as steps(step, ordinal);
    end if;
    if coalesce(cardinality(v_allowed_order), 0) = 0 then
      v_allowed_order := case lower(coalesce(v_startup.stage_track, 'general'))
        when 'general' then array['idea','prototype','live','scaling']
        when 'saas_tech' then array['idea','mvp','beta','live','scaling']
        when 'local_service' then array['idea','pilot','live','scaling']
        when 'consumer_product' then array['idea','prototype','production','retail','scaling']
        when 'venture_journey' then array['problem_solution_fit','product_market_fit','business_model_fit','growth','scale','mature']
        else array['idea','prototype','live','scaling']
      end;
    end if;
    v_current_index := array_position(v_allowed_order, lower(v_startup.stage));
    if v_current_index is null or v_allowed_order[v_current_index + 1] is distinct from lower(p_target_stage) then
      raise exception using errcode = '22023', message = 'stage must advance to the next stage in its track';
    end if;

    if lower(coalesce(v_startup.stage_track, 'general')) = 'venture_journey' then
      if v_startup.stage_order is not null
         or v_startup.stage not in (
           'problem_solution_fit','product_market_fit','business_model_fit','growth','scale','mature'
         ) then
        raise exception using errcode = '22023', message = 'venture stage track has an invalid stage order';
      end if;
        if p_gate_version is distinct from 1 then
          raise exception using errcode = '22023', message = 'unsupported venture gate version';
      end if;
      perform a.id
        from public.startup_stage_gate_assessments as a
        where a.startup_id = p_startup_id and a.stage_key = v_startup.stage
        for update;
      perform e.id
        from public.evidence as e
        where e.startup_id = p_startup_id
          and exists (
            select 1
              from public.startup_stage_gate_assessments as a
              where a.startup_id = p_startup_id
                and a.stage_key = v_startup.stage
                and e.id = any(a.evidence_ids)
          )
        for share;

      with required(stage_key, criterion_key, evidence_rule) as (
        values
          ('problem_solution_fit','customer_problem','primary'),
          ('problem_solution_fit','current_alternative','primary'),
          ('problem_solution_fit','solution_behavior','behavior'),
          ('problem_solution_fit','critical_risks','primary'),
          ('product_market_fit','specific_segment','primary'),
          ('product_market_fit','repeat_usage','behavior'),
          ('product_market_fit','retention_cohorts','measured'),
          ('product_market_fit','pull_and_referrals','behavior'),
          ('business_model_fit','payer_and_price','commitment'),
          ('business_model_fit','unit_economics','measured'),
          ('business_model_fit','repeatable_channel','measured'),
          ('business_model_fit','delivery_capacity','measured'),
          ('growth','acquisition_loop','measured'),
          ('growth','cohort_quality','measured'),
          ('growth','contribution_path','measured'),
          ('growth','operating_capacity','measured'),
          ('scale','repeatable_unit_economics','measured'),
          ('scale','market_replication','behavior'),
          ('scale','reliable_operations','measured'),
          ('scale','capital_and_risk','measured'),
          ('mature','durable_customer_value','measured'),
          ('mature','durable_economics','measured'),
          ('mature','resilience_and_governance','measured'),
          ('mature','strategic_options','primary')
      )
      select exists (
        select 1
          from required as r
          left join public.startup_stage_gate_assessments as a
            on a.startup_id = p_startup_id
           and a.stage_key = r.stage_key
           and a.criterion_key = r.criterion_key
           and a.gate_version = p_gate_version
          where r.stage_key = v_startup.stage
            and (
              a.id is null
              or a.status <> 'passed'
              or nullif(btrim(a.planned_experiment), '') is null
              or a.due_date is null
              or nullif(btrim(a.target), '') is null
              or nullif(btrim(a.observed), '') is null
              or nullif(btrim(a.rationale), '') is null
              or not exists (
                select 1
                  from unnest(a.evidence_ids) as linked(evidence_id)
                  join public.evidence as e
                    on e.id = linked.evidence_id and e.startup_id = p_startup_id
                  where e.evidence_type = 'primary'
                    and coalesce(e.grounding_status, '') not in ('unverified', 'quarantined')
                    and case r.evidence_rule
                      when 'primary' then e.strength in ('time_given','contact_shared','commitment')
                      when 'commitment' then e.strength in ('contact_shared','commitment')
                      when 'behavior' then e.source_type in ('usage_data','preorder')
                        or (e.source_type = 'interview' and e.strength in ('time_given','contact_shared','commitment'))
                      when 'measured' then e.source_type in ('usage_data','preorder')
                      else false
                    end
              )
            )
      ) into v_gate_incomplete;
      if v_gate_incomplete then
        raise exception using errcode = '23514', message = 'venture stage gate is incomplete';
      end if;
      select jsonb_build_object(
        'gate_version', p_gate_version,
        'criteria', coalesce(jsonb_agg(
          jsonb_build_object('criterion_key', a.criterion_key, 'evidence_ids', a.evidence_ids)
          order by a.criterion_key
        ), '[]'::jsonb)
      ) into v_supporting_refs
        from public.startup_stage_gate_assessments as a
        where a.startup_id = p_startup_id
          and a.stage_key = v_startup.stage
          and a.gate_version = p_gate_version;
    elsif p_gate_version is not null then
      raise exception using errcode = '22023', message = 'gate version only applies to venture journey';
    else
      v_supporting_refs := jsonb_build_object('stage_track', v_startup.stage_track);
    end if;

    insert into public.startup_stage_history (
      startup_id, workspace_id, from_stage, to_stage, actor, reason, supporting_refs
    ) values (
      p_startup_id,
      v_startup.workspace_id,
      v_startup.stage,
      p_target_stage,
      'user',
      case when lower(coalesce(v_startup.stage_track, 'general')) = 'venture_journey'
        then 'User advanced after the database verified every current venture gate.'
        else 'User confirmed the next stage in the selected track.'
      end,
      v_supporting_refs
    ) returning id into v_history_id;
    perform pg_catalog.set_config('app.startup_stage_history_id', v_history_id::text, true);
    update public.startups
      set stage = p_target_stage
      where id = p_startup_id;
  else
    if p_target_track is null or p_target_stage is null
       or p_target_track not in ('general','saas_tech','local_service','consumer_product','venture_journey') then
      raise exception using errcode = '22023', message = 'unknown stage track';
    end if;
    if p_target_order is not null then
      if lower(p_target_track) = 'venture_journey'
         or jsonb_typeof(p_target_order) <> 'array' then
        raise exception using errcode = '22023', message = 'invalid custom stage order';
      end if;
      if jsonb_array_length(p_target_order) < 1 or jsonb_array_length(p_target_order) > 12 then
        raise exception using errcode = '22023', message = 'invalid custom stage order';
      end if;
      select exists (
        select 1
          from jsonb_array_elements(p_target_order) as steps(step)
          where jsonb_typeof(step) <> 'object'
             or nullif(btrim(step->>'key'), '') is null
             or length(step->>'key') > 40
             or nullif(btrim(step->>'label'), '') is null
             or length(step->>'label') > 60
      ) or (
        select count(*) <> count(distinct lower(step->>'key'))
          from jsonb_array_elements(p_target_order) as steps(step)
      ) into v_bad_order;
      if v_bad_order then
        raise exception using errcode = '22023', message = 'invalid custom stage order';
      end if;
      select array_agg(lower(step->>'key') order by ordinal)
        into v_allowed_order
        from jsonb_array_elements(p_target_order) with ordinality as steps(step, ordinal);
    else
      v_allowed_order := case lower(p_target_track)
        when 'general' then array['idea','prototype','live','scaling']
        when 'saas_tech' then array['idea','mvp','beta','live','scaling']
        when 'local_service' then array['idea','pilot','live','scaling']
        when 'consumer_product' then array['idea','prototype','production','retail','scaling']
        when 'venture_journey' then array['problem_solution_fit','product_market_fit','business_model_fit','growth','scale','mature']
        else array['idea','prototype','live','scaling']
      end;
    end if;
    v_current_index := array_position(v_allowed_order, lower(v_startup.stage));
    if lower(p_target_track) = 'venture_journey'
       and lower(coalesce(v_startup.stage_track, 'general')) <> 'venture_journey' then
      if lower(p_target_stage) <> v_allowed_order[1] then
        raise exception using errcode = '22023', message = 'venture track must start at the first stage';
      end if;
    elsif v_current_index is not null then
      if lower(p_target_stage) <> lower(v_startup.stage) then
        raise exception using errcode = '22023', message = 'track switch cannot skip a valid current stage';
      end if;
    elsif lower(p_target_stage) is distinct from v_allowed_order[1] then
      raise exception using errcode = '22023', message = 'track switch must start at the first stage';
    end if;
    if not (lower(p_target_stage) = any(v_allowed_order)) then
      raise exception using errcode = '22023', message = 'target stage is not in the selected track';
    end if;
    insert into public.startup_stage_history (
      startup_id, workspace_id, from_stage, to_stage, actor, reason, supporting_refs
    ) values (
      p_startup_id,
      v_startup.workspace_id,
      v_startup.stage,
      p_target_stage,
      'user',
      'User switched the stage track.',
      jsonb_build_object('from_track', v_startup.stage_track, 'to_track', p_target_track)
    ) returning id into v_history_id;
    perform pg_catalog.set_config('app.startup_stage_history_id', v_history_id::text, true);
    update public.startups
      set stage = p_target_stage,
          stage_track = p_target_track,
          stage_order = p_target_order
      where id = p_startup_id;
  end if;

  return query select p_target_stage, v_history_id;
end;
$$;

revoke all on function public.commit_startup_stage_transition(uuid,text,text,text,text,text,jsonb,integer)
  from public, anon;
grant execute on function public.commit_startup_stage_transition(uuid,text,text,text,text,text,jsonb,integer)
  to authenticated;

-- Prevent direct Data API writes from bypassing the transition RPC. The RPC
-- writes the audit row first and sets its id transaction-locally; this trigger
-- accepts a stage/track mutation only when that exact audit entry matches it.
create or replace function private.enforce_startup_stage_audit()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_history_id uuid;
  v_history public.startup_stage_history%rowtype;
begin
  if tg_op = 'INSERT' then
    if lower(coalesce(new.stage_track, 'general')) = 'venture_journey'
       and (new.stage <> 'problem_solution_fit' or new.stage_order is not null) then
      raise exception using errcode = '22023', message = 'venture track must start at problem_solution_fit';
    end if;
    return new;
  end if;

  if new.stage is not distinct from old.stage
     and new.stage_track is not distinct from old.stage_track
     and new.stage_order is not distinct from old.stage_order then
    return new;
  end if;

  v_history_id := nullif(current_setting('app.startup_stage_history_id', true), '')::uuid;
  if v_history_id is null then
    raise exception using errcode = '42501', message = 'stage and track changes require an audited transition';
  end if;
  select h.* into v_history
    from public.startup_stage_history as h
    where h.id = v_history_id
      and h.startup_id = old.id
      and h.workspace_id is not distinct from old.workspace_id
      and h.from_stage is not distinct from old.stage
      and h.to_stage is not distinct from new.stage
    for key share;
  if not found then
    raise exception using errcode = '42501', message = 'matching stage audit entry is required';
  end if;
  if new.stage_track is distinct from old.stage_track
     and (v_history.supporting_refs->>'from_track' is distinct from old.stage_track
       or v_history.supporting_refs->>'to_track' is distinct from new.stage_track) then
    raise exception using errcode = '42501', message = 'matching track audit entry is required';
  end if;
  if lower(coalesce(new.stage_track, 'general')) = 'venture_journey'
     and (new.stage_order is not null
       or new.stage not in ('problem_solution_fit','product_market_fit','business_model_fit','growth','scale','mature')) then
    raise exception using errcode = '22023', message = 'venture track has an invalid stage configuration';
  end if;
  return new;
end;
$$;

revoke all on function private.enforce_startup_stage_audit() from public, anon, authenticated;
drop trigger if exists enforce_startup_stage_audit on public.startups;
create trigger enforce_startup_stage_audit
  before insert or update of stage, stage_track, stage_order on public.startups
  for each row execute function private.enforce_startup_stage_audit();

-- Stage history is an audit log: reads remain available to project members,
-- but every mutation must pass through the transaction above.
drop policy if exists "stage_history_insert" on public.startup_stage_history;
drop policy if exists "stage_history_update" on public.startup_stage_history;
revoke insert, update, delete on public.startup_stage_history from anon, authenticated;
grant select on public.startup_stage_history to authenticated;

-- Gate rows can only be changed for the startup's current stage. Audit every
-- accepted insert/update as an immutable snapshot so edits never erase history.
drop policy if exists "stage_gate_assessments_all" on public.startup_stage_gate_assessments;
drop policy if exists "stage_gate_assessments_select" on public.startup_stage_gate_assessments;
drop policy if exists "stage_gate_assessments_insert" on public.startup_stage_gate_assessments;
drop policy if exists "stage_gate_assessments_update" on public.startup_stage_gate_assessments;

create policy "stage_gate_assessments_select" on public.startup_stage_gate_assessments
  for select to authenticated
  using (startup_id in (
    select s.id from public.startups as s
    where (s.workspace_id is not null and private.is_workspace_member(s.workspace_id))
       or s.owner_id = (select auth.uid())
  ));

create policy "stage_gate_assessments_insert" on public.startup_stage_gate_assessments
  for insert to authenticated
  with check (
    updated_by = (select auth.uid())
    and owner_id = (select auth.uid())
    and startup_id in (
      select s.id from public.startups as s
      where s.stage = stage_key
        and s.workspace_id is not distinct from startup_stage_gate_assessments.workspace_id
        and ((s.workspace_id is not null and private.workspace_role(s.workspace_id) in ('owner','admin','member'))
          or s.owner_id = (select auth.uid()))
    )
  );

create policy "stage_gate_assessments_update" on public.startup_stage_gate_assessments
  for update to authenticated
  using (startup_id in (
    select s.id from public.startups as s
    where s.stage = stage_key
      and s.workspace_id is not distinct from startup_stage_gate_assessments.workspace_id
      and ((s.workspace_id is not null and private.is_workspace_member(s.workspace_id))
        or s.owner_id = (select auth.uid()))
  ))
  with check (
    updated_by = (select auth.uid())
    and owner_id = (select auth.uid())
    and startup_id in (
      select s.id from public.startups as s
      where s.stage = stage_key
        and s.workspace_id is not distinct from startup_stage_gate_assessments.workspace_id
        and ((s.workspace_id is not null and private.workspace_role(s.workspace_id) in ('owner','admin','member'))
          or s.owner_id = (select auth.uid()))
    )
  );

create table if not exists public.startup_stage_gate_assessment_history (
  id uuid primary key default gen_random_uuid(),
  assessment_id uuid not null,
  startup_id uuid not null references public.startups(id) on delete cascade,
  workspace_id uuid references public.workspaces(id) on delete cascade,
  stage_key text not null,
  criterion_key text not null,
  gate_version integer not null,
  operation text not null check (operation in ('INSERT','UPDATE')),
  snapshot jsonb not null,
  changed_by uuid references auth.users(id) on delete set null,
  recorded_at timestamptz not null default now()
);

create index if not exists startup_stage_gate_history_startup_idx
  on public.startup_stage_gate_assessment_history (startup_id, stage_key, criterion_key, recorded_at desc);
alter table public.startup_stage_gate_assessment_history enable row level security;
revoke all on public.startup_stage_gate_assessment_history from anon, authenticated;
grant select on public.startup_stage_gate_assessment_history to authenticated;
revoke delete on public.startup_stage_gate_assessments from anon, authenticated;
drop policy if exists "stage_gate_assessment_history_select" on public.startup_stage_gate_assessment_history;
create policy "stage_gate_assessment_history_select" on public.startup_stage_gate_assessment_history
  for select to authenticated
  using (startup_id in (
    select s.id from public.startups as s
    where (s.workspace_id is not null and private.is_workspace_member(s.workspace_id))
       or s.owner_id = (select auth.uid())
  ));

create or replace function private.capture_stage_gate_assessment_history()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.startup_stage_gate_assessment_history (
    assessment_id, startup_id, workspace_id, stage_key, criterion_key,
    gate_version, operation, snapshot, changed_by
  ) values (
    new.id, new.startup_id, new.workspace_id, new.stage_key, new.criterion_key,
    new.gate_version, tg_op, to_jsonb(new), (select auth.uid())
  );
  return new;
end;
$$;

revoke all on function private.capture_stage_gate_assessment_history() from public, anon, authenticated;
drop trigger if exists capture_stage_gate_assessment_history on public.startup_stage_gate_assessments;
create trigger capture_stage_gate_assessment_history
  after insert or update on public.startup_stage_gate_assessments
  for each row execute function private.capture_stage_gate_assessment_history();
