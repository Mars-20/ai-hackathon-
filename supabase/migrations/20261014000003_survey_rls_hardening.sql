-- ─────────────────────────────────────────────────────────────────────────────
-- Migration: Survey RLS hardening + RPC definer hardening (Criticals C3/C5 follow-up)
-- Tightens anon survey read/insert, hardens SECURITY DEFINER search_path + grants.
-- ─────────────────────────────────────────────────────────────────────────────

-- Tighten anon survey read: drop open active-scan, expose via token RPC only (API uses service-role).
drop policy if exists surveys_public_token_select on public.surveys;

-- Scope anon insert to active surveys only (prevents writes to paused/closed via direct client).
drop policy if exists survey_responses_public_insert on public.survey_responses;
create policy survey_responses_public_insert on public.survey_responses
  for insert to anon, authenticated
  with check (
    exists (select 1 from public.surveys s where s.id = survey_id and s.status = 'active')
  );

-- Harden definers: pin search_path, least-privilege grants.
alter function public.get_public_memo(text) security definer set search_path = public, pg_temp;
alter function public.on_survey_response_inserted() security definer set search_path = public, pg_temp;
revoke all on function public.get_public_memo(text) from public, anon, authenticated;
grant execute on function public.get_public_memo(text) to anon, authenticated;
