-- Migration: Media 360 tables
-- All tables: RLS via private.is_workspace_member(), workspace_id FK

-- ── Brand Mentions ────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS public.brand_mentions (
  id               uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id     uuid        NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  startup_id       uuid        REFERENCES public.startups(id) ON DELETE SET NULL,
  brand_name       text        NOT NULL,
  mention_text     text        NOT NULL,
  source_url       text        NOT NULL,
  source_type      text        NOT NULL DEFAULT 'other'
                               CHECK (source_type IN ('news','social','blog','forum','other')),
  sentiment_score  numeric(4,3) NOT NULL CHECK (sentiment_score >= -1 AND sentiment_score <= 1),
  sentiment_label  text        NOT NULL CHECK (sentiment_label IN ('positive','neutral','negative')),
  topics_detected  jsonb       NOT NULL DEFAULT '[]'::jsonb,
  lang             text        NOT NULL DEFAULT 'en' CHECK (lang IN ('ar','en','other')),
  detected_at      timestamptz NOT NULL DEFAULT now(),
  created_at       timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.brand_mentions ENABLE ROW LEVEL SECURITY;

CREATE POLICY "members_read_brand_mentions"
  ON public.brand_mentions FOR SELECT
  USING (private.is_workspace_member(workspace_id));

CREATE POLICY "members_write_brand_mentions"
  ON public.brand_mentions FOR ALL
  USING (private.is_workspace_member(workspace_id))
  WITH CHECK (private.is_workspace_member(workspace_id));

CREATE INDEX IF NOT EXISTS brand_mentions_workspace_idx
  ON public.brand_mentions (workspace_id, brand_name, sentiment_label, detected_at DESC);

CREATE INDEX IF NOT EXISTS brand_mentions_sentiment_idx
  ON public.brand_mentions (workspace_id, detected_at DESC, sentiment_score);

-- ── Media Monitoring Jobs ─────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS public.media_monitoring_jobs (
  id              uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id    uuid        NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  brand_name      text        NOT NULL,
  keywords        jsonb       NOT NULL DEFAULT '[]'::jsonb,
  frequency       text        NOT NULL DEFAULT 'daily'
                              CHECK (frequency IN ('hourly','daily','weekly')),
  lang            text        NOT NULL DEFAULT 'both' CHECK (lang IN ('ar','en','both')),
  is_active       boolean     NOT NULL DEFAULT true,
  last_run_at     timestamptz,
  created_at      timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.media_monitoring_jobs ENABLE ROW LEVEL SECURITY;

CREATE POLICY "members_read_monitoring_jobs"
  ON public.media_monitoring_jobs FOR SELECT
  USING (private.is_workspace_member(workspace_id));

CREATE POLICY "members_write_monitoring_jobs"
  ON public.media_monitoring_jobs FOR ALL
  USING (private.is_workspace_member(workspace_id))
  WITH CHECK (private.is_workspace_member(workspace_id));

-- ── Ads Campaigns ─────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS public.ads_campaigns (
  id              uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id    uuid        NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  startup_id      uuid        REFERENCES public.startups(id) ON DELETE SET NULL,
  campaign_id     text        NOT NULL,  -- external platform campaign ID
  name            text        NOT NULL,
  platform        text        NOT NULL
                              CHECK (platform IN ('meta','google','tiktok','snapchat','linkedin')),
  spend           numeric(12,2) NOT NULL DEFAULT 0,
  revenue         numeric(12,2) NOT NULL DEFAULT 0,
  roas            numeric(8,3)  NOT NULL DEFAULT 0,
  ctr             numeric(6,4)  NOT NULL DEFAULT 0,
  cpc             numeric(10,2) NOT NULL DEFAULT 0,
  cpa             numeric(10,2),
  impressions     bigint        NOT NULL DEFAULT 0,
  clicks          bigint        NOT NULL DEFAULT 0,
  conversions     integer       NOT NULL DEFAULT 0,
  currency        text          NOT NULL DEFAULT 'EGP',
  status          text          NOT NULL DEFAULT 'active'
                                CHECK (status IN ('active','paused','completed')),
  start_date      timestamptz   NOT NULL,
  end_date        timestamptz,
  created_at      timestamptz   NOT NULL DEFAULT now(),
  updated_at      timestamptz   NOT NULL DEFAULT now()
);

ALTER TABLE public.ads_campaigns ENABLE ROW LEVEL SECURITY;

CREATE POLICY "members_read_ads_campaigns"
  ON public.ads_campaigns FOR SELECT
  USING (private.is_workspace_member(workspace_id));

CREATE POLICY "members_write_ads_campaigns"
  ON public.ads_campaigns FOR ALL
  USING (private.is_workspace_member(workspace_id))
  WITH CHECK (private.is_workspace_member(workspace_id));

CREATE INDEX IF NOT EXISTS ads_campaigns_workspace_idx
  ON public.ads_campaigns (workspace_id, platform, status, start_date DESC);

-- ── Media Reports ─────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS public.media_reports (
  id               uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id     uuid        NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  brand_name       text        NOT NULL,
  period_start     timestamptz NOT NULL,
  period_end       timestamptz NOT NULL,
  total_mentions   integer     NOT NULL DEFAULT 0,
  sentiment_score  numeric(4,3),
  sentiment_label  text        CHECK (sentiment_label IN ('positive','neutral','negative')),
  crisis_alert     boolean     NOT NULL DEFAULT false,
  crisis_severity  text        CHECK (crisis_severity IN ('none','low','medium','high')),
  share_of_voice   numeric(4,3),
  report_data      jsonb       NOT NULL DEFAULT '{}'::jsonb,
  created_at       timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.media_reports ENABLE ROW LEVEL SECURITY;

CREATE POLICY "members_read_media_reports"
  ON public.media_reports FOR SELECT
  USING (private.is_workspace_member(workspace_id));

CREATE POLICY "members_write_media_reports"
  ON public.media_reports FOR ALL
  USING (private.is_workspace_member(workspace_id))
  WITH CHECK (private.is_workspace_member(workspace_id));
