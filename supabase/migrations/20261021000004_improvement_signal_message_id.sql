-- The message a rating belongs to.
--
-- A thumbs up or down is given to one answer, not to a whole conversation:
-- `improvement_signals.session_id` only recorded the conversation, so the
-- Self-Improvement Pipeline could not tell which answer was wrong. The
-- column is nullable — a signal produced by a task that has no chat message
-- (a tool run, a scheduled report) keeps working without one.

alter table public.improvement_signals
  add column if not exists message_id text null;

comment on column public.improvement_signals.message_id is
  'The rated assistant message, when the signal belongs to one.';

-- The lookup of the signals of one message.
create index if not exists idx_improvement_signals_message
  on public.improvement_signals (workspace_id, message_id)
  where message_id is not null;
