# Taalam Golden-Path Polish — Design (2026-10-11)

> Scope: address 8-point Taalam.ai tester feedback. Reliability-first freeze (Approach A).
> Source of truth: `AI_OS_Validation_Copilot_Spec_v2_3.md`. P0 never cut: Verifier, leading-question validator, evidence-strength distinction.

## 0. Adversarial audit loop (red-team vs current code) — PASSED with 4 deltas

| # | Claim under attack | Current code truth | Verdict / delta applied |
|---|--------------------|--------------------|--------------------------|
| 1 | "Remove secondary save" is safe | `route.ts:2606-2721` persists 6 tables (startups/assumptions/evidence/decisions/experiments/trace_events) best-effort BEFORE `done` (`:2735-2754`). `validate/page.tsx:753-782` then POSTs `/api/startups/save` (upsert same id). `save/route.ts:211-236` 402s second-startup creation (trial gate) while agent persist ignores trial (only trace notice `:2681-2696`). Result: agent row exists → History shows it, but client shows `offlineSnapshot/browserOnly` (`en.json:504`). Contradiction reproduced. | DELTA-1: delete `persistStartupSnapshot` POST; replace with history-confirm (`GET /api/history?startup_id=`) → "Saved ✓ View in History" only on 200; anon (`ownerId==null`, persist skipped `:2609`) → honest local-only. Handles 401/402/403 explicitly. |
| 2 | "Add geo filter to Apollo/Snov API" | `apollo.ts:83-90` sends only `person_titles/q_organization_keyword_tags/q_keywords`; `snov.ts:97-103` sends only `job_titles/industries`. No geo param today. `snov.ts:92-95` industry map handles only SaaS → EdTech (Taalam) gets titles-only global search → US execs. `ApolloLead.country/city` exists (apollo) but Snov maps `country=p.location` free-text (`snov.ts:216`). | DELTA-2: DO NOT invent `person_locations` API param. Implement post-filter `isRegionalLead()` + `disabled` path. Fix Snov industry gap by disabling broad fallback when industry==null AND geo mismatch (don't render global). |
| 3 | "TAM via stats tool" | Spec §7 says all arithmetic via `stats` tool; current TAM is LLM synthesis JSON (`route.ts:1237-1269`), not `stats`. `stats.ts` has no TAM-multiply op. `MarketNumbers` is value-only; `buildMarketCtx` concatenates. | DELTA-3: new fields OPTIONAL + `preliminary` badge; label "preliminary estimate (pre-research)", never claim stats-computed. No new stats op pre-demo (scope freeze). |
| 4 | "Add website column" | `types.ts:92-108 Startup` + `route.ts:2634-2644` insert + `save/route.ts:258-280` row have NO website/product_url. Migration pre-demo = risky (0016 track pattern). `UNTRUSTED_FIELD_CHARS=500` (`route.ts:132`), intake `one_liner` fallback `idea.slice(0,80)` (`:926`). | DELTA-4: no migration. `extractProductUrls(idea)` → append ` 🔗 url` suffix to `one_liner` within 500 chars, propagate via existing `sanitizeStartupField` prompts, render in header + report. |
| 5 | 3-min story fits budgets? | Budget `$0.50/20 calls/90s` + `GEMINI_CALL_TIMEOUT 45s` + Groq 30s. Grounded search agentic ~30s. 10-min 7-beat script cannot fit judging slot. | 3-min cut doc + paid-key checklist + fail-safe video (replaces `TODO-human` in `demo-script.md:21`). |
| 6 | i18n breakage | New UI strings without `en.json/ar.json` render keys. | All new copy gets both locale entries. |
| 7 | Verifier weakening by geo preference? | Verifier input = `plannerSummary + groundedEvidence` (`:2567-2568`), independent of `marketCtx` synthesis. Geo rule lives only in synthesis prompt (`:1247-1251`). | Safe: geo preference cannot weaken verifier gate. |
| 8 | Prospect vs lead boundary (§11.4) | `route.ts:2515-2528` returns `searchLeads/snov` as `leads` SSE (interviewees), never writes `prospects` table; `packages/tools/prospect_search.ts` writes `prospects` but is NOT called by route. | Keep boundary: lead-finder output stays SSE-only + `for your own outreach` label; never auto-convert to `campaign`. |

## 1. Demo story (<3 min) — docs only

- New `docs/demo-3min-taalam.md`: 0:00 paste Taalam input (incl. teams.taalam.ai) → 0:30 assumption map → 1:00 one cited claim → 1:30 bias-checked questions → 2:00 trace (1 verifier + cost) → 2:20 honest Test More + next cheapest experiment → 2:45 differentiation close.
- Keep `docs/demo-script.md` 10-min as reference; replace `:21 TODO-human` with recorded link.
- No code change. Test: timed rehearsal ×2 on presentation hardware.

## 2. Lead finder — relevant or disabled

**Files:** `apps/web/src/lib/apollo.ts`, `apps/web/src/lib/snov.ts`, `apps/web/src/app/api/agent/route.ts:1290-1386`, `apps/web/src/app/[locale]/validate/page.tsx` (leads card), `messages/en|ar.json`, tests.
**Logic:**
- `MENA_TOKENS = [egypt, saudi, uae, emirates, qatar, kuwait, bahrain, oman, jordan, mena, middle east, arabic, العربية, مصر, السعودية, الإمارات]`.
- `isRegionalLead(lead, icpSummary)`: true if `country/city/headline/company` contains token OR icpSummary token overlap.
- `runLeadFinderSkill`: try Apollo → on error trace + try Snov → post-filter regional → if `leads.length==0` OR `regional==0` OR `error` → return `{leads:[], disabled:true, reason}` + `trace(tool_result:{leads_disabled:true, reason, provider})`. SSE `leads` message becomes disabled copy (never fake US execs).
- Snov: when `industry==null` (EdTech case) do NOT broaden; return disabled instead of global titles-only.
**UI:** disabled card: "Lead finder disabled for this run — no regional match. See trace." + trace link.
**i18n:** `validate.leads.disabledTitle/disabledBody`.
**Tests:** Apollo 403→Snov miss→disabled; geo-mismatch fixtures →disabled; regional match passes; existing `apollo.test.ts/snov.test.ts` green.

## 3. One persistence truth

**Files:** `validate/page.tsx:653,753-782,949-958,1244-1253`, `messages/en|ar.json`, `api/history/route.ts` (confirm), no server change.
**Logic:** delete `persistStartupSnapshot` POST. On SSE `done`: `GET /api/history?startup_id=` → 200 → `persistNotice=null` + "Saved ✓ View in History" link; non-200/401/402/403 → retry notice (never `browserOnly` unless history 404 AND anon local fallback). Remove `offlineSnapshot/saveFailed` amber branch for authed runs; keep localStorage ONLY for anon (`ownerId==null`).
**Why:** kills double-write race (agent 6-table insert vs save upsert + trial 402).
**Tests:** history 200→saved link; history 404→retry; anon→honest local-only.

## 4. Geo-grounded research

**Files:** `route.ts:1136-1152,1247-1251`.
**Logic:** `extractGeoHint(idea+target_customer+domain)`: regex MENA/Egypt/Saudi/UAE/Gulf/Arabic + TLD. Append `geoHint` (≤60 chars) to all 3 grounded queries within existing 100-char truncations + 120-char icpHint budget. Synthesis prompt adds: "prefer MENA/segment URLs; drop generic global numbers without regional anchor; label remainder insufficient evidence."
**Guard:** verifier path untouched.
**Tests:** Taalam fixture → queries contain `MENA|EdTech`; ungrounded global claim → `opinion` + verification trace.

## 5. Show TAM math (read-only)

**Files:** `route.ts:1237-1269 synthSchema`, `lib/skills-helpers.ts:MarketNumbers/buildMarketCtx`, `lib/types.ts:IcpProfile`, `IcpProfileCard`, `DecisionMemoPanel`, `messages/*`.
**Schema (all optional, fail-soft):** `tam{sam,som}: {value, source_url|source_note|basis} + acv_estimate?, reachable_units?, calculation_method?` e.g. `"50,000 creators in MENA × $240/yr = $12M SAM"`.
**Render:** `TAM: {value} ({source}) · {calculation_method} · ACV {acv}` + `preliminary` badge when synthesis absent. Missing → `""` (existing `buildMarketCtx` guard), memo shows `insufficient evidence`.
**Tests:** partial synthesis → fail-soft; full → card contains `×` + source.

## 6. Preserve URLs

**Files:** `route.ts:910-946 intake`, `lib/*helpers`, `validate/page.tsx` header, `lib/reports.ts`, founder report.
**Logic:** `extractProductUrls(idea)`: `https?://\S+` + `\b[a-z0-9-]+\.taalam\.ai\b` → dedupe → suffix ` 🔗 {url}` onto `one_liner` (cap 500). All prompts already carry `one_liner` via `sanitizeStartupField`; verify `sanitizeForPrompt` preserves URLs (audit: it must not strip `https?://` or `teams.taalam.ai`). Header + report render clickable link. Trace logs `product_urls`.
**Tests:** input with teams.taalam.ai → startup card + research query + memo + report all contain it.

## 7. Lead with differentiation (order only)

Order: Verdict ("refused false Go — Rung4×3 + n≥30/12 unmet") → Bias check → Trace excerpt → Secondary vs Commitment split → Market. Copy-only, no logic.

## 8. Fallback video

Record full Taalam run; paste link at `demo-script.md:21`; keep spoken fallback line verbatim. Checklist: paid Gemini key, Groq key, migrations 0000–0008, fresh + pre-run startup slots.

## 9. Scope freeze compliance

No new tables/tools/migrations/stats ops. No Apollo sequences. No auto-outreach. Consent/manual-convert boundary unchanged. Verifier never skipped.

## 10. Test plan

`apollo.test.ts/snov.test.ts` (disabled paths), `skills-helpers.test.ts` (TAM formula + fail-soft), `evidence-grounding.test.ts` (geo preference doesn't unground), new `validate-persist.test.ts` (history-confirm), `url-preserve.test.ts`. Full `npm test` + `tsc` green before merge.

## 11. Rollout

Spec → plan (`writing-plans`) → implement A-sections 2/3 first (reliability), then 4/5/6, then docs 1/7/8. Commit per section with `trace()` evidence.
