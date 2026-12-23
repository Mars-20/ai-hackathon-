-- Preserve existing assistant threads when workspace scoping is enabled.
-- Before workspace_id was stored on conversations, the assistant resolved
-- its default workspace as the user's oldest membership.
update public.assistant_conversations as conversation
set workspace_id = (
  select membership.workspace_id
  from public.workspace_members as membership
  where membership.user_id = conversation.user_id
  order by membership.created_at asc, membership.workspace_id asc
  limit 1
)
where conversation.workspace_id is null
  and exists (
    select 1
    from public.workspace_members as membership
    where membership.user_id = conversation.user_id
  );
