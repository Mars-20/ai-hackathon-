-- Migration: Real Estate Valuation tables
-- All tables: RLS via private.is_workspace_member(), workspace_id FK

-- ── Property Profiles ─────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS public.property_profiles (
  id                  uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id        uuid        NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  startup_id          uuid        REFERENCES public.startups(id) ON DELETE SET NULL,
  name                text        NOT NULL,
  property_type       text        NOT NULL
                                  CHECK (property_type IN (
                                    'residential_apartment','residential_villa',
                                    'commercial_office','commercial_retail',
                                    'industrial_warehouse','land'
                                  )),
  purpose             text        NOT NULL
                                  CHECK (purpose IN ('own_use','investment','development')),
  jurisdiction        text        NOT NULL
                                  CHECK (jurisdiction IN ('EG','SA','AE','KW','OTHER')),
  location_city       text        NOT NULL,
  location_district   text,
  area_sqm            numeric(10,2) NOT NULL CHECK (area_sqm > 0),
  age_years           numeric(5,1) NOT NULL DEFAULT 0,
  floor               integer,
  features            jsonb       NOT NULL DEFAULT '[]'::jsonb,
  monthly_rent_lcu    numeric(14,2),
  purchase_price_lcu  numeric(14,2),
  currency            text        NOT NULL DEFAULT 'EGP',
  status              text        NOT NULL DEFAULT 'active'
                                  CHECK (status IN ('active','sold','archived')),
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.property_profiles ENABLE ROW LEVEL SECURITY;

CREATE POLICY "members_read_property_profiles"
  ON public.property_profiles FOR SELECT
  USING (private.is_workspace_member(workspace_id));

CREATE POLICY "members_write_property_profiles"
  ON public.property_profiles FOR ALL
  USING (private.is_workspace_member(workspace_id))
  WITH CHECK (private.is_workspace_member(workspace_id));

CREATE INDEX IF NOT EXISTS property_profiles_workspace_idx
  ON public.property_profiles (workspace_id, jurisdiction, property_type, status);

-- ── Property Valuations ───────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS public.property_valuations (
  id                uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  property_id       uuid        NOT NULL REFERENCES public.property_profiles(id) ON DELETE CASCADE,
  workspace_id      uuid        NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  value_low         numeric(16,2) NOT NULL,
  value_mid         numeric(16,2) NOT NULL,
  value_high        numeric(16,2) NOT NULL,
  currency          text          NOT NULL DEFAULT 'EGP',
  confidence        text          NOT NULL CHECK (confidence IN ('low','medium','high')),
  primary_method    text          NOT NULL
                                  CHECK (primary_method IN ('cma','income_cap_rate','dcf','cost')),
  methods_agreed    integer       NOT NULL DEFAULT 0,
  method_breakdown  jsonb         NOT NULL DEFAULT '{}'::jsonb,
  risk_score        integer       CHECK (risk_score >= 0 AND risk_score <= 100),
  risk_level        text          CHECK (risk_level IN ('low','medium','high','very_high')),
  risk_factors      jsonb         NOT NULL DEFAULT '[]'::jsonb,
  disclaimer        text,
  created_at        timestamptz   NOT NULL DEFAULT now()
);

ALTER TABLE public.property_valuations ENABLE ROW LEVEL SECURITY;

CREATE POLICY "members_read_property_valuations"
  ON public.property_valuations FOR SELECT
  USING (private.is_workspace_member(workspace_id));

CREATE POLICY "members_write_property_valuations"
  ON public.property_valuations FOR ALL
  USING (private.is_workspace_member(workspace_id))
  WITH CHECK (private.is_workspace_member(workspace_id));

CREATE INDEX IF NOT EXISTS property_valuations_property_idx
  ON public.property_valuations (workspace_id, property_id, created_at DESC);

-- ── Comparable Transactions ───────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS public.comparable_transactions (
  id                     uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id           uuid        NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  jurisdiction           text        NOT NULL CHECK (jurisdiction IN ('EG','SA','AE','KW','OTHER')),
  property_type          text        NOT NULL,
  location_city          text        NOT NULL,
  location_district      text,
  area_sqm               numeric(10,2) NOT NULL,
  transaction_price_lcu  numeric(16,2) NOT NULL,
  price_per_sqm          numeric(12,2) NOT NULL,
  currency               text          NOT NULL DEFAULT 'EGP',
  floor                  integer,
  age_years              numeric(5,1),
  features               jsonb         NOT NULL DEFAULT '[]'::jsonb,
  transaction_date       date          NOT NULL,
  source_url             text          NOT NULL,
  source_tier            text          NOT NULL DEFAULT 'T3'
                                       CHECK (source_tier IN ('T1','T2','T3')),
  grounding_status       text          NOT NULL DEFAULT 'unverified'
                                       CHECK (grounding_status IN ('grounded','unverified','quarantined')),
  created_at             timestamptz   NOT NULL DEFAULT now()
);

ALTER TABLE public.comparable_transactions ENABLE ROW LEVEL SECURITY;

CREATE POLICY "members_read_comparables"
  ON public.comparable_transactions FOR SELECT
  USING (private.is_workspace_member(workspace_id));

CREATE POLICY "members_write_comparables"
  ON public.comparable_transactions FOR ALL
  USING (private.is_workspace_member(workspace_id))
  WITH CHECK (private.is_workspace_member(workspace_id));

CREATE INDEX IF NOT EXISTS comparables_location_idx
  ON public.comparable_transactions
  (workspace_id, jurisdiction, location_city, property_type, grounding_status, transaction_date DESC);

-- ── Market Price Index Cache ──────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS public.real_estate_market_index (
  id                uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id      uuid        NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  jurisdiction      text        NOT NULL CHECK (jurisdiction IN ('EG','SA','AE','KW','OTHER')),
  location_city     text        NOT NULL,
  property_type     text        NOT NULL,
  price_per_sqm_lcu numeric(12,2) NOT NULL,
  avg_days_on_market integer,
  transaction_volume integer,
  cap_rate          numeric(5,4), -- e.g. 0.0750 = 7.5%
  source_url        text          NOT NULL,
  source_tier       text          NOT NULL DEFAULT 'T2' CHECK (source_tier IN ('T1','T2','T3')),
  period_start      date          NOT NULL,
  period_end        date          NOT NULL,
  currency          text          NOT NULL DEFAULT 'EGP',
  fetched_at        timestamptz   NOT NULL DEFAULT now()
);

ALTER TABLE public.real_estate_market_index ENABLE ROW LEVEL SECURITY;

CREATE POLICY "members_read_market_index"
  ON public.real_estate_market_index FOR SELECT
  USING (private.is_workspace_member(workspace_id));

CREATE POLICY "members_write_market_index"
  ON public.real_estate_market_index FOR ALL
  USING (private.is_workspace_member(workspace_id))
  WITH CHECK (private.is_workspace_member(workspace_id));
