-- ─────────────────────────────────────────────────────────────────────────────
-- Migration: Survey RLS hardening + RPC definer hardening (Criticals C3/C5 follow-up)
-- Tightens anon survey read/insert, hardens SECURITY DEFINER search_path + grants.
-- ─────────────────────────────────────────────────────────────────────────────

-- Tighten anon survey read: drop open active-scan (anon reads are API-mediated via service-role).
drop policy if exists surveys_public_token_select on public.surveys;

-- Scope anon insert to active surveys only (prevents writes to paused/closed via direct client).
drop policy if exists survey_responses_public_insert on public.survey_responses;
create policy survey_responses_public_insert on public.survey_responses
  for insert to anon, authenticated
  with check (
    exists (select 1 from public.surveys s where s.id = survey_id and s.status = 'active')
  );

-- Correct pre-existing startups.user_id predicates to startups.owner_id
-- (canonical schema uses owner_id; workspace_members.user_id is correct and untouched).
drop policy if exists surveys_workspace_select on public.surveys;
create policy surveys_workspace_select on public.surveys
  for select to authenticated
  using (
    workspace_id in (
      select workspace_id from public.workspace_members
      where user_id = auth.uid()
    )
    or exists (
      select 1 from public.startups
      where startups.id = surveys.startup_id and startups.owner_id = auth.uid()
    )
  );

drop policy if exists surveys_workspace_insert on public.surveys;
create policy surveys_workspace_insert on public.surveys
  for insert to authenticated
  with check (
    workspace_id in (
      select workspace_id from public.workspace_members
      where user_id = auth.uid()
    )
    or exists (
      select 1 from public.startups
      where startups.id = surveys.startup_id and startups.owner_id = auth.uid()
    )
  );

drop policy if exists surveys_workspace_update on public.surveys;
create policy surveys_workspace_update on public.surveys
  for update to authenticated
  using (
    workspace_id in (
      select workspace_id from public.workspace_members
      where user_id = auth.uid()
    )
    or exists (
      select 1 from public.startups
      where startups.id = surveys.startup_id and startups.owner_id = auth.uid()
    )
  );

drop policy if exists survey_responses_workspace_select on public.survey_responses;
create policy survey_responses_workspace_select on public.survey_responses
  for select to authenticated
  using (
    survey_id in (
      select s.id from public.surveys s
      where s.workspace_id in (
        select workspace_id from public.workspace_members
        where user_id = auth.uid()
      )
      or exists (
        select 1 from public.startups st
        where st.id = s.startup_id and st.owner_id = auth.uid()
      )
    )
  );

-- Harden definers: pin search_path, least-privilege grants.
alter function public.get_public_memo(text) security definer set search_path = public, pg_temp;
alter function public.on_survey_response_inserted() security definer set search_path = public, pg_temp;
revoke all on function public.get_public_memo(text) from public, anon, authenticated;
grant execute on function public.get_public_memo(text) to anon, authenticated;
