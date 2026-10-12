-- Task 1 tools-gateway: widen trace_events.event_type CHECK with EXACTLY the
-- two guard literals (spec §2 trace taxonomy + m2). The current canonical set
-- ends at companion_decide (0011:47-49, 0013:40-41); missing widening → 23514
-- + silent catch{} drop at http.ts:436-438 (the audit would vanish).
-- CHECK-only: NO new columns, NO lenient defaults (fail-closed). NEVER edit
-- 0011/0013 — history is immutable. Apply AFTER
-- 20261010000001_assistant_tool_quota.sql, in filename order.
do $$
declare cname text;
declare cdef text;
begin
  -- Deterministic pick: the canonical name wins outright; single row (0013
  -- §1-3 precedent — never an arbitrary drop).
  select conname, pg_get_constraintdef(oid) into cname, cdef
    from pg_constraint
   where conrelid = 'public.trace_events'::regclass and contype = 'c'
     and (conname = 'trace_events_event_type_check'
       or pg_get_constraintdef(oid) like '%event_type%')
   order by case when conname = 'trace_events_event_type_check' then 0 else 1 end,
     conname
   limit 1;

  if cname is null then
    -- No event_type CHECK at all: create the widened canonical directly.
    alter table public.trace_events add constraint trace_events_event_type_check
      check (event_type in ('tool_call','tool_result','verification','decision','error',
        'skill_start','skill_end','companion_inject','companion_infer','companion_decide',
        'guard_decision','guard_blocked'));
  elsif cdef like '%guard_decision%' and cdef like '%guard_blocked%' then
    -- Already widened: strict no-op (re-runs safe).
    raise notice 'm2: guard types already present in %, nothing to do', cname;
  elsif cname = 'trace_events_event_type_check' and cdef like '%companion_decide%' then
    -- Expected current set (0011:47-49 + 0013:40-41): widen by exactly two literals.
    execute format('alter table public.trace_events drop constraint %I', cname);
    alter table public.trace_events add constraint trace_events_event_type_check
      check (event_type in ('tool_call','tool_result','verification','decision','error',
        'skill_start','skill_end','companion_inject','companion_infer','companion_decide',
        'guard_decision','guard_blocked'));
  else
    -- Unknown constraint shape: NEVER drop blindly. A human intervenes (0013 precedent).
    raise notice 'm2: unexpected CHECK % kept untouched (definition: %)', cname, cdef;
  end if;
end $$;
