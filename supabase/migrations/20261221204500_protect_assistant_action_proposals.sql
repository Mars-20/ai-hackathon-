-- Assistant tool proposals carry approval-sensitive arguments. Clients may
-- keep inserting their own user messages, but non-user rows are server-owned.
create or replace function public.protect_assistant_message_writes()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  -- Service-role API handlers have already verified conversation ownership.
  if coalesce(auth.role(), '') = 'service_role' then
    if tg_op = 'DELETE' then return old; end if;
    return new;
  end if;

  -- Authenticated users may delete rows from their own conversation under the
  -- parent-ownership RLS policy. This includes deleting a pending proposal;
  -- that only cancels it because a missing row cannot pass the claim RPC.
  if tg_op = 'DELETE' then return old; end if;

  if tg_op = 'INSERT' and new.role <> 'user' then
    raise exception 'assistant and tool messages are server-managed'
      using errcode = '42501';
  end if;

  if tg_op = 'UPDATE' and (old.role <> 'user' or new.role <> 'user') then
    raise exception 'assistant and tool messages are server-managed'
      using errcode = '42501';
  end if;

  return new;
end;
$$;

drop trigger if exists trg_protect_assistant_message_writes
  on public.assistant_messages;
create trigger trg_protect_assistant_message_writes
  before insert or update or delete on public.assistant_messages
  for each row execute function public.protect_assistant_message_writes();

-- Atomic compare-and-set across message text and JSONB payload. Only the
-- service-role API handler can claim a proposal; clients cannot claim rows or
-- race a payload replacement between verification and execution.
create or replace function public.claim_assistant_action(
  p_message_id uuid,
  p_expected_content text,
  p_expected_tool_args jsonb,
  p_claim_content text
)
returns boolean
language plpgsql
set search_path = ''
as $$
begin
  if p_expected_content not like 'PROPOSED_ACTION: %'
     or p_claim_content not like 'ACTION_CONFIRMING:%' then
    return false;
  end if;

  update public.assistant_messages
     set content = p_claim_content
   where id = p_message_id
     and role = 'tool'
     and content = p_expected_content
     and tool_args is not distinct from p_expected_tool_args;

  return found;
end;
$$;

revoke all on function public.claim_assistant_action(uuid, text, jsonb, text)
  from public, anon, authenticated;
grant execute on function public.claim_assistant_action(uuid, text, jsonb, text)
  to service_role;
