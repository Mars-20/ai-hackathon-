-- Hardening of the integration tables.
--
-- The original policies were "for all" policies scoped by workspace
-- membership. Two problems followed from that:
--
--   1. Every member of a workspace could read the credential material:
--      api_keys.key_hash, webhook_subscriptions.secret_hash and
--      oauth_clients.client_secret_hash / access_token_hash. A hash is not a
--      secret, but it does not belong in the hands of every member either.
--   2. "for all" also granted write access. On api_access_log that let a
--      member delete or rewrite the audit trail of their own tenant.
--
-- The fix has two parts:
--   * the column privileges of `authenticated` are reduced to the columns
--     that are not credential material. The service role keeps full access,
--     and every server side adapter reads with the service role.
--   * every policy is split per operation: reads for the members, writes for
--     the workspace owners and admins, and no write access at all on the
--     access log, which only the service role writes.

-- ============================================================
-- 1. api_keys
-- ============================================================
drop policy if exists "api_keys_tenant_isolation" on public.api_keys;

create policy "api_keys_read_members"
  on public.api_keys
  for select to authenticated
  using (private.is_workspace_member(workspace_id));

create policy "api_keys_write_admins"
  on public.api_keys
  for all to authenticated
  using (private.workspace_role(workspace_id) in ('owner', 'admin'))
  with check (private.workspace_role(workspace_id) in ('owner', 'admin'));

revoke select on public.api_keys from authenticated;
grant select (
  id,
  workspace_id,
  name,
  key_prefix,
  scopes,
  rate_limit_per_minute,
  last_used_at,
  expires_at,
  is_active,
  created_by,
  created_at,
  deleted_at
) on public.api_keys to authenticated;

-- ============================================================
-- 2. webhook_subscriptions
-- ============================================================
drop policy if exists "webhook_subscriptions_tenant_isolation"
  on public.webhook_subscriptions;

create policy "webhook_subscriptions_read_members"
  on public.webhook_subscriptions
  for select to authenticated
  using (private.is_workspace_member(workspace_id));

create policy "webhook_subscriptions_write_admins"
  on public.webhook_subscriptions
  for all to authenticated
  using (private.workspace_role(workspace_id) in ('owner', 'admin'))
  with check (private.workspace_role(workspace_id) in ('owner', 'admin'));

revoke select on public.webhook_subscriptions from authenticated;
grant select (
  id,
  workspace_id,
  event_type,
  endpoint_url,
  is_active,
  created_by,
  created_at,
  deleted_at
) on public.webhook_subscriptions to authenticated;

-- ============================================================
-- 3. webhook_deliveries
-- ============================================================
drop policy if exists "webhook_deliveries_tenant_isolation"
  on public.webhook_deliveries;

create policy "webhook_deliveries_read_members"
  on public.webhook_deliveries
  for select to authenticated
  using (
    subscription_id in (
      select ws.id
      from public.webhook_subscriptions ws
      where private.is_workspace_member(ws.workspace_id)
    )
  );

-- The deliveries are written by the webhook engine, which runs with the
-- service role. No member may rewrite the delivery history.

-- ============================================================
-- 4. api_access_log
-- ============================================================
drop policy if exists "api_access_log_tenant_isolation" on public.api_access_log;

create policy "api_access_log_read_admins"
  on public.api_access_log
  for select to authenticated
  using (private.workspace_role(workspace_id) in ('owner', 'admin'));

-- The log is written by the service role. A member may read the entries of
-- their own workspace but may never delete or rewrite them.

-- ============================================================
-- 5. improvement_signals
-- ============================================================
drop policy if exists "improvement_signals_tenant_isolation"
  on public.improvement_signals;

create policy "improvement_signals_read_admins"
  on public.improvement_signals
  for select to authenticated
  using (private.workspace_role(workspace_id) in ('owner', 'admin'));

-- The signals are written by the verifier with the service role.

-- ============================================================
-- 6. oauth_clients
-- ============================================================
drop policy if exists oauth_clients_select on public.oauth_clients;
drop policy if exists oauth_clients_insert on public.oauth_clients;
drop policy if exists oauth_clients_update on public.oauth_clients;
drop policy if exists oauth_clients_delete on public.oauth_clients;

create policy "oauth_clients_read_admins"
  on public.oauth_clients
  for select to authenticated
  using (private.workspace_role(workspace_id) in ('owner', 'admin'));

create policy "oauth_clients_write_admins"
  on public.oauth_clients
  for all to authenticated
  using (private.workspace_role(workspace_id) in ('owner', 'admin'))
  with check (private.workspace_role(workspace_id) in ('owner', 'admin'));

revoke select on public.oauth_clients from authenticated;
grant select (
  id,
  workspace_id,
  client_id,
  scopes,
  expires_at,
  is_active,
  created_by,
  created_at
) on public.oauth_clients to authenticated;

-- ============================================================
-- 7. A credential that was staged for erasure must not authenticate
-- ============================================================
-- The staged erasure only sets `deleted_at`. The credential lookup therefore
-- has to skip the staged rows, which the server side adapters do. This index
-- keeps that lookup cheap.
create index if not exists idx_api_keys_prefix_active
  on public.api_keys (key_prefix)
  where deleted_at is null;

-- ============================================================
-- 8. The Apollo write path is a service role operation
-- ============================================================
-- `create function` grants EXECUTE to PUBLIC by default, so every role could
-- call the scope pinned insert and write prospect rows for any startup. The
-- write path runs with the service role only, and the function refuses a row
-- whose startup is soft deleted.
revoke all on function public.apollo_prospect_insert(jsonb) from public;
revoke all on function public.apollo_prospect_insert(jsonb) from anon;
revoke all on function public.apollo_prospect_insert(jsonb) from authenticated;
grant execute on function public.apollo_prospect_insert(jsonb) to service_role;

create or replace function public.apollo_prospect_insert(p_rows jsonb)
returns integer
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_count integer;
  v_startup_id uuid;
begin
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' then
    raise exception 'The prospect rows must be a JSON array';
  end if;
  -- Every row must point at a live startup. The foreign key on
  -- prospects.startup_id already rejects an unknown id; this rejects a
  -- startup that was soft deleted in the meantime.
  for v_startup_id in
    select (r->>'startup_id')::uuid
    from jsonb_array_elements(p_rows) as r
  loop
    if v_startup_id is null then
      raise exception 'Every prospect row must carry a startup_id';
    end if;
    if not exists (
      select 1 from public.startups s
      where s.id = v_startup_id and s.deleted_at is null
    ) then
      raise exception 'The startup % is not available', v_startup_id;
    end if;
  end loop;
  perform public.set_write_scope('prospects');
  insert into public.prospects (
    startup_id,
    apollo_id,
    company_name,
    contact_name,
    name,
    company,
    title,
    email,
    match_reason
  )
  select
    (r->>'startup_id')::uuid,
    r->>'apollo_id',
    r->>'company_name',
    r->>'contact_name',
    r->>'name',
    r->>'company',
    r->>'title',
    r->>'email',
    r->>'match_reason'
  from jsonb_array_elements(p_rows) as r;
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

revoke all on function public.apollo_prospect_insert(jsonb) from public;
revoke all on function public.apollo_prospect_insert(jsonb) from anon;
revoke all on function public.apollo_prospect_insert(jsonb) from authenticated;
grant execute on function public.apollo_prospect_insert(jsonb) to service_role;
