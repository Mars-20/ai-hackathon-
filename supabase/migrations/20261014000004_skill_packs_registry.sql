-- Migration: Skill Pack Registry — جداول السجل المركزي للـ Skill Packs
-- Task 1.1 — Professional AI Harness
-- Requirements: 1.1, 1.6, 3.1

-- ── skill_packs — السجل المركزي لكل Skill Packs المثبتة ─────────────────
-- تخزن هذه الجدول metadata كل Pack مُثبَّتة وحالتها (active/disabled/deprecated/error)
create table if not exists skill_packs (
  id text primary key,                              -- kebab-case ID مثل 'validation-copilot'
  name text not null,
  version text not null,                            -- semver مثل "1.0.0"
  api_version text not null,                        -- نسخة Runtime API المدعومة مثل "2.3"
  description text,
  capabilities jsonb not null default '[]',         -- قائمة intent identifiers
  required_tools jsonb not null default '[]',
  default_autonomy_level text not null
    check (default_autonomy_level in ('L0', 'L1', 'L2', 'L3')),
  supported_locales jsonb not null default '["ar","en"]',
  manifest_path text not null,                      -- المسار النسبي لـ manifest.json
  status text not null default 'active'
    check (status in ('active', 'disabled', 'deprecated', 'error')),
  installed_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Index: تسريع استعلامات الحالة (لإدراج الـ Packs النشطة لكل workspace)
create index if not exists idx_skill_packs_status
  on skill_packs(status);

-- Trigger: تحديث updated_at تلقائياً عند تعديل أي صف
create trigger trg_skill_packs_updated_at
  before update on skill_packs
  for each row execute function update_updated_at();

-- ── workspace_pack_settings — إعدادات Skill Packs لكل Workspace ──────────
-- تتحكم في تفعيل/تعطيل كل Pack لكل Workspace بشكل مستقل (Req 1.6, 7.3)
create table if not exists workspace_pack_settings (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete cascade,
  pack_id text not null references skill_packs(id) on delete cascade,
  enabled boolean not null default true,
  config jsonb not null default '{}',               -- إعدادات مخصصة للـ Pack في هذا الـ Workspace
  enabled_by uuid references auth.users(id) on delete set null,
  enabled_at timestamptz not null default now(),
  unique (workspace_id, pack_id)                    -- Req 1.6: كل Pack مرة واحدة لكل Workspace
);

-- Indexes: تسريع استعلامات إدراج الـ Packs بالـ workspace أو بالـ pack
create index if not exists idx_wps_workspace
  on workspace_pack_settings(workspace_id);
create index if not exists idx_wps_pack
  on workspace_pack_settings(pack_id);

-- RLS: عزل بيانات كل Workspace
alter table skill_packs enable row level security;
alter table workspace_pack_settings enable row level security;

-- skill_packs: الـ Registry مرئي لكل أعضاء أي workspace (authenticated فقط)
drop policy if exists "skill_packs_select" on skill_packs;
create policy "skill_packs_select" on skill_packs
  for select to authenticated
  using (true);

-- skill_packs: الإدراج والتعديل محصور على platform admins (service_role) — بدون policy للـ INSERT/UPDATE
-- سيتم إدارتها من server-side code عبر service_role key فقط

-- workspace_pack_settings: أعضاء الـ Workspace يمكنهم القراءة
drop policy if exists "wps_select" on workspace_pack_settings;
create policy "wps_select" on workspace_pack_settings
  for select to authenticated
  using (is_workspace_member(workspace_id));

-- workspace_pack_settings: owner/admin/manager فقط يمكنهم التعديل (Req 3.1 — manager role)
drop policy if exists "wps_insert" on workspace_pack_settings;
create policy "wps_insert" on workspace_pack_settings
  for insert to authenticated
  with check (workspace_role(workspace_id) in ('owner', 'admin', 'manager'));

drop policy if exists "wps_update" on workspace_pack_settings;
create policy "wps_update" on workspace_pack_settings
  for update to authenticated
  using (workspace_role(workspace_id) in ('owner', 'admin', 'manager'));

drop policy if exists "wps_delete" on workspace_pack_settings;
create policy "wps_delete" on workspace_pack_settings
  for delete to authenticated
  using (workspace_role(workspace_id) in ('owner', 'admin'));

-- ── تعديل workspace_members — إضافة دور 'manager' (Req 3.1) ─────────────
-- يُضيف الدور الخامس: manager (إدارة الفرق + ضبط حدود الاستخدام)
-- بين admin (إدارة كاملة) و member (استخدام عادي)
alter table workspace_members
  drop constraint if exists workspace_members_role_check;

alter table workspace_members
  add constraint workspace_members_role_check
  check (role in ('owner', 'admin', 'manager', 'member', 'viewer'));

-- تعديل workspace_invites لتدعم دور manager أيضاً
-- (الـ invites يجب أن تدعم نفس أدوار الـ members لتجنب تناقض الـ constraints)
alter table workspace_invites
  drop constraint if exists workspace_invites_role_check;

alter table workspace_invites
  add constraint workspace_invites_role_check
  check (role in ('owner', 'admin', 'manager', 'member', 'viewer'));
