-- Task A (gateway fix wave): C1 quota RPC authz IDOR fix.
--
-- Finding (senior review, controller-CONFIRMED): consume_tool_family,
-- refund_tool_family and refund_both_global_and_family (created in
-- 20261010000001_assistant_tool_quota.sql) are SECURITY DEFINER, take a
-- caller-supplied p_user, and were granted to `authenticated` with no
-- auth.uid() = p_user check. Any signed-in user could therefore consume or
-- refund ANY user's quota via a direct PostgREST RPC call (quota-integrity
-- IDOR: exhaustion DoS + refund inflation). Proven live pre-fix: user A
-- called consume_tool_family with p_user = user B and got HTTP 200
-- allowed=true on B's ledger.
--
-- Contract choice (Ruling GW1 in .superpowers/sdd/2026-10-12-gateway-fixwave/
-- progress.md): ALL production call sites use the service-role client, so the
-- fix is REVOKE authenticated (service-role only) rather than an in-function
-- uid guard. Caller-key evidence (all server-side, service_role):
--   apps/web/src/app/api/assistant/route.ts (admin = createServiceRoleClient)
--   apps/web/src/app/api/assistant/tools/route.ts (same)
--   apps/web/src/lib/assistant/http.ts (consumeOne, refundOne, consumeFamily,
--     checkFamilyAdvisory all via ctx.admin; toGuardDb wraps ctx.admin for
--     the packages/tools checkFamilyQuota path)
--   apps/web/src/app/api/agent/route.ts (no direct calls to these RPCs)
-- No browser, edge-function, or other anon/authenticated callers exist.
--
-- Discipline: NEW file only; the applied 20261010000001 file is untouched.
-- Statements are re-apply-safe (REVOKE of an absent grant and duplicate
-- GRANT are NOTICEs, not errors). PostgREST schema cache is reloaded last.
-- service_role keeps its explicit grant so the no-authenticated invariant
-- stays checkable (service_role bypasses grants regardless).

revoke all on function public.consume_tool_family(uuid, text, integer, integer) from public, anon, authenticated;
grant execute on function public.consume_tool_family(uuid, text, integer, integer) to service_role;

revoke all on function public.refund_tool_family(uuid, text) from public, anon, authenticated;
grant execute on function public.refund_tool_family(uuid, text) to service_role;

revoke all on function public.refund_both_global_and_family(uuid, text) from public, anon, authenticated;
grant execute on function public.refund_both_global_and_family(uuid, text) to service_role;

notify pgrst, 'reload schema';
