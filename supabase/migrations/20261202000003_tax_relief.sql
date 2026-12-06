-- Migration: Tax Relief tables
-- All tables: RLS via private.is_workspace_member(), workspace_id FK

-- ── Tax Entities ──────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS public.tax_entities (
  id                      uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id            uuid        NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  startup_id              uuid        REFERENCES public.startups(id) ON DELETE SET NULL,
  jurisdiction            text        NOT NULL CHECK (jurisdiction IN ('EG','SA','AE','KW','OTHER')),
  entity_type             text        NOT NULL
                                      CHECK (entity_type IN (
                                        'individual','sole_proprietorship','llc','jsc',
                                        'free_zone','multinational_branch'
                                      )),
  fiscal_year             integer     NOT NULL,
  fiscal_year_end_month   integer     NOT NULL DEFAULT 12 CHECK (fiscal_year_end_month BETWEEN 1 AND 12),
  annual_revenue          numeric(16,2) NOT NULL DEFAULT 0,
  currency                text          NOT NULL DEFAULT 'EGP',
  registered_activities   jsonb         NOT NULL DEFAULT '[]'::jsonb,
  has_freezone            boolean       NOT NULL DEFAULT false,
  is_listed               boolean       NOT NULL DEFAULT false,
  created_at              timestamptz   NOT NULL DEFAULT now(),
  updated_at              timestamptz   NOT NULL DEFAULT now()
);

ALTER TABLE public.tax_entities ENABLE ROW LEVEL SECURITY;

CREATE POLICY "members_read_tax_entities"
  ON public.tax_entities FOR SELECT
  USING (private.is_workspace_member(workspace_id));

CREATE POLICY "members_write_tax_entities"
  ON public.tax_entities FOR ALL
  USING (private.is_workspace_member(workspace_id))
  WITH CHECK (private.is_workspace_member(workspace_id));

CREATE INDEX IF NOT EXISTS tax_entities_workspace_idx
  ON public.tax_entities (workspace_id, jurisdiction, fiscal_year);

-- ── Tax Rules Cache ───────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS public.tax_rules_cache (
  id              uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id    uuid        NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  jurisdiction    text        NOT NULL CHECK (jurisdiction IN ('EG','SA','AE','KW','OTHER')),
  tax_category    text        NOT NULL
                              CHECK (tax_category IN ('CIT','VAT','WHT','stamp_duty','capital_gains','zakat')),
  entity_type     text        NOT NULL DEFAULT 'all',
  rate            numeric(6,4) NOT NULL CHECK (rate >= 0 AND rate <= 1),
  description     text        NOT NULL,
  source_url      text        NOT NULL,  -- must be T1 government URL
  fiscal_year     integer     NOT NULL,
  effective_from  date        NOT NULL,
  freshness       text        NOT NULL DEFAULT 'fresh'
                              CHECK (freshness IN ('fresh','stale','expired')),
  threshold_low   numeric(16,2),
  threshold_high  numeric(16,2),
  created_at      timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.tax_rules_cache ENABLE ROW LEVEL SECURITY;

CREATE POLICY "members_read_tax_rules"
  ON public.tax_rules_cache FOR SELECT
  USING (private.is_workspace_member(workspace_id));

CREATE POLICY "members_write_tax_rules"
  ON public.tax_rules_cache FOR ALL
  USING (private.is_workspace_member(workspace_id))
  WITH CHECK (private.is_workspace_member(workspace_id));

-- ── Tax Computations ──────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS public.tax_computations (
  id                uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  tax_entity_id     uuid        NOT NULL REFERENCES public.tax_entities(id) ON DELETE CASCADE,
  workspace_id      uuid        NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  fiscal_year       integer     NOT NULL,
  gross_income      numeric(16,2) NOT NULL,
  total_deductions  numeric(16,2) NOT NULL DEFAULT 0,
  taxable_income    numeric(16,2) NOT NULL,
  gross_tax         numeric(16,2) NOT NULL,
  net_tax           numeric(16,2) NOT NULL,
  effective_rate    numeric(6,4)  NOT NULL,
  currency          text          NOT NULL DEFAULT 'EGP',
  rules_applied     jsonb         NOT NULL DEFAULT '[]'::jsonb,  -- array of TaxRuleRecord
  deductions_detail jsonb         NOT NULL DEFAULT '[]'::jsonb,
  disclaimer        text,
  created_at        timestamptz   NOT NULL DEFAULT now()
);

ALTER TABLE public.tax_computations ENABLE ROW LEVEL SECURITY;

CREATE POLICY "members_read_tax_computations"
  ON public.tax_computations FOR SELECT
  USING (private.is_workspace_member(workspace_id));

CREATE POLICY "members_write_tax_computations"
  ON public.tax_computations FOR ALL
  USING (private.is_workspace_member(workspace_id))
  WITH CHECK (private.is_workspace_member(workspace_id));

CREATE INDEX IF NOT EXISTS tax_computations_entity_idx
  ON public.tax_computations (workspace_id, tax_entity_id, fiscal_year, created_at DESC);

-- ── Tax Reliefs Identified ────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS public.tax_reliefs_identified (
  id                      uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  tax_entity_id           uuid        NOT NULL REFERENCES public.tax_entities(id) ON DELETE CASCADE,
  workspace_id            uuid        NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  name                    text        NOT NULL,
  description             text,
  estimated_savings_rate  numeric(6,4) NOT NULL CHECK (estimated_savings_rate >= 0 AND estimated_savings_rate <= 1),
  estimated_savings_amount numeric(14,2),
  currency                text         NOT NULL DEFAULT 'EGP',
  confidence              text         NOT NULL CHECK (confidence IN ('confirmed','likely','possible')),
  source_url              text         NOT NULL,
  eligibility_criteria    jsonb        NOT NULL DEFAULT '[]'::jsonb,
  status                  text         NOT NULL DEFAULT 'identified'
                                       CHECK (status IN ('identified','applied','approved','rejected')),
  fiscal_year             integer      NOT NULL,
  created_at              timestamptz  NOT NULL DEFAULT now(),
  updated_at              timestamptz  NOT NULL DEFAULT now()
);

ALTER TABLE public.tax_reliefs_identified ENABLE ROW LEVEL SECURITY;

CREATE POLICY "members_read_tax_reliefs"
  ON public.tax_reliefs_identified FOR SELECT
  USING (private.is_workspace_member(workspace_id));

CREATE POLICY "members_write_tax_reliefs"
  ON public.tax_reliefs_identified FOR ALL
  USING (private.is_workspace_member(workspace_id))
  WITH CHECK (private.is_workspace_member(workspace_id));

-- ── Compliance Deadlines ──────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS public.compliance_deadlines (
  id              uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  tax_entity_id   uuid        NOT NULL REFERENCES public.tax_entities(id) ON DELETE CASCADE,
  workspace_id    uuid        NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  task            text        NOT NULL,
  due_date        date        NOT NULL,
  jurisdiction    text        NOT NULL CHECK (jurisdiction IN ('EG','SA','AE','KW','OTHER')),
  tax_category    text        NOT NULL,
  penalty_for_late text,
  priority        text        NOT NULL DEFAULT 'high'
                              CHECK (priority IN ('critical','high','medium','low')),
  status          text        NOT NULL DEFAULT 'pending'
                              CHECK (status IN ('pending','completed','overdue','dismissed')),
  fiscal_year     integer     NOT NULL,
  created_at      timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.compliance_deadlines ENABLE ROW LEVEL SECURITY;

CREATE POLICY "members_read_compliance_deadlines"
  ON public.compliance_deadlines FOR SELECT
  USING (private.is_workspace_member(workspace_id));

CREATE POLICY "members_write_compliance_deadlines"
  ON public.compliance_deadlines FOR ALL
  USING (private.is_workspace_member(workspace_id))
  WITH CHECK (private.is_workspace_member(workspace_id));

CREATE INDEX IF NOT EXISTS compliance_deadlines_due_idx
  ON public.compliance_deadlines (workspace_id, due_date, status, priority);
