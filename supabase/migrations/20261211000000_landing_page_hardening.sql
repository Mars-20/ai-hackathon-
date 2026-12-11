-- Persist the page's declared language and direction instead of inferring them
-- from its headline or the URL used to reach it.
ALTER TABLE public.landing_pages
  ADD COLUMN IF NOT EXISTS language text NOT NULL DEFAULT 'english'
    CHECK (language IN ('arabic', 'english', 'bilingual')),
  ADD COLUMN IF NOT EXISTS layout_direction text NOT NULL DEFAULT 'ltr'
    CHECK (layout_direction IN ('ltr', 'rtl')),
  ADD COLUMN IF NOT EXISTS cta_goal text NOT NULL DEFAULT 'waitlist_signup'
    CHECK (cta_goal IN ('email_capture', 'waitlist_signup', 'demo_booking', 'presale'));

-- Workspace viewers may inspect pages, but only active collaborators may edit
-- or publish them. Keep each command separate so RLS cannot grant unintended
-- write permissions through a broad FOR ALL policy.
DROP POLICY IF EXISTS "members_write_landing_pages" ON public.landing_pages;
CREATE POLICY "collaborators_insert_landing_pages"
  ON public.landing_pages FOR INSERT
  WITH CHECK (private.workspace_role(workspace_id) IN ('owner', 'admin', 'manager', 'member'));
CREATE POLICY "collaborators_update_landing_pages"
  ON public.landing_pages FOR UPDATE
  USING (private.workspace_role(workspace_id) IN ('owner', 'admin', 'manager', 'member'))
  WITH CHECK (private.workspace_role(workspace_id) IN ('owner', 'admin', 'manager', 'member'));
CREATE POLICY "collaborators_delete_landing_pages"
  ON public.landing_pages FOR DELETE
  USING (private.workspace_role(workspace_id) IN ('owner', 'admin', 'manager', 'member'));

DROP POLICY IF EXISTS "members_write_page_leads" ON public.page_leads;
CREATE POLICY "collaborators_write_page_leads"
  ON public.page_leads FOR INSERT
  WITH CHECK (
    private.workspace_role(workspace_id) IN ('owner', 'admin', 'manager', 'member')
    AND consent_given = true
    AND length(trim(consent_text)) > 0
  );

-- Keep the relational lead record and the agent context projection in one
-- transaction. JSONB array append is atomic, avoiding lost updates when two
-- leads arrive concurrently.
CREATE OR REPLACE FUNCTION public.capture_landing_page_lead(
  p_workspace_id uuid,
  p_startup_id uuid,
  p_page_id uuid,
  p_lead_id uuid,
  p_email text,
  p_full_name text,
  p_qualification_score integer,
  p_consent_text text,
  p_consent_timestamp timestamptz
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.landing_pages
    WHERE id = p_page_id
      AND workspace_id = p_workspace_id
      AND startup_id = p_startup_id
      AND published_at IS NOT NULL
  ) THEN
    RAISE EXCEPTION 'Published landing page not found';
  END IF;

  INSERT INTO public.page_leads (
    id, workspace_id, startup_id, page_id, email, full_name,
    qualification_score, consent_given, consent_text, consent_timestamp, source
  ) VALUES (
    p_lead_id, p_workspace_id, p_startup_id, p_page_id, lower(trim(p_email)),
    nullif(trim(p_full_name), ''), p_qualification_score, true,
    trim(p_consent_text), p_consent_timestamp, 'landing_page'
  );

  INSERT INTO public.company_context (workspace_id, startup_id, context_json, updated_at)
  VALUES (
    p_workspace_id,
    p_startup_id,
    jsonb_build_object(
      'workspaceId', p_workspace_id,
      'startupId', p_startup_id,
      'lastModifiedAt', p_consent_timestamp,
      'leadPipeline', jsonb_build_array(jsonb_build_object(
        'id', p_lead_id,
        'capturedAt', p_consent_timestamp,
        'source', 'landing_page',
        'email', lower(trim(p_email)),
        'fullName', nullif(trim(p_full_name), ''),
        'qualificationScore', p_qualification_score,
        'consentGiven', true,
        'consentText', trim(p_consent_text),
        'consentTimestamp', p_consent_timestamp
      ))
    ),
    p_consent_timestamp
  )
  ON CONFLICT (workspace_id, startup_id) DO UPDATE
  SET context_json = jsonb_set(
        coalesce(public.company_context.context_json, '{}'::jsonb) || jsonb_build_object('lastModifiedAt', p_consent_timestamp),
        '{leadPipeline}',
        coalesce(public.company_context.context_json->'leadPipeline', '[]'::jsonb) || jsonb_build_array(jsonb_build_object(
          'id', p_lead_id,
          'capturedAt', p_consent_timestamp,
          'source', 'landing_page',
          'email', lower(trim(p_email)),
          'fullName', nullif(trim(p_full_name), ''),
          'qualificationScore', p_qualification_score,
          'consentGiven', true,
          'consentText', trim(p_consent_text),
          'consentTimestamp', p_consent_timestamp
        )),
        true
      ),
      updated_at = p_consent_timestamp;
END;
$$;

REVOKE ALL ON FUNCTION public.capture_landing_page_lead(uuid, uuid, uuid, uuid, text, text, integer, text, timestamptz)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.capture_landing_page_lead(uuid, uuid, uuid, uuid, text, text, integer, text, timestamptz)
  TO service_role;
