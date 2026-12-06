-- Skill metadata is consumed by trusted server operations only. The original
-- registry migration left PostgreSQL's default grants open to anon/authenticated
-- and did not enable RLS, exposing the table for unauthenticated writes.
alter table public.skill_pack_metadata enable row level security;
revoke all on table public.skill_pack_metadata from anon, authenticated;
grant select, insert, update, delete on table public.skill_pack_metadata to service_role;
