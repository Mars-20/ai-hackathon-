-- Migration 0010: Tables for the three new agents.
-- All tables follow the existing RLS pattern:
--   - workspace_id FK to workspaces
--   - private.is_workspace_member() policy
--   - startup_id FK where data is startup-scoped

-- ── Social Media ──────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS public.social_posts (
  id              uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id    uuid        NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  startup_id      uuid        NOT NULL REFERENCES public.startups(id)   ON DELETE CASCADE,
  platform        text        NOT NULL CHECK (platform IN ('linkedin','instagram','x','facebook','tiktok')),
  format          text        NOT NULL CHECK (format IN ('text','carousel_script','short_video_script','thread')),
  body            text        NOT NULL,
  hashtags        jsonb       NOT NULL DEFAULT '[]'::jsonb,
  scheduled_at    timestamptz,
  published_at    timestamptz,
  status          text        NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','approved','published','archived')),
  engagement_data jsonb,
  created_at      timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.social_posts ENABLE ROW LEVEL SECURITY;

CREATE POLICY "members_read_social_posts"
  ON public.social_posts FOR SELECT
  USING (private.is_workspace_member(workspace_id));

CREATE POLICY "members_write_social_posts"
  ON public.social_posts FOR ALL
  USING (private.is_workspace_member(workspace_id))
  WITH CHECK (private.is_workspace_member(workspace_id));

CREATE INDEX IF NOT EXISTS social_posts_startup_idx
  ON public.social_posts (workspace_id, startup_id, platform, scheduled_at);

-- ── Landing Page ──────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS public.landing_pages (
  id               uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id     uuid        NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  startup_id       uuid        NOT NULL REFERENCES public.startups(id)   ON DELETE CASCADE,
  url              text,
  hero_headline    text        NOT NULL,
  hero_cta         text        NOT NULL,
  sections_json    jsonb       NOT NULL DEFAULT '[]'::jsonb,
  component_code   text,
  active_variant   text        NOT NULL DEFAULT 'A' CHECK (active_variant IN ('A','B')),
  published_at     timestamptz,
  created_at       timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.landing_pages ENABLE ROW LEVEL SECURITY;

CREATE POLICY "members_read_landing_pages"
  ON public.landing_pages FOR SELECT
  USING (private.is_workspace_member(workspace_id));

CREATE POLICY "members_write_landing_pages"
  ON public.landing_pages FOR ALL
  USING (private.is_workspace_member(workspace_id))
  WITH CHECK (private.is_workspace_member(workspace_id));

-- ── Landing Page Leads ────────────────────────────────────────────────────────
-- Extends the existing `leads` table pattern. New columns: page_id, qualification_score.

CREATE TABLE IF NOT EXISTS public.page_leads (
  id                   uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id         uuid        NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  startup_id           uuid        NOT NULL REFERENCES public.startups(id)   ON DELETE CASCADE,
  page_id              uuid        NOT NULL REFERENCES public.landing_pages(id) ON DELETE CASCADE,
  email                text        NOT NULL,
  full_name            text,
  qualification_score  integer     NOT NULL DEFAULT 0 CHECK (qualification_score BETWEEN 0 AND 100),
  consent_given        boolean     NOT NULL DEFAULT false,
  -- Egypt PDPL 151/2020: exact visible label text, never paraphrased.
  consent_text         text        NOT NULL,
  consent_timestamp    timestamptz NOT NULL DEFAULT now(),
  source               text        NOT NULL DEFAULT 'landing_page'
                                   CHECK (source IN ('landing_page','social_link','referral')),
  captured_at          timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.page_leads ENABLE ROW LEVEL SECURITY;

-- Only workspace members may read leads (PDPL: data minimization).
CREATE POLICY "members_read_page_leads"
  ON public.page_leads FOR SELECT
  USING (private.is_workspace_member(workspace_id));

-- Insert is restricted: consent_given must be true (enforced by check below).
-- The model must pass consent_given=true + non-empty consent_text.
CREATE POLICY "members_write_page_leads"
  ON public.page_leads FOR INSERT
  WITH CHECK (
    private.is_workspace_member(workspace_id)
    AND consent_given = true
    AND length(trim(consent_text)) > 0
  );

CREATE INDEX IF NOT EXISTS page_leads_startup_idx
  ON public.page_leads (workspace_id, startup_id, captured_at);

-- ── HR / Interviews ───────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS public.job_roles (
  id                 uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id       uuid        NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  startup_id         uuid        NOT NULL REFERENCES public.startups(id)   ON DELETE CASCADE,
  title              text        NOT NULL,
  department         text        NOT NULL,
  status             text        NOT NULL DEFAULT 'open'
                                 CHECK (status IN ('open','interviewing','filled','paused')),
  must_have_skills   jsonb       NOT NULL DEFAULT '[]'::jsonb,
  nice_to_have_skills jsonb      NOT NULL DEFAULT '[]'::jsonb,
  jd_text            text,
  opened_at          timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.job_roles ENABLE ROW LEVEL SECURITY;

CREATE POLICY "members_read_job_roles"
  ON public.job_roles FOR SELECT
  USING (private.is_workspace_member(workspace_id));

CREATE POLICY "members_write_job_roles"
  ON public.job_roles FOR ALL
  USING (private.is_workspace_member(workspace_id))
  WITH CHECK (private.is_workspace_member(workspace_id));

CREATE TABLE IF NOT EXISTS public.interview_questions (
  id                uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id      uuid        NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  role_id           uuid        NOT NULL REFERENCES public.job_roles(id)  ON DELETE CASCADE,
  interview_stage   text        NOT NULL CHECK (interview_stage IN ('screen','technical','values','offer')),
  dimension         text        NOT NULL,
  question_text     text        NOT NULL,
  star_probe        text,
  validation_status text        NOT NULL DEFAULT 'approved'
                                CHECK (validation_status IN ('approved','rejected')),
  rejection_reason  text,
  created_at        timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.interview_questions ENABLE ROW LEVEL SECURITY;

CREATE POLICY "members_read_interview_questions"
  ON public.interview_questions FOR SELECT
  USING (private.is_workspace_member(workspace_id));

CREATE POLICY "members_write_interview_questions"
  ON public.interview_questions FOR ALL
  USING (private.is_workspace_member(workspace_id))
  WITH CHECK (private.is_workspace_member(workspace_id));

CREATE TABLE IF NOT EXISTS public.candidates (
  id              uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id    uuid        NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  startup_id      uuid        NOT NULL REFERENCES public.startups(id)   ON DELETE CASCADE,
  role_id         uuid        NOT NULL REFERENCES public.job_roles(id)  ON DELETE CASCADE,
  full_name       text        NOT NULL,
  current_stage   text        NOT NULL DEFAULT 'applied'
                              CHECK (current_stage IN ('applied','screen','technical','values','offer','hired','rejected')),
  final_decision  text        CHECK (final_decision IN ('hired','rejected','pending')),
  score_history   jsonb       NOT NULL DEFAULT '[]'::jsonb,
  created_at      timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.candidates ENABLE ROW LEVEL SECURITY;

CREATE POLICY "members_read_candidates"
  ON public.candidates FOR SELECT
  USING (private.is_workspace_member(workspace_id));

CREATE POLICY "members_write_candidates"
  ON public.candidates FOR ALL
  USING (private.is_workspace_member(workspace_id))
  WITH CHECK (private.is_workspace_member(workspace_id));

CREATE INDEX IF NOT EXISTS candidates_startup_role_idx
  ON public.candidates (workspace_id, startup_id, role_id, current_stage);
