-- decisions scorecard: expand-only, nullable scorecard jsonb;
-- existing rows read as NULL = no scored run. No backfill possible
-- (scorecard source is SSE-ephemeral); old rows stay NULL and render
-- the "no scored run yet" empty state. DOWN rollback commented in-file.
-- UP: expand-only. Nullable jsonb; existing rows read as NULL = no scored run.
alter table public.decisions
  add column if not exists scorecard jsonb;

-- No backfill possible: the scorecard source is SSE-ephemeral. Old rows stay NULL
-- and render the "no scored run yet" empty state by design.

-- DOWN (rollback): restores pre-migration state, no data loss.
-- alter table public.decisions drop column if exists scorecard;
