-- ─────────────────────────────────────────────────────────────────────────────
-- Migration: Conversational Surveys & Primary Evidence Engine
-- Adds surveys, survey_responses, and auto-bridge to primary evidence.
-- ─────────────────────────────────────────────────────────────────────────────

create table if not exists public.surveys (
  id uuid primary key default gen_random_uuid(),
  startup_id uuid not null references public.startups(id) on delete cascade,
  workspace_id uuid references public.workspaces(id) on delete cascade,
  experiment_id uuid references public.experiments(id) on delete set null,
  token text not null unique,
  title text not null,
  description text,
  questions jsonb not null default '[]'::jsonb,
  status text not null default 'active' check (status in ('active', 'paused', 'closed')),
  response_count int not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.survey_responses (
  id uuid primary key default gen_random_uuid(),
  survey_id uuid not null references public.surveys(id) on delete cascade,
  session_id text,
  answers jsonb not null default '[]'::jsonb,
  respondent_name text,
  respondent_contact text,
  time_spent_seconds int default 0,
  computed_rung int not null default 2 check (computed_rung between 1 and 5),
  created_at timestamptz not null default now()
);

create index if not exists idx_surveys_token on public.surveys(token);
create index if not exists idx_surveys_startup on public.surveys(startup_id);
create index if not exists idx_surveys_workspace on public.surveys(workspace_id);
create index if not exists idx_survey_responses_survey on public.survey_responses(survey_id);

-- Enable RLS
alter table public.surveys enable row level security;
alter table public.survey_responses enable row level security;

-- Surveys RLS:
-- 1) Authenticated workspace access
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

-- 2) Public read for active survey by token (for unauthenticated respondents)
drop policy if exists surveys_public_token_select on public.surveys;
create policy surveys_public_token_select on public.surveys
  for select to anon, authenticated
  using (status = 'active');

-- 3) Workspace insert/update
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

-- Survey Responses RLS:
-- 1) Public insert allowed for respondents
drop policy if exists survey_responses_public_insert on public.survey_responses;
create policy survey_responses_public_insert on public.survey_responses
  for insert to anon, authenticated
  with check (true);

-- 2) Workspace read allowed for owners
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

-- Function to handle response submission:
-- increments response_count on survey and auto-inserts primary evidence row
create or replace function public.on_survey_response_inserted()
returns trigger as $$
declare
  v_survey record;
  v_strength text;
  v_claim text;
  v_first_answer text;
begin
  select s.id, s.startup_id, s.workspace_id, s.title
  into v_survey
  from public.surveys s
  where s.id = new.survey_id;

  if found then
    -- Increment response count
    update public.surveys
    set response_count = response_count + 1,
        updated_at = now()
    where id = v_survey.id;

    -- Determine evidence strength based on commitment rung
    v_strength := case
      when new.computed_rung >= 5 then 'commitment'
      when new.computed_rung = 4 then 'contact_shared'
      when new.computed_rung = 3 then 'time_given'
      when new.computed_rung = 2 then 'intent'
      else 'opinion'
    end;

    -- Extract a representative claim summary from answers
    begin
      v_first_answer := coalesce(new.answers->0->>'answer_text', 'Completed primary survey response');
      if length(v_first_answer) > 120 then
        v_first_answer := substring(v_first_answer from 1 for 117) || '...';
      end if;
    exception when others then
      v_first_answer := 'Completed primary survey response';
    end;

    v_claim := 'Primary response (' || v_survey.title || '): "' || v_first_answer || '"';

    -- Insert directly into evidence table
    insert into public.evidence (
      startup_id,
      workspace_id,
      evidence_type,
      source_type,
      claim,
      strength,
      sample_size,
      source_url,
      collected_at
    ) values (
      v_survey.startup_id,
      v_survey.workspace_id,
      'primary',
      'survey',
      v_claim,
      v_strength,
      1,
      null,
      now()
    );
  end if;

  return new;
end;
$$ language plpgsql security definer;

drop trigger if exists trg_survey_response_inserted on public.survey_responses;
create trigger trg_survey_response_inserted
  after insert on public.survey_responses
  for each row
  execute function public.on_survey_response_inserted();
