-- Task 1 tools-gateway: per-family assistant tool quota ledger (plan v2 Task 1,
-- spec §2 quota families). Lifetime counters per (user, family); the daily
-- global chat quota stays in assistant_quota (0015). Apply AFTER
-- 20261010_decisions_scorecard.sql, in filename order.
--
-- Service-role only: RLS enabled with ZERO policies (mirrors assistant_quota,
-- 0015:53-54). Access is via the SECURITY DEFINER RPCs below; the explicit
-- table REVOKEs make the no-anon invariant checkable in role_table_grants.

create table if not exists public.tool_family_quota (
  user_id uuid not null references auth.users (id) on delete cascade,
  family text not null,
  used integer not null default 0 check (used >= 0),
  max integer not null default 20 check (max > 0),
  primary key (user_id, family)
);
alter table public.tool_family_quota enable row level security;
-- No policies by design (service-role only). Do NOT add policies here.
revoke all on table public.tool_family_quota from public, anon, authenticated;

-- Server-side family max map (single source of truth; TS mirrors it read-only).
-- analysis/memory/generation 20, planning/reflection 10, anything else 20
-- is NOT granted: unknown families raise fail-closed (no unmapped-tool bypass).
create or replace function public.consume_tool_family(p_user uuid, p_family text, p_units integer default 1)
returns table (allowed boolean, used integer, max integer)
language plpgsql security definer set search_path = '' as $$
declare v_used integer; v_max integer; v_units integer := greatest(coalesce(p_units, 1), 1);
begin
  case p_family
    when 'analysis' then v_max := 20;
    when 'memory' then v_max := 20;
    when 'generation' then v_max := 20;
    when 'planning' then v_max := 10;
    when 'reflection' then v_max := 10;
    else raise exception 'unknown tool family: %', p_family;
  end case;
  insert into public.tool_family_quota as q (user_id, family, used, max)
  values (p_user, p_family, 0, v_max)
  on conflict (user_id, family) do update set max = excluded.max;
  select q.used into v_used from public.tool_family_quota as q
   where q.user_id = p_user and q.family = p_family for update;
  if v_used + v_units > v_max then
    return query select false, v_used, v_max;
  else
    update public.tool_family_quota as q set used = used + v_units
     where q.user_id = p_user and q.family = p_family;
    return query select true, v_used + v_units, v_max;
  end if;
end; $$;
revoke all on function public.consume_tool_family(uuid, text, integer) from public;
-- Explicit anon revoke: project default privileges auto-grant EXECUTE to anon at
-- CREATE time, which REVOKE FROM PUBLIC does not strip (0011 precedent).
revoke all on function public.consume_tool_family(uuid, text, integer) from anon;
grant execute on function public.consume_tool_family(uuid, text, integer) to authenticated, service_role;

-- Refund one family unit (floor 0, no row lock — mirrors 0015:78-83).
create or replace function public.refund_tool_family(p_user uuid, p_family text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  update public.tool_family_quota as q set used = greatest(used - 1, 0)
   where q.user_id = p_user and q.family = p_family;
end; $$;
revoke all on function public.refund_tool_family(uuid, text) from public;
revoke all on function public.refund_tool_family(uuid, text) from anon;
grant execute on function public.refund_tool_family(uuid, text) to authenticated, service_role;

-- Single-RPC combined refund: decrements BOTH the global daily ledger
-- (assistant_quota, today's UTC row) and the family ledger in ONE transaction.
-- Called ONLY on AssistantOutageError pre-dispatch. Two sequential RPCs are
-- FORBIDDEN for this path (crash-between = ledger skew, spec §5/§6).
create or replace function public.refund_both_global_and_family(p_user uuid, p_family text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  update public.assistant_quota set used_count = greatest(used_count - 1, 0)
   where user_id = p_user and day = (now() at time zone 'utc')::date;
  update public.tool_family_quota as q set used = greatest(used - 1, 0)
   where q.user_id = p_user and q.family = p_family;
end; $$;
revoke all on function public.refund_both_global_and_family(uuid, text) from public;
revoke all on function public.refund_both_global_and_family(uuid, text) from anon;
grant execute on function public.refund_both_global_and_family(uuid, text) to authenticated, service_role;
