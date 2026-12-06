@echo off
setlocal
if not defined SUPABASE_ACCESS_TOKEN (
  echo Set SUPABASE_ACCESS_TOKEN in this process before running the Supabase CLI.
  exit /b 2
)
supabase db query --remote=qgolznxdfokbggsdmxlu --read-only "select json_build_object('workspace_enabled_skills', (select count(*) from public.workspace_enabled_skills), 'skill_pack_metadata', (select count(*) from public.skill_pack_metadata));"
exit /b %errorlevel%