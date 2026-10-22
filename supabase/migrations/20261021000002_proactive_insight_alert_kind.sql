-- ============================================================
-- Proactive Insight alerts (Professional AI Harness, Phase 11)
-- Req 5.3 / 5.4
--
-- Additive-only and idempotent (drop-if-exists / add-constraint).
-- Runs after 20261021000001_compliance_privacy.sql.
--
-- What this adds:
--  1. The owner alert kind 'proactive_insight'. The assistant mode detects
--     high-priority signals on its own — a dropped experiment response rate,
--     a falsified assumption — and reports them to the owner of the
--     workspace (Req 5.3, Req 5.4). The signal lives in the payload of the
--     alert; the kind tells the notification channel what kind of alert it
--     is.
--
-- The alert table stays service-role only (no RLS policy), so the payload
-- carries the workspace id it belongs to and the reader filters on it.
-- ============================================================

alter table public.owner_alerts
  drop constraint if exists owner_alerts_kind_check;

alter table public.owner_alerts
  add constraint owner_alerts_kind_check
  check (
    kind in (
      'subscription_request',
      'pack_regression',
      'manual_review',
      'pack_update',
      'proactive_insight'
    )
  );

-- The proactive insight of one subject is reported once per quiet period:
-- the lookup filters on the kind and the reference key of the subject.
create index if not exists owner_alerts_proactive_insight
  on public.owner_alerts (ref_key, created_at desc)
  where kind = 'proactive_insight';
