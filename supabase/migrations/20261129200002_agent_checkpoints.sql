-- Agent phase checkpointing for session resume
-- RLS: users can only access their own checkpoints

CREATE TABLE IF NOT EXISTS agent_checkpoints (
  id          UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id UUID       NOT NULL,
  user_id     UUID        NOT NULL,
  session_id  UUID        NOT NULL,
  phase       TEXT        NOT NULL CHECK (phase IN (
    'routing','clarification','intake','mapping','icp_sizing','research',
    'lead_finder','experiment','response_analysis','decision',
    'investor_readiness','verifier','done'
  )),
  phase_data  JSONB       NOT NULL DEFAULT '{}',
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_agent_checkpoints_session
  ON agent_checkpoints(workspace_id, session_id);

CREATE INDEX IF NOT EXISTS idx_agent_checkpoints_user
  ON agent_checkpoints(user_id, updated_at DESC);

ALTER TABLE agent_checkpoints ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users own their checkpoints"
  ON agent_checkpoints
  FOR ALL
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

-- Auto-update updated_at
CREATE OR REPLACE FUNCTION update_agent_checkpoint_updated_at()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_agent_checkpoints_updated_at
  BEFORE UPDATE ON agent_checkpoints
  FOR EACH ROW EXECUTE FUNCTION update_agent_checkpoint_updated_at();
