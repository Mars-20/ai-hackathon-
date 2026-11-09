-- ============================================================
-- Post-Audit Hardening & Fixes
--
-- Resolves DB Linter errors & security warnings:
-- 1. Sets security_invoker = true on assistant_team_activity view
-- 2. Enables RLS on public.encryption_inventory and public.tenant_data_tables
-- 3. Sets immutable search_path on log_assistant_action and touch_assistant_task
-- 4. Revokes anonymous execute privileges on internal RPC functions
-- ============================================================

-- 1. Harden View: assistant_team_activity (security_invoker = true)
create or replace view public.assistant_team_activity
with (security_invoker = true) as
select
  al.workspace_id,
  al.user_id,
  p.email,
  count(*) filter (where al.action_type = 'tool_call') as tool_calls_total,
  count(*) filter (where al.action_type = 'quota_consumed') as quota_consumed,
  count(*) filter (where al.success = false) as errors_total,
  max(al.created_at) as last_active_at,
  count(*) filter (
    where al.created_at > now() - interval '24 hours'
  ) as actions_last_24h
from public.assistant_audit_log al
left join public.profiles p on p.user_id = al.user_id
where al.workspace_id is not null
group by al.workspace_id, al.user_id, p.email;

-- 2. Enable RLS on encryption_inventory metadata table
alter table if exists public.encryption_inventory enable row level security;

drop policy if exists encryption_inventory_read_all on public.encryption_inventory;
create policy encryption_inventory_read_all on public.encryption_inventory
  for select to authenticated using (true);

-- 3. Enable RLS on tenant_data_tables registry
alter table if exists public.tenant_data_tables enable row level security;

drop policy if exists tenant_data_tables_read_all on public.tenant_data_tables;
create policy tenant_data_tables_read_all on public.tenant_data_tables
  for select to authenticated using (true);

-- 4. Search path hardening: touch_assistant_task
create or replace function public.touch_assistant_task()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  new.updated_at := now();
  if new.status in ('completed', 'failed', 'cancelled') and old.status = 'active' then
    new.completed_at := now();
  end if;
  return new;
end;
$$;

-- 5. Search path & authz hardening: log_assistant_action
create or replace function public.log_assistant_action(
  p_user_id     uuid,
  p_workspace_id uuid default null,
  p_action_type text default 'tool_call',
  p_tool_name   text default null,
  p_summary     text default null,
  p_success     boolean default true,
  p_error_code  text default null,
  p_duration_ms int default null,
  p_conversation_id uuid default null
)
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_id uuid;
begin
  insert into public.assistant_audit_log (
    user_id, workspace_id, action_type, tool_name,
    summary, success, error_code, duration_ms, conversation_id
  ) values (
    p_user_id, p_workspace_id, p_action_type, p_tool_name,
    left(p_summary, 500), p_success, p_error_code, p_duration_ms, p_conversation_id
  ) returning id into v_id;
  return v_id;
exception when others then
  return null;
end;
$$;

revoke execute on function public.log_assistant_action(uuid, uuid, text, text, text, boolean, text, int, uuid) from public, anon;
grant execute on function public.log_assistant_action(uuid, uuid, text, text, text, boolean, text, int, uuid) to authenticated, service_role;

-- 6. Revoke anon execute on internal assertion RPCs
revoke execute on function public.assert_write_scope(text) from public, anon;
grant execute on function public.assert_write_scope(text) to authenticated, service_role;

revoke execute on function public.block_prospect_search_mutation() from public, anon;
grant execute on function public.block_prospect_search_mutation() to authenticated, service_role;
