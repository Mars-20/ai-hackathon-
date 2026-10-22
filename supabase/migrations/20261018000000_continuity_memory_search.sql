-- Continuity memory search (Professional AI Harness, Phase 5, task 5.2).
--
-- Cosine similarity search over the long-term workspace memory. The function
-- runs with the caller's rights (security invoker) so the tenant isolation
-- policies of `continuity_memory` keep applying, and it only ever returns
-- points that are not soft deleted.

create or replace function public.match_continuity_memory(
  p_workspace_id uuid,
  p_query_embedding vector(768),
  p_match_count int default 10
)
returns setof public.continuity_memory
language sql
stable
security invoker
set search_path = public
as $$
  select
    id,
    workspace_id,
    startup_id,
    content,
    embedding,
    memory_type,
    source_pack_id,
    priority,
    tags,
    expires_at,
    deleted_at,
    created_at
  from public.continuity_memory
  where workspace_id = p_workspace_id
    and deleted_at is null
  order by embedding <=> p_query_embedding
  limit least(greatest(coalesce(p_match_count, 10), 0), 10);
$$;

comment on function public.match_continuity_memory(uuid, vector, int) is
  'Cosine similarity search over the long-term workspace memory. Row level security applies.';
