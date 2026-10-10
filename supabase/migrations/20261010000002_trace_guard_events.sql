-- Task 1 tools-gateway: guard-decision trace columns (plan v2 Task 1 Step 3).
--
-- Table note (spec-wins deviation, recorded in task-1-report.md): the brief
-- names assistant_traces.guard_decision + assistant_events.guard_blocked, but
-- neither table exists — the trace store is public.trace_events (0000:171) and
-- traceTool inserts there. The columns land on trace_events instead.
-- Apply AFTER 20261010000001_assistant_tool_quota.sql, in filename order.

alter table public.trace_events
  add column if not exists guard_decision text default 'allow'
    check (guard_decision in ('allow', 'deny', 'advisory'));
alter table public.trace_events
  add column if not exists guard_blocked boolean default false;
