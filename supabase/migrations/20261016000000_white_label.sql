-- Migration: White-Label & Tenant Customizations
-- Task 1.5 — Professional AI Harness
-- Requirements: 7.1, 7.7, 11.2

-- White-label configuration for each tenant (1:1 relationship with workspace)
-- Stores brand identity, locale preference, and data retention policy per tenant.
-- Isolated entirely via RLS on the workspaces table — no cross-tenant queries possible.
create table if not exists tenant_customizations (
  workspace_id uuid primary key references workspaces(id) on delete cascade,

  -- Brand identity (Req 7.1)
  platform_name text not null default 'Validation Copilot',
  logo_url text,
  primary_color text not null default '#0F172A',
  secondary_color text not null default '#3B82F6',
  subdomain text unique,                    -- e.g. "acme" → acme.platform.app (Req 7.1)

  -- Locale preference for this tenant (Req 7.6)
  locale_preference text not null default 'both'
    check (locale_preference in ('ar', 'en', 'both')),

  -- Data retention policy: 6 months (min) to 84 months / 7 years (max) (Req 11.2)
  data_retention_months int not null default 24
    check (data_retention_months between 6 and 84),

  -- Optional staging workspace for testing custom packs before production (Req 7.9)
  staging_workspace_id uuid references workspaces(id) on delete set null,

  updated_at timestamptz not null default now()
);

-- RLS: enable row-level security so tenants only access their own customization row
alter table tenant_customizations enable row level security;

-- Policy: workspace members can read their own tenant customization
create policy "tenant_customizations_select"
  on tenant_customizations
  for select
  using (
    workspace_id in (
      select workspace_id
      from workspace_members
      where user_id = auth.uid()
    )
  );

-- Policy: only workspace owner and admin can update tenant customization
create policy "tenant_customizations_update"
  on tenant_customizations
  for update
  using (
    workspace_id in (
      select workspace_id
      from workspace_members
      where user_id = auth.uid()
        and role in ('owner', 'admin')
    )
  );

-- Policy: only workspace owner can insert (created on workspace bootstrap)
create policy "tenant_customizations_insert"
  on tenant_customizations
  for insert
  with check (
    workspace_id in (
      select workspace_id
      from workspace_members
      where user_id = auth.uid()
        and role = 'owner'
    )
  );

-- No DELETE policy — rows are cascade-deleted when the workspace is deleted (on delete cascade)
