-- Migration: Decision Compass tables
-- All tables: RLS via private.is_workspace_member(), workspace_id FK

-- ── Decision Sessions ─────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS public.decision_sessions (
  id                   uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id         uuid        NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  startup_id           uuid        REFERENCES public.startups(id) ON DELETE SET NULL,
  title                text        NOT NULL,
  decision_type        text        NOT NULL CHECK (decision_type IN ('strategic','tactical','operational','crisis')),
  framework            text        NOT NULL CHECK (framework IN ('go_iterate_stop','swot_cost_benefit','balanced_scorecard','crisis_response')),
  status               text        NOT NULL DEFAULT 'open' CHECK (status IN ('open','decided','tracking','closed')),
  verdict              text,
  confidence_score     numeric(4,3) CHECK (confidence_score >= 0 AND confidence_score <= 1),
  stakeholder_consensus numeric(4,3) CHECK (stakeholder_consensus >= 0 AND stakeholder_consensus <= 1),
  risk_tolerance       text        CHECK (risk_tolerance IN ('conservative','moderate','aggressive')),
  notes                text,
  created_at           timestamptz NOT NULL DEFAULT now(),
  decided_at           timestamptz,
  closed_at            timestamptz
);

ALTER TABLE public.decision_sessions ENABLE ROW LEVEL SECURITY;

CREATE POLICY "members_read_decision_sessions"
  ON public.decision_sessions FOR SELECT
  USING (private.is_workspace_member(workspace_id));

CREATE POLICY "members_write_decision_sessions"
  ON public.decision_sessions FOR ALL
  USING (private.is_workspace_member(workspace_id))
  WITH CHECK (private.is_workspace_member(workspace_id));

CREATE INDEX IF NOT EXISTS decision_sessions_workspace_idx
  ON public.decision_sessions (workspace_id, status, decision_type, created_at DESC);

-- ── Decision Options ──────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS public.decision_options (
  id              uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id      uuid        NOT NULL REFERENCES public.decision_sessions(id) ON DELETE CASCADE,
  workspace_id    uuid        NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  label           text        NOT NULL,
  description     text,
  weighted_score  numeric(5,3),
  rank            integer,
  created_at      timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.decision_options ENABLE ROW LEVEL SECURITY;

CREATE POLICY "members_read_decision_options"
  ON public.decision_options FOR SELECT
  USING (private.is_workspace_member(workspace_id));

CREATE POLICY "members_write_decision_options"
  ON public.decision_options FOR ALL
  USING (private.is_workspace_member(workspace_id))
  WITH CHECK (private.is_workspace_member(workspace_id));

-- ── Decision Criteria ─────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS public.decision_criteria (
  id              uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id      uuid        NOT NULL REFERENCES public.decision_sessions(id) ON DELETE CASCADE,
  workspace_id    uuid        NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  label           text        NOT NULL,
  weight          numeric(4,3) NOT NULL CHECK (weight >= 0 AND weight <= 1),
  created_at      timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.decision_criteria ENABLE ROW LEVEL SECURITY;

CREATE POLICY "members_read_decision_criteria"
  ON public.decision_criteria FOR SELECT
  USING (private.is_workspace_member(workspace_id));

CREATE POLICY "members_write_decision_criteria"
  ON public.decision_criteria FOR ALL
  USING (private.is_workspace_member(workspace_id))
  WITH CHECK (private.is_workspace_member(workspace_id));

-- DB-level weight sum enforcement per session (application also validates)
CREATE OR REPLACE FUNCTION private.check_criteria_weights()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
DECLARE
  total numeric;
BEGIN
  SELECT COALESCE(SUM(weight), 0) INTO total
  FROM public.decision_criteria
  WHERE session_id = NEW.session_id;
  IF total > 1.001 THEN
    RAISE EXCEPTION 'Criteria weights for session % sum to %, must be ≤ 1.0', NEW.session_id, total;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER enforce_criteria_weights
  AFTER INSERT OR UPDATE ON public.decision_criteria
  FOR EACH ROW EXECUTE FUNCTION private.check_criteria_weights();

-- ── Stakeholder Votes ─────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS public.stakeholder_votes (
  id                uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id        uuid        NOT NULL REFERENCES public.decision_sessions(id) ON DELETE CASCADE,
  workspace_id      uuid        NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  stakeholder_name  text        NOT NULL,
  stakeholder_role  text,
  weight            numeric(4,3) NOT NULL CHECK (weight >= 0 AND weight <= 1),
  scores            jsonb       NOT NULL DEFAULT '{}'::jsonb, -- optionId → 0-10
  rationale         text,
  created_at        timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.stakeholder_votes ENABLE ROW LEVEL SECURITY;

CREATE POLICY "members_read_stakeholder_votes"
  ON public.stakeholder_votes FOR SELECT
  USING (private.is_workspace_member(workspace_id));

CREATE POLICY "members_write_stakeholder_votes"
  ON public.stakeholder_votes FOR ALL
  USING (private.is_workspace_member(workspace_id))
  WITH CHECK (private.is_workspace_member(workspace_id));

-- ── Decision Outcomes ─────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS public.decision_outcomes (
  id              uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id      uuid        NOT NULL REFERENCES public.decision_sessions(id) ON DELETE CASCADE,
  workspace_id    uuid        NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  verdict         text        NOT NULL,
  kpi_accuracy    numeric(4,3) CHECK (kpi_accuracy >= 0 AND kpi_accuracy <= 1),
  kpi_breakdown   jsonb       NOT NULL DEFAULT '[]'::jsonb,
  measured_at     timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.decision_outcomes ENABLE ROW LEVEL SECURITY;

CREATE POLICY "members_read_decision_outcomes"
  ON public.decision_outcomes FOR SELECT
  USING (private.is_workspace_member(workspace_id));

CREATE POLICY "members_write_decision_outcomes"
  ON public.decision_outcomes FOR ALL
  USING (private.is_workspace_member(workspace_id))
  WITH CHECK (private.is_workspace_member(workspace_id));

-- ── OKR Objectives ────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS public.okr_objectives (
  id              uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id    uuid        NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  startup_id      uuid        REFERENCES public.startups(id) ON DELETE SET NULL,
  objective       text        NOT NULL,
  owner           text        NOT NULL,
  quarter         text        NOT NULL, -- e.g. "Q1-2027"
  status          text        NOT NULL DEFAULT 'on_track'
                              CHECK (status IN ('on_track','at_risk','off_track','completed')),
  overall_progress numeric(4,3) DEFAULT 0 CHECK (overall_progress >= 0 AND overall_progress <= 1),
  key_results     jsonb       NOT NULL DEFAULT '[]'::jsonb,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.okr_objectives ENABLE ROW LEVEL SECURITY;

CREATE POLICY "members_read_okr_objectives"
  ON public.okr_objectives FOR SELECT
  USING (private.is_workspace_member(workspace_id));

CREATE POLICY "members_write_okr_objectives"
  ON public.okr_objectives FOR ALL
  USING (private.is_workspace_member(workspace_id))
  WITH CHECK (private.is_workspace_member(workspace_id));

CREATE INDEX IF NOT EXISTS okr_objectives_workspace_idx
  ON public.okr_objectives (workspace_id, quarter, status);
