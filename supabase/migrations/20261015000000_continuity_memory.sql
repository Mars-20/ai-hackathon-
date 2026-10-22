-- Migration: Continuity Layer (pgvector)
-- Task 1.3 — Professional AI Harness
-- Requirements: 5.1, 5.8, 5.9

-- Enable pgvector extension for embedding storage and similarity search
create extension if not exists vector;

-- Long-term workspace memory using Gemini text-embedding-004 (768 dimensions)
create table if not exists continuity_memory (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete cascade,
  startup_id uuid references startups(id) on delete cascade,
  content text not null,
  embedding vector(768),                   -- Gemini text-embedding-004 (768 dimensions)
  memory_type text not null
    check (memory_type in ('decision', 'assumption', 'experiment', 'context', 'summary')),
  source_pack_id text references skill_packs(id) on delete set null,
  priority text not null default 'medium'
    check (priority in ('low', 'medium', 'high')),
  tags text[] not null default '{}',
  expires_at timestamptz,
  deleted_at timestamptz,                  -- soft delete for Right to Forget (Req 5.9)
  created_at timestamptz not null default now()
);

-- Index: filter active memories by workspace (excludes soft-deleted rows)
create index if not exists idx_continuity_workspace
  on continuity_memory(workspace_id)
  where deleted_at is null;

-- Index: ANN similarity search via IVFFlat with cosine distance (Req 5.1, 5.8)
create index if not exists idx_continuity_embedding
  on continuity_memory
  using ivfflat (embedding vector_cosine_ops)
  with (lists = 100);

-- Index: efficient soft-delete cleanup (cron job for hard delete after 24h)
create index if not exists idx_continuity_deleted
  on continuity_memory(deleted_at)
  where deleted_at is null;
