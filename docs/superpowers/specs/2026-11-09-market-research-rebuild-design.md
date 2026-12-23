Read file D:\Downloads\Ai_OS\docs\superpowers\specs\2026-11-09-market-research-rebuild-design.md, lines 1108-1252
1108:    - Global → `["WLD"]` / global label; US/UK/India recognized without MENA inflation.
1109:    - Startup-provided geography overrides a broader MENA ICP hint.
1110:    - No AE/SA inflation for Egypt-only.
1111:    - Arabic input normalization.
1112: 
1113: 4. `apps/web/src/app/api/__tests__/market-research-wiring.test.ts`
1114:    - `buildSynthesisInput` with 17 context rows + 12 research rows returns the 12 research claims first and no context in the research block.
1115:    - `mergeResearchEvidence` returns research findings first, context after, with correct `metadata.role`.
1116:    - Regression: the 12 Naseh web claims (including Pioneers Space, HQ Space, StartX, Sherkety, Zahio, Pivot Coworking) appear in the synthesis input and in the normalized report findings.
1117:    - Source scan: `route.ts` does not contain `allResults.unshift(`; contains `deriveMarketScope`; contains `marketResearch` persistence; `runMarketResearchSkill` returns `report`.
1118:    - Three core queries run concurrently with `Promise.allSettled`; a failed query does not abort the others.
1119:    - Deadline gating: a fake deadline in the past skips searches and produces warnings; a near deadline skips synthesis and returns an evidence-only report.
1120: 
1121: ### Updated tests
1122: 
1123: - `apps/web/src/app/api/__tests__/market-data-wiring.test.ts`
1124:   - R   �   �emove the `allResults.unshift(` pin.
1125:   - Assert context rows carry `metadata.role = "market_context"`.
1126:   - Assert research evidence precedes context.
1127:   - Assert synthesis input excludes context from the research block.
1128:   - Assert `toolCalls` tracks actual searches.
1129: - `apps/web/src/lib/__tests__/research-label.test.ts`
1130:   - New findings/context counts and labels.
1131:   - Legacy rows still classify correctly.
1132: - `apps/web/src/lib/__tests__/market-sizing.test.ts` / `market-sizing-carrier.test.ts`
1133:   - Keep passing; update imports if the carrier shape changes.
1134: - `apps/web/src/app/api/__tests__/verifier-gate.test.ts`
1135:   - Keep passing; add report verification integration if needed.
1136: - `apps/web/src/lib/__tests__/mena-geo.test.ts`
1137:   - Keep existing `deriveScope` tests; add `deriveMarketScope` coverage.
1138: - `apps/web/src/lib/__tests__/regional.test.ts`
1139:   - Keep `extractGeoHint` test for legacy; market research no longer uses it.
1140: - `apps/web/src/app/api/__tests__/pipeline-order.test.ts`
1141:   - Keep `deriveScope(audience)` ordering for the lead finder.
1142: 
1143: ### Commands
1144: 
1145: ```bash
1146: cd apps/web && npm run test:ci
1147: cd apps/web && npm run typecheck
1148: cd apps/web && npm run lint
1149: ```
1150: 
1151: No test may pin the old `unshift` behavior.
1152: 
1153: ---
1154: 
1155: ## 15. Rollout
1156: 
1157: 1. Apply migration `20261109000000_market_research_report.sql`.
1158: 2. Deploy the code.
1159: 3. New runs produce `market_research` reports; old runs render the legacy fallback.
1160: 4. Re-run the `Naseh` validation manually.
1161: 5. Verify in the dashboard:
1162:    - At least 6 research findings + Egypt-only market indicators, not 29 "grounded claims."
1163:    - Named competitors from the web claims.
1164:    - TAM/SAM/SOM either cited/computed or honestly insufficient.
1165:    - All sources expandable.
1166:    - No population row presented as TAM.
1167: 6. Inspect `trace_events` for `market_research_report` warnings, `synthesis_skipped_deadline`, `report_verification`, and dropped-claim reasons.
1168: 7. Monitor cost/latency for one week. If synthesis routinely exceeds the budget, keep the 3 core queries and skip the optional fourth.
1169: 
1170: ### Rollback
1171: 
1172: - The migration is additive; no destructive changes.
1173: - Code fallback handles missing `market_research` and `metadata`.
1174: - Reverting the code restores the legacy UI; new columns remain harmless.
1175: - If the report JSON shape changes, bump `version` and keep the normalizer fail-soft.
1176: 
1177: ---
1178: 
1179: ## 16. Acceptance Criteria
1180: 
1181: The rebuild is accepted only when all of the following are true:
1182: 
1183: 1. A fresh `Naseh` run shows at least 6 sourced research findings and at least 6 Egypt-only market indicators (2 indicators × 3 years), clearly separated. The old 17-indicator AE/EG/SA run is a regression fixture, not a live expectation; exact geography must reduce it to Egypt.
1184: 2. A fixture replay of the 12 known Naseh web claims proves all 12 appear in the report and synthesis input. A live run must surface at least 6 findings and at least 3 named competitors, or explicitly report insufficient evidence with the queries and gaps; live search results may differ.
1185: 3. The report does not contain a competitor named "insufficient evidence."
1186: 4. TAM/SAM/SOM are either:
1187:    - cited with a valid source URL,
1188:    - computed in code from visible inputs and formula, or
1189:    - explicitly insufficient with the missing input named.
1190: 5. No population/GDP value is used as TAM/SAM/SOM or demand proof.
1191: 6. An Egypt-only startup queries only Egypt; MENA expands only for a MENA-wide startup.
1192: 7. The dashboard header reads `{N} sourced findings · {M} market indicators`; it does not call macro rows "grounded claims."
1193: 8. Every source is reachable via "Show all sources"; there is no silent trunca   �tion.
1194: 9. Secondary research is labeled `Sourced`, not `OPINION (RUNG 1)`; primary evidence keeps the commitment ladder.
1195: 10. The verifier checks report claims and drops/flags unsupported ones; the decision memo receives only verified sizing or an explicit "do not cite" note.
1196: 11. The report persists and reloads (history and SSE) with deterministic ordering.
1197: 12. All existing tests pass, plus the new tests; typecheck and lint pass.
1198: 13. Old runs still render via the legacy fallback.
1199: 14. Arabic and English labels render correctly, including RTL layout.
1200: 
1201: ---
1202: 
1203: ## 17. Decisions Made (and Why)
1204: 
1205: | Decision | Why |
1206: |---|---|
1207: | Keep World Bank rows in `evidence` with `metadata.role = "market_context"` | Preserves auditability and verifier support without counting them as findings |
1208: | Store the latest report on `startups.market_research` (JSONB) | One additive column, RLS inherited, no new table; report history is a future concern |
1209: | Three core queries run concurrently + one optional | The whole-run 90s/$0.50 cap is non-negotiable; concurrency + a 40s research sub-budget makes coverage feasible |
1210: | Use `deriveMarketScope` for market research | Fixes MENA inflation; `deriveScope` already exists and is tested |
1211: | Compute sizing in code, including FX | Anti-hallucination: the model supplies inputs and a sourced FX rate; code does arithmetic |
1212: | Union model findings with all research evidence | Every source appears in "All sources"; the header count cannot exceed the visible evidence |
1213: | Verifier checks the report in the existing call, mapped by stable IDs | Avoids a second LLM round-trip while making drop/repair deterministic |
1214: | `approved: true` means surviving items are supported | Dropped items are recorded; normalizer repairs are warnings, not verification failures |
1215: | Evidence-only fallback report | Keeps the UI clean and honest when synthesis fails or time runs out |
1216: | Legacy fallback for old runs | No backfill; existing users keep working |
1217: | Source tier by hostname | Deterministic and testable; imperfect but transparent, with confidence labels |
1218: | Generate report prose in the UI locale | Arabic users get an Arabic narrative; source claims remain faithful quotes in their original language |
1219: 
1220: ### 17.1 Builder Check Resolutions
1221: 
1222: A fresh engineering reviewer checked the design against the current pipeline. These were the questions and the decisions:
1223: 
1224: 1. **Time/cost envelope.** The whole-run cap stays 90s/$0.50/20 calls per spec. Research gets a 40s/$0.20/7-call sub-budget; the 3 core queries run concurrently, and the optional fourth runs only with time/cost headroom. No second verifier call is added.
1225: 2. **Acceptance counts.** The 17 indicators are the old inflated AE/EG/SA run. The live Naseh expectation is Egypt-only (~6 indicators). The 12 known claims are a fixture replay for exact regression; live acceptance requires ≥6 findings and ≥3 competitors, or an honest insufficient state.
1226: 3. **Local-currency ACV.** Added `acv_local`, `acv_currency`, `fx_rate_to_usd`, `fx_source_url`, `fx_date`; code converts. A non-USD ACV without a rate returns insufficient; an unsourced rate computes but is marked assumption-only/low confidence.
1227: 4. **Findings vs all evidence.** `findings` is the union of model-curated findings and every research evidence row (`origin: "model" | "evidence"`). This guarantees "All sources" is complete and the header count matches visible sources.
1228: 5. **Verification approval.** `approved: true` means the verifier completed and every surviving item is supported. Dropped/unsupported items are recorded in `dropped_items`; normalizer repairs are warnings, not failures. Verifier unavailability keeps `approved: false`.
1229: 6. **Non-MENA/global scope.** `deriveMarketScope` extends beyond MENA with common country aliases, supports `WLD`/`MNA`, and applies precedence:     explicit startup geography > ICP geography > MENA > global. `fetchMarketData` is updated to accept `WLD`/`MNA`.
1230: 7. **Verifier mapping.** Every report item gets a stable ID; `runVerifier` returns `unsupportedReportItems[{id,type,claim,reason}]`; `applyReportVerification` maps by ID (fuzzy text only as a last resort).
1231: 8. **Report language.** Report prose is generated in the UI locale (`en`/`ar`); source claims stay in their original language with a note. This resolves the Arabic-content question without translating quotes.
1232: 
1233: ---
1234: 
1235: ## 18. Open Questions for the Founder
1236: 
1237: 1. **Report history:** latest snapshot only, or keep every run? (Current plan: latest only; a history table can be added later.)
1238: 2. **Live acceptance threshold:** is "≥6 findings and ≥3 competitors, or an honest insufficient state" the right bar for the demo, or do you want to require a minimum number of named competitors even when the search is thin? (Current plan: honest insufficient state is acceptable and preferred over fabrication.)
1239: 
1240: ---
1241: 
1242: ## 19. Approval
1243: 
1244: This document is the design gate. No product code, migration, or test changes will be made until the founder approves it.
1245: 
1246: After approval, the next step is `superpowers:writing-plans`, then implementation in the order:
1247: 
1248: 1. Migration + types + pure helpers (`market-research.ts`, `stats.ts`).
1249: 2. Route pipeline + persistence + verifier.
1250: 3. UI + i18n.
1251: 4. Tests + verification.
1252: 5. Re-run the `Naseh` acceptance scenario.