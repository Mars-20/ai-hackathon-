-- Professional AI Harness — Phase 3 (HERMAS): widen trace_events.event_type
-- CHECK with EXACTLY the three HERMAS literals the orchestrator records
-- (spec design.md §"HERMAS Orchestrator": her mas:no_pack_match,
-- her mas:health_alert, and tasks.md 3.2's her mas:dispatch_timeout).
--
-- The canonical set after 20261010000002_trace_guard_events.sql ends at
-- guard_blocked. Without this widening the inserts fail with 23514 and the
-- orchestrator's best-effort catch{} would silently drop the audit trail —
-- Req 2.7/2.10/2.11 all require those events to be recorded.
--
-- CHECK-only: NO new columns, NO lenient defaults (fail-closed). NEVER edit
-- 0011/0013/0002 — history is immutable. Apply AFTER
-- 20261016000001_rls_policies.sql, in filename order.
do $$
declare cname text;
declare cdef text;
begin
  -- Deterministic pick: the canonical name wins outright; single row
  -- (0013 §1-3 / 0002 precedent — never an arbitrary drop).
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
        'guard_decision','guard_blocked',
        'hermas:no_pack_match','hermas:dispatch_timeout','hermas:health_alert'));
  elsif cdef like '%hermas:no_pack_match%' and cdef like '%hermas:health_alert%'
        and cdef like '%hermas:dispatch_timeout%' then
    -- Already widened: strict no-op (re-runs safe).
    raise notice 'hermas: trace event types already present in %, nothing to do', cname;
  elsif cname = 'trace_events_event_type_check' and cdef like '%guard_blocked%' then
    -- Expected current set (0011:47-49 + 0013:40-41 + 0002): widen by exactly
    -- three literals.
    execute format('alter table public.trace_events drop constraint %I', cname);
    alter table public.trace_events add constraint trace_events_event_type_check
      check (event_type in ('tool_call','tool_result','verification','decision','error',
        'skill_start','skill_end','companion_inject','companion_infer','companion_decide',
        'guard_decision','guard_blocked',
        'hermas:no_pack_match','hermas:dispatch_timeout','hermas:health_alert'));
  else
    -- Unknown constraint shape: NEVER drop blindly. A human intervenes
    -- (0013/0002 precedent).
    raise notice 'hermas: unexpected CHECK % kept untouched (definition: %)', cname, cdef;
  end if;
end $$;
