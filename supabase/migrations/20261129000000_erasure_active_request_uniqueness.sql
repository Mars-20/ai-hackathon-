-- Only one live erasure request may exist for a workspace. This closes the
-- race between two owner requests and makes retries idempotent.
create unique index if not exists idx_erasure_one_active_per_workspace
  on public.erasure_requests (workspace_id)
  where status in ('requested', 'soft_deleted');

-- The v1 adapter persisted a written notice in the audit trail, not an email.
-- Use a column whose name reflects that behavior; keep the legacy column for
-- backwards compatibility with existing rows and API deployments.
alter table public.erasure_requests
  add column if not exists confirmation_recorded_at timestamptz;

update public.erasure_requests
   set confirmation_recorded_at = confirmation_sent_at
 where confirmation_recorded_at is null
   and confirmation_sent_at is not null;
