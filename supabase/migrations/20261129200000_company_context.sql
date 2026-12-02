-- Migration 0009: company_context table
-- Stores the unified agent-shared context JSON per workspace+startup pair.
-- RLS enforced via private.is_workspace_member() — same pattern as all tables.

CREATE TABLE IF NOT EXISTS public.company_context (
  workspace_id  uuid        NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  startup_id    uuid        NOT NULL REFERENCES public.startups(id)   ON DELETE CASCADE,
  context_json  jsonb       NOT NULL DEFAULT '{}'::jsonb,
  updated_at    timestamptz NOT NULL DEFAULT now(),

  PRIMARY KEY (workspace_id, startup_id)
);

-- Index for fast agent reads (most queries filter by both keys).
CREATE INDEX IF NOT EXISTS company_context_workspace_startup_idx
  ON public.company_context (workspace_id, startup_id);

-- ── RLS ──────────────────────────────────────────────────────────────────────
ALTER TABLE public.company_context ENABLE ROW LEVEL SECURITY;

-- Members may read context for their own workspaces.
CREATE POLICY "members_can_read_context"
  ON public.company_context
  FOR SELECT
  USING (private.is_workspace_member(workspace_id));

-- Members may write context for their own workspaces.
CREATE POLICY "members_can_write_context"
  ON public.company_context
  FOR ALL
  USING (private.is_workspace_member(workspace_id))
  WITH CHECK (private.is_workspace_member(workspace_id));
