-- Task 1 tools-gateway: per-family assistant tool quota ledger (spec §2 quota
-- families, EXACT 0015 assistant_quota pattern). Day-partitioned counters per
-- (user, family, UTC day); the daily global chat quota stays in
-- assistant_quota (0015). Apply AFTER 20261010_decisions_scorecard.sql, in
-- filename order.
--
-- Service-role only: RLS enabled with ZERO policies (mirrors assistant_quota,
-- 0015:53-54). Access is via the SECURITY DEFINER RPCs below; the explicit
-- table REVOKEs make the no-anon invariant checkable in role_table_grants.
-- Caps are caller-passed p_max from FAMILY_QUOTA_MAX in
-- apps/web/src/lib/assistant/quota.ts (single source; 0015 passes p_max the
-- same way). Unknown families throw in the TS wrapper before any RPC
-- (fail-closed, never Budget); the RPCs grant only what p_max allows.

create table if not exists public.assistant_tool_quota (
  user_id uuid not null references auth.users (id) on delete cascade,
  family text not null,
  day date not null,
  used_count integer not null default 0 check (used_count >= 0),
  primary key (user_id, family, day)
);
alter table public.assistant_tool_quota enable row level security;
-- No policies by design (service-role only). Do NOT add policies here.
revoke all on table public.assistant_tool_quota from public, anon, authenticated;

-- Consume `p_units` (default 1) of `p_family` quota against caller-passed
-- `p_max`. Atomic upsert + row-locked (FOR UPDATE) read + conditional bump,
-- mirroring consume_assistant_message (0015:56-70). Denial returns
-- allowed=false WITHOUT charging (the TS wrapper returns it, never throws,
-- so chat keeps per-tool partial success).
create or replace function public.consume_tool_family(p_user uuid, p_family text, p_max integer, p_units integer default 1)
returns table (allowed boolean, used integer, max integer)
language plpgsql security definer set search_path = '' as $$
declare v_used integer; v_day date := (now() at time zone 'utc')::date; v_units integer := greatest(coalesce(p_units, 1), 1);
begin
  insert into public.assistant_tool_quota as q (user_id, family, day, used_count)
  values (p_user, p_family, v_day, 0)
  on conflict (user_id, family, day) do nothing;
  select q.used_count into v_used from public.assistant_tool_quota as q
   where q.user_id = p_user and q.family = p_family and q.day = v_day for update;
  if v_used + v_units > p_max then
    return query select false, v_used, p_max;
  else
    update public.assistant_tool_quota as q set used_count = used_count + v_units
     where q.user_id = p_user and q.family = p_family and q.day = v_day;
    return query select true, v_used + v_units, p_max;
  end if;
end; $$;
revoke all on function public.consume_tool_family(uuid, text, integer, integer) from public;
-- Explicit anon revoke: project default privileges auto-grant EXECUTE to anon at
-- CREATE time, which REVOKE FROM PUBLIC does not strip (0011 precedent).
revoke all on function public.consume_tool_family(uuid, text, integer, integer) from anon;
grant execute on function public.consume_tool_family(uuid, text, integer, integer) to authenticated, service_role;

-- Refund one family unit on today's UTC row (floor 0, no row lock — mirrors 0015:78-83).
create or replace function public.refund_tool_family(p_user uuid, p_family text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  update public.assistant_tool_quota as q set used_count = greatest(used_count - 1, 0)
   where q.user_id = p_user and q.family = p_family and q.day = (now() at time zone 'utc')::date;
end; $$;
revoke all on function public.refund_tool_family(uuid, text) from public;
revoke all on function public.refund_tool_family(uuid, text) from anon;
grant execute on function public.refund_tool_family(uuid, text) to authenticated, service_role;

-- Single-STATEMENT combined refund: decrements BOTH the global daily ledger
-- (assistant_quota, today's UTC row) and the family ledger in ONE statement
-- (stacked side-effect CTEs under one SELECT = one implicit transaction, so
-- crash-between skew is impossible). Called ONLY on AssistantOutageError
-- pre-dispatch (the family decrement clamps at 0 when the family was never
-- consumed pre-dispatch). Two sequential RPCs are FORBIDDEN for this path
-- (spec §5/§6).
create or replace function public.refund_both_global_and_family(p_user uuid, p_family text)
returns void language plpgsql security definer set search_path = '' as $$
declare v_touched integer;
begin
  with g as (
    update public.assistant_quota set used_count = greatest(used_count - 1, 0)
     where user_id = p_user and day = (now() at time zone 'utc')::date
    returning 1
  ),
  f as (
    update public.assistant_tool_quota as q set used_count = greatest(used_count - 1, 0)
     where q.user_id = p_user and q.family = p_family and q.day = (now() at time zone 'utc')::date
    returning 1
  )
  select (select count(*) from g) + (select count(*) from f) into v_touched;
end; $$;
revoke all on function public.refund_both_global_and_family(uuid, text) from public;
revoke all on function public.refund_both_global_and_family(uuid, text) from anon;
grant execute on function public.refund_both_global_and_family(uuid, text) to authenticated, service_role;
