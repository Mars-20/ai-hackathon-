-- Phase 8: white-label and tenant customization storage.
--
-- 1. tenant_customizations gains the support contact link used by the
--    "this pack is not enabled in your environment" message (Req 7.5).
-- 2. tenant_custom_packs stores the Skill Packs a tenant creates for itself.
--    workspace_pack_settings.pack_id points at the global skill_packs
--    registry, so a tenant private pack cannot live there (Req 7.4).
-- 3. pack_update_notices stores the 48 hour notice sent to every tenant that
--    uses a pack before a base pack update is applied (Req 7.8).

alter table public.owner_alerts
  drop constraint if exists owner_alerts_kind_check;

alter table public.owner_alerts
  add constraint owner_alerts_kind_check
  check (
    kind in (
      'subscription_request',
      'pack_regression',
      'manual_review',
      'pack_update'
    )
  );

alter table public.tenant_customizations
  add column if not exists support_contact_url text null;

create table if not exists public.tenant_custom_packs (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  pack_id text not null,
  name text not null,
  description text not null default '',
  manifest jsonb not null default '{}'::jsonb,
  playbooks jsonb not null default '{}'::jsonb,
  knowledge jsonb not null default '{}'::jsonb,
  is_active boolean not null default true,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  unique (workspace_id, pack_id)
);

create index if not exists tenant_custom_packs_workspace
  on public.tenant_custom_packs (workspace_id);

alter table public.tenant_custom_packs enable row level security;

create policy tenant_custom_packs_select on public.tenant_custom_packs
  for select to authenticated
  using (workspace_id in (
    select workspace_id from public.workspace_members where user_id = auth.uid()
  ));

create policy tenant_custom_packs_insert on public.tenant_custom_packs
  for insert to authenticated
  with check (workspace_id in (
    select workspace_id from public.workspace_members where user_id = auth.uid()
  ));

create policy tenant_custom_packs_update on public.tenant_custom_packs
  for update to authenticated
  using (workspace_id in (
    select workspace_id from public.workspace_members where user_id = auth.uid()
  ))
  with check (workspace_id in (
    select workspace_id from public.workspace_members where user_id = auth.uid()
  ));

create policy tenant_custom_packs_delete on public.tenant_custom_packs
  for delete to authenticated
  using (workspace_id in (
    select workspace_id from public.workspace_members where user_id = auth.uid()
  ));

create table if not exists public.pack_update_notices (
  id uuid primary key default gen_random_uuid(),
  pack_id text not null,
  version text not null,
  note text not null default '',
  effective_at timestamptz not null,
  notified_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);

create index if not exists pack_update_notices_pack
  on public.pack_update_notices (pack_id, effective_at desc);

alter table public.pack_update_notices enable row level security;

create policy pack_update_notices_select on public.pack_update_notices
  for select to authenticated
  using (true);

comment on table public.tenant_custom_packs is
  'Tenant private Skill Packs (Req 7.4).';

comment on table public.pack_update_notices is
  '48 hour notice of a base pack update (Req 7.8).';
