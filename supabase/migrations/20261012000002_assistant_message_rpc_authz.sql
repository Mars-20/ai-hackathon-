-- Task A2 (gateway fix wave): assistant-message RPC authz IDOR fix.
--
-- Finding (implementer-PROVEN live pre-fix): consume_assistant_message and
-- refund_assistant_message (created in 20240101000015_assistant_chat.sql:56-86)
-- are SECURITY DEFINER, take a caller-supplied p_user, and were granted to
-- `authenticated` with no auth.uid() = p_user check. Any signed-in user could
-- therefore consume or refund ANY user's daily chat quota via a direct
-- PostgREST RPC call (quota-integrity IDOR: exhaustion DoS + refund
-- inflation). Proven live pre-fix: user A called consume_assistant_message
-- with p_user = user B and got HTTP 200 allowed=true on B's ledger.
--
-- Contract choice (Ruling GW1 in .superpowers/sdd/2026-10-12-gateway-fixwave/
-- progress.md): ALL production call sites use the service-role client, so the
-- fix is REVOKE authenticated (service-role only) rather than an in-function
-- uid guard. Caller-key evidence (all server-side, service_role):
--   apps/web/src/lib/assistant/quota.ts (consumeOne :36, refundOne :53 take
--     an `admin` client; the header comment :2-3 states service-role only)
--   apps/web/src/lib/assistant/http.ts (AssistantHttpContext.admin is the
--     service-role client :319-320; consumeOne at :1061 and refundOne at :1155
--     both go through ctx.admin, which the assistant/tools routes build via
--     markServiceRoleClient(createServiceRoleClient()))
-- No browser, edge-function, or other anon/authenticated callers exist
-- (repo-wide grep for the two RPC names hits only the migration, quota.ts,
-- and tests; supabase/functions/ does not exist).
--
-- Discipline: NEW file only; the applied 20240101000015 file is untouched.
-- Statements are re-apply-safe (REVOKE of an absent grant and duplicate
-- GRANT are NOTICEs, not errors). PostgREST schema cache is reloaded last.
-- service_role keeps its explicit grant so the no-authenticated invariant
-- stays checkable (service_role bypasses grants regardless).

revoke all on function public.consume_assistant_message(uuid, integer) from public, anon, authenticated;
grant execute on function public.consume_assistant_message(uuid, integer) to service_role;

revoke all on function public.refund_assistant_message(uuid) from public, anon, authenticated;
grant execute on function public.refund_assistant_message(uuid) to service_role;

notify pgrst, 'reload schema';
