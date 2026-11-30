# OR Optimization Engine — Release Readiness & Canary Gates

## 1. Per-Family Feature Flags (Default Disabled)
All OR model families are **disabled by default** (`false`) in `apps/web/src/lib/or/feature-flags.ts`:
- `OR_LP_ENABLED` (`allocation_lp`)
- `OR_MIP_ENABLED` (`portfolio_mip`)
- `OR_WSM_ENABLED` (`mcda_wsm`)

Enabling one family does not unlock any other family.

## 2. Verified Automated Gates (Local Deterministic & Static)
- **Golden Corpus (Python):** 90 repeatable cases (30×LP, 30×MIP, 30×WSM) in `services/or-engine/tests/test_golden_corpus.py`, plus family-specific golden suites (`test_lp_golden.py`, `test_mip_golden.py`, `test_wsm_golden.py`).
- **AC-1 / Contract & Digest Parity:** `@ai-os/or-contracts` schemas, digests, and Python `ContractValidator` parity.
- **AC-2 Independent Verification & Fault Injection:** `@ai-os/or-engine-core` verifier rejects tampered objectives, bound violations, model version mismatches, and non-zero LP gaps (`or-release-gates.test.ts`, `or-verifier.test.ts`).
- **AC-3 Bilingual Grounded Reports (`ar`/`en`):** `buildLpReport`, `verifyReportFacts`, and `renderLpReportSummary` verified with zero ungrounded numbers (`or-lp-e2e.test.ts`, `or-release-gates.test.ts`).
- **AC-4 MIP Policy Gate:** Binary portfolio selection, dependency/resource constraints, `incumbent`/`best_bound`/`gap` tracking, and lexicographic tie-breaking (`mip_solver.py`, `or-mip-e2e.test.ts`).
- **AC-5 & AC-6 Gates:** Weighted min-slack relaxation approval gate and sensitivity gate (requiring >= 3 analyzed inputs, one question at a time) (`scenarios-sensitivity.ts`, `or-scenarios-ac5-ac6.test.ts`).
- **AC-7 Privacy, Tenant Isolation & Deletion Fences:** `or_workspace_fences`, `or_workspace_admission_tombstones`, PGlite transaction/queue tests (`or-async-queue.test.ts`, `compliance-privacy.test.ts`).
- **No Auto-Learning Invariant:** `recordOutcomeAndComputeDrift` enforces `auto_modified_model: false` (`or-outcomes.test.ts`).
- **Code Review Remediation (11/11):** All code review findings remediated across Python solvers (`wsm_solver.py`, `mip_solver.py`, `solver.py`, `main.py`), TypeScript tool dispatch/auth (`http.ts`, `protocol.ts`, `tickets.ts`, `queue.ts`, worker routes), multi-family service (`service.ts`, `protocol.ts`), and SQL migration (`20261129150000_or_multi_family_and_registry.sql`).

## 3. Pending Live-Environment Release Gates (Must Pass Before Public Release)
- [x] Live Supabase migration replay (`20261129120000_or_engine_schema_privacy.sql` through `20261129150000_or_multi_family_and_registry.sql`), `or_privacy_controls` policy approval, `or_model_library` activation (`allocation_lp_default`, `portfolio_mip_default`, `mcda_wsm_default`), and `or_workspace_fences` initialization on project `qgolznxdfokbggsdmxlu`.
- [ ] Multi-connection RLS verification on live Supabase.
- [x] Railway container deployment (`railway.toml` + `services/or-engine/Dockerfile` on `https://or-engine-production.up.railway.app`) & `/health/live` + `/health/ready` smoke drill passed (`200 OK`).
- [ ] End-to-end 30s P95 latency measurement on S/M workloads + 50 pilot run review before flipping any `OR_*_ENABLED` flag.
