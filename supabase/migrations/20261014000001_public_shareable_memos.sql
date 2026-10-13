-- ─────────────────────────────────────────────────────────────────────────────
-- Migration: Public Shareable Validation Memos (F-01)
-- Adds public_id, is_public toggle, and secure public memo projection RPC.
-- ─────────────────────────────────────────────────────────────────────────────

alter table public.startups
  add column if not exists public_id text unique,
  add column if not exists is_public boolean not null default false,
  add column if not exists published_at timestamptz;

create index if not exists idx_startups_public_id on public.startups(public_id) where is_public = true;

-- Function: get_public_memo(p_public_id text)
-- Returns a whitelisted, clean projection of the validated startup
-- Strips workspace IDs, user IDs, raw traces, PII, and unpublished drafts.
create or replace function public.get_public_memo(p_public_id text)
returns jsonb as $$
declare
  v_startup record;
  v_decision jsonb;
  v_assumptions jsonb;
  v_evidence jsonb;
  v_result jsonb;
begin
  if p_public_id is null or length(trim(p_public_id)) = 0 then
    return null;
  end if;

  select id, name, domain, one_liner, stage, target_customer, business_model, published_at
  into v_startup
  from public.startups
  where public_id = p_public_id and is_public = true;

  if not found then
    return null;
  end if;

  -- 1) Fetch latest decision
  select jsonb_build_object(
    'verdict', d.verdict,
    'confidence', d.confidence,
    'rationale', d.rationale,
    'next_experiment', d.next_experiment,
    'sample_size', d.sample_size,
    'scorecard', d.scorecard,
    'created_at', d.created_at
  )
  into v_decision
  from public.decisions d
  where d.startup_id = v_startup.id
  order by d.created_at desc
  limit 1;

  -- 2) Fetch assumptions (sorted by risk)
  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'id', a.id,
        'statement', a.statement,
        'category', a.category,
        'risk_level', a.risk_level,
        'status', a.status,
        'reasoning', a.reasoning
      ) order by case a.risk_level
        when 'critical' then 1
        when 'high' then 2
        when 'medium' then 3
        else 4
      end
    ),
    '[]'::jsonb
  )
  into v_assumptions
  from public.assumptions a
  where a.startup_id = v_startup.id;

  -- 3) Fetch evidence (primary & secondary, with citations)
  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'id', e.id,
        'claim', e.claim,
        'evidence_type', e.evidence_type,
        'source_type', e.source_type,
        'strength', e.strength,
        'source_url', e.source_url,
        'sample_size', e.sample_size,
        'grounding_status', e.grounding_status
      ) order by case e.strength
        when 'commitment' then 1
        when 'contact_shared' then 2
        when 'time_given' then 3
        when 'intent' then 4
        else 5
      end
    ),
    '[]'::jsonb
  )
  into v_evidence
  from public.evidence e
  where e.startup_id = v_startup.id;

  v_result := jsonb_build_object(
    'public_id', p_public_id,
    'name', v_startup.name,
    'domain', v_startup.domain,
    'one_liner', v_startup.one_liner,
    'stage', v_startup.stage,
    'target_customer', v_startup.target_customer,
    'business_model', v_startup.business_model,
    'published_at', v_startup.published_at,
    'decision', v_decision,
    'assumptions', v_assumptions,
    'evidence', v_evidence
  );

  return v_result;
end;
$$ language plpgsql security definer;
