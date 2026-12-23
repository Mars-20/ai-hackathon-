-- Remove default PostgREST grants from internal ledgers and privileged RPCs.
-- These paths are called by server-side service-role clients only.

begin;

revoke all privileges on table
  public.assistant_quota,
  public.owner_alerts,
  public.trial_claims,
  public.workspace_spend
from public, anon, authenticated;
grant all privileges on table
  public.assistant_quota,
  public.owner_alerts,
  public.trial_claims,
  public.workspace_spend
to service_role;

-- Spend ledger functions accept arbitrary keys and amounts; they must never be
-- callable by public or user JWTs.
revoke all on function public.add_workspace_spend(text, numeric)
  from public, anon, authenticated;
grant execute on function public.add_workspace_spend(text, numeric)
  to service_role;
revoke all on function public.get_workspace_spend(text)
  from public, anon, authenticated;
grant execute on function public.get_workspace_spend(text)
  to service_role;

-- The route calls this with a service-role client after its own user checks.
-- The RPC itself accepts arbitrary user ids and therefore must not be user-callable.
revoke all on function public.consume_trial(uuid, uuid)
  from public, anon, authenticated;
grant execute on function public.consume_trial(uuid, uuid)
  to service_role;

-- Internal encryption and write-scope context helpers must not be exposed as
-- PostgREST RPCs. Trigger owners can still invoke them internally.
revoke all on function public.encryption_key()
  from public, anon, authenticated;
grant execute on function public.encryption_key() to service_role;
revoke all on function public.encrypt_sensitive_text(text)
  from public, anon, authenticated;
grant execute on function public.encrypt_sensitive_text(text) to service_role;
revoke all on function public.decrypt_sensitive_text(bytea)
  from public, anon, authenticated;
grant execute on function public.decrypt_sensitive_text(bytea) to service_role;
revoke all on function public.set_write_scope(text)
  from public, anon, authenticated;
grant execute on function public.set_write_scope(text) to service_role;
revoke all on function public.get_app_context()
  from public, anon, authenticated;
grant execute on function public.get_app_context() to service_role;

-- This audit RPC accepts caller-supplied actor and workspace ids. The current
-- application has no direct client call; server-side writes use service_role.
revoke all on function public.log_assistant_action(uuid, uuid, text, text, text, boolean, text, integer, uuid)
  from public, anon, authenticated;
grant execute on function public.log_assistant_action(uuid, uuid, text, text, text, boolean, text, integer, uuid)
  to service_role;

-- Admin checks may inspect another account only when the caller is already an
-- admin (or is service_role). Ordinary users can check only themselves.
create or replace function public.is_platform_admin(p_user uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.platform_admins
    where user_id = p_user
  )
  and (
    p_user = (select auth.uid())
    or (select auth.role()) = 'service_role'
    or exists (
      select 1
      from public.platform_admins
      where user_id = (select auth.uid())
    )
  );
$$;
revoke all on function public.is_platform_admin(uuid) from public, anon;
grant execute on function public.is_platform_admin(uuid) to authenticated, service_role;

commit;
