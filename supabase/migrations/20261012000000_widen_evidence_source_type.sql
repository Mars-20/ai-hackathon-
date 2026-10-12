-- Widen evidence.source_type CHECK for free-tier data sources added by the
-- free-capability expansion (spec §5.0: world_bank/fred/google_trends/wikipedia).
-- Constraint-list relaxation only — no new tables, no new columns, RLS untouched.
-- Without this, the multi-row evidence insert silently drops the ENTIRE batch
-- (Supabase client does not throw; route.ts captures the error as of this migration).
alter table public.evidence drop constraint if exists evidence_source_type_check;
alter table public.evidence add constraint evidence_source_type_check
  check (source_type in (
    'web_search','interview','survey','preorder','usage_data',
    'world_bank','fred','google_trends','wikipedia'
  ));
