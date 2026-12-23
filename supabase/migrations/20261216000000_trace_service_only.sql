-- Ultra remediation F-04: trace_events writes are server-only (service_role).
-- All production writers use createServiceRoleClient() (agent routes, hermas
-- orchestrator default recorder, assistant/http.ts, companion/hook.ts);
-- reads remain governed by trace_select + trace_service_all
-- (see 20240101000002_hardening.sql:243-275). This drops the authenticated
-- INSERT policy so an authenticated user cannot spoof audit trace rows.
-- NOTE: file only in this change; applying to a live database requires
-- explicit operator approval (needs_validation for prod state).

drop policy if exists trace_insert on public.trace_events;
