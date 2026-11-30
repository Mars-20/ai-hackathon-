# Operations Research (OR) Engine — Operational Runbook

## 1. Cadence & Checks
- **Weekly:** Review `or_job_queue` dead-letter count, queue age P95, and Python solver circuit-breaker trips.
- **Monthly:** Review outcome drift (`recordOutcomeAndComputeDrift`) across approved decisions; no automatic model/assumption updates in V1.
- **Quarterly:** Re-run full golden corpus (`test_golden_corpus.py` + `or-release-gates.test.ts`), audit `or_privacy_controls`, and verify `or_workspace_fences` / `or_workspace_admission_tombstones` parity.

## 2. Alert Thresholds
- Sync P95 latency > 25s (hard SLA 30s) -> investigate solver load / tighten sync admission thresholds.
- Circuit breaker open > 2 times/hour -> inspect Python service health (`/health`, `/ready`) and memory limits.
- Dead-lettered async jobs > 0 -> inspect `or_jobs` failure codes and verify no stale fence/erasure race.

## 3. Privacy-Safe Telemetry
- Python solver logs ONLY opaque `request_id` correlation, status, and `duration_ms`.
- Never log `workspace_id`, `user_id`, prompts, alternative names, or raw `ProblemSpec` contents.

## 4. Solver Upgrade, Rollback & Deprecation
1. Register new version in `or_model_library` as `draft`.
2. Run 30-case golden corpus + repeatability tests on pinned container image.
3. Require separate `reviewer_id` and Admin `approved` -> `canary` -> `active`.
4. On any golden/verification regression, transition immediately to `rolled_back` and keep feature flag disabled.

## 5. Privacy Deletion & Retention Checklist
- Ensure all `or_*` tenant tables are registered in both `tenant_data_tables` (SQL) and `TENANT_DATA_TABLES` (TypeScript).
- Verify `or_workspace_fences` transitions to `deleting` before any sweep and `or_workspace_admission_tombstones` blocks re-admission after erasure completion.
