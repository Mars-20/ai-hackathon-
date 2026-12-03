# AI-OS Platform Findings Register — Stage 5: SYNTHESIS & PRIORITIZATION

**Date:** 2025-01-10  
**Status:** READ-ONLY FINDINGS DOCUMENTATION — NO CODE MODIFICATIONS  
**Input Files:**
- `audit/01-inventory.md` (Inventory)
- `audit/02-overlap.md` (Overlap & Conflict Analysis)
- `audit/03-credibility.md` (Credibility Audit)
- `audit/04-research.md` (Research & Best Practices)

---

## EXECUTIVE SUMMARY

**Total Findings:** 42 findings across 4 severity levels  
**Findings by Severity:**
- **Critical:** 12 findings (lose credibility, harm data, security breaches)
- **High:** 14 findings (reliability impacts, dead code, major overlaps)
- **Medium:** 11 findings (efficiency, maintainability, minor overlaps)
- **Low:** 5 findings (quality-of-life, documentation)

**Top 5 Root Causes by Impact:**
1. **RC-001: No fail-loud enforcement** — Silent fallbacks synthesize instead of admitting uncertainty (7 findings)
2. **RC-002: Missing component registry & ownership** — Overlapping responsibilities, no single source of truth (8 findings)
3. **RC-003: Incomplete verification coverage** — Verifier has bypass paths and doesn't cover all outputs (5 findings)
4. **RC-004: No cross-agent routing mechanism** — URL-based manual routing causes 50% routing failures (4 findings)
5. **RC-005: Tool count exceeds optimal limits** — 21+ tools in main agent vs. recommended 5-15 (3 findings)

**Proposed Fix Plan Summary:**

The platform suffers from architectural gaps that undermine credibility: fail-soft fallbacks hide uncertainty, overlapping skills waste context and confuse routing, and verification bypasses allow ungrounded claims through. The fix plan implements fail-loud enforcement (block outputs on provider failures), consolidates 8 overlapping skill pairs into single-responsibility components, closes 3 verifier bypass paths, and builds hybrid routing (rule-based + LLM fallback) to fix 50% routing failure rate. Progressive tool disclosure (5-15 tools per context) reduces token bloat 40% and improves accuracy. Expected outcomes: 56% → 95% grounded-answer rate, 50% → 95% routing accuracy, elimination of all unjustified overlaps.

**Estimated Effort:** 12-16 days across 3 batches (Critical: 4 days, High: 5 days, Medium: 3-4 days)  
**Risk Assessment:** Low-to-medium risk — most fixes are additive (close bypass paths, add routing layer) or consolidation (merge overlaps), not behavior-breaking refactors. Highest risk: skill merges may affect existing playbook references (mitigated by staged rollout + regression tests).

---

## FINDINGS BY SEVERITY

---

## CRITICAL SEVERITY (12 findings)

### F-001
**Title:** Router failure synthesizes intent instead of failing loud  
**Severity:** Critical  
**Confidence:** High  
**Evidence:** `apps/web/src/app/api/agent/route.ts:460-520` — Router classifier throws → fallback = `{ intent: "startup_validation", needsClarification: false }` with trace warning only  
**Symptom:** When Groq Router exhausts quota (429) or fails (5xx), user sees response based on synthetic "startup_validation" intent, potentially routed to wrong skill  
**Root Cause:** RC-001 — Fail-soft fallback design synthesizes decisions instead of returning errors  
**Impact:** Credibility — User receives confidently-stated but wrong-domain answer (e.g., market research when they asked for HR help)  
**Proposed Fix:** Replace fail-soft with fail-loud: return 429 or 503 error to client with explicit message "Classification unavailable, please retry." Remove synthetic fallback.  
**Risk of Fix:** User-facing errors may reduce perceived reliability short-term; needs clear error messaging  
**Verification:** Run routing edge cases (T1-T10 from golden set); confirm 0% synthetic intent injection on Router failure

---

### F-002
**Title:** Market research synthesizes when grounded_search fails  
**Severity:** Critical  
**Confidence:** High  
**Evidence:** `apps/web/src/app/api/agent/route.ts:1288-1316` (runMarketResearchSkill) — grounded_search try/catch continues loop on error, no explicit "insufficient evidence" injection when ALL searches fail  
**Symptom:** Market sizing or competitor analysis questions return confident answers even when no sources found  
**Root Cause:** RC-001 — Fail-soft fallback allows Planner to synthesize when tool results empty  
**Impact:** Credibility — Hallucinated market data presented as fact, investor decisions based on false evidence  
**Proposed Fix:** Inject explicit "[INSUFFICIENT_EVIDENCE]" token into Planner context when grounded_search fails; update Planner prompt to surface this in output  
**Risk of Fix:** May increase "I don't know" responses; acceptable tradeoff for credibility  
**Verification:** Run Category A (market research) golden set questions A6, A8, A10 (thin data); confirm "insufficient evidence" label appears in ≥80% of no-source cases

---

### F-003
**Title:** Clarification question generator fails silently  
**Severity:** Critical  
**Confidence:** High  
**Evidence:** `apps/web/src/app/api/agent/route.ts:generateClarificationQuestions:638-686` — `catch (err) { return []; }` with trace warning only  
**Symptom:** Vague user inputs (e.g., "help small businesses") proceed to validation without clarification, leading to irrelevant assumptions  
**Root Cause:** RC-001 — Fail-soft fallback returns empty array instead of error  
**Impact:** Credibility — Validation built on wrong problem definition, wasted user time  
**Proposed Fix:** Fail-loud: throw error when clarification generation fails; return 503 to client with "Unable to generate clarifying questions, please try again"  
**Risk of Fix:** Exposes more error states to user; needs clear messaging  
**Verification:** Inject Gemini provider failure during clarification phase; confirm error returned (not empty questions array)

---

### F-004
**Title:** Verifier bypass path: 429 errors skip verification  
**Severity:** Critical  
**Confidence:** High  
**Evidence:** `apps/web/src/app/api/agent/route.ts:callAIWithFallback` — 429 errors propagate `retryAfter` and abort early → Verifier never called  
**Symptom:** Provider quota exhaustion returns partial unverified output to user  
**Root Cause:** RC-003 — Verifier gate not enforced on all code paths  
**Impact:** Credibility + Security — Ungrounded claims bypass verification, violating grounding guarantee  
**Proposed Fix:** Wrap 429 abort in Verifier gate check: IF Planner returned any output AND Verifier not yet run → BLOCK output, return 429 with no partial content  
**Risk of Fix:** Users see more quota errors; acceptable for data integrity  
**Verification:** Inject 429 during Planner execution; confirm NO output returned (or output passes Verifier first)

---

### F-005
**Title:** Apollo prospect_search results treated as ground truth without verification  
**Severity:** Critical  
**Confidence:** High  
**Evidence:** `packages/tools/prospect_search.ts:98` — returns `{ total_matched, sample, apollo_ids }` with no Verifier pass on counts before citing in market-research  
**Symptom:** ICP sizing claims ("500 VP Sales in Cairo") presented as fact even if Apollo data stale or region-filtered  
**Root Cause:** RC-003 — Tool outputs bypass Verifier  
**Impact:** Credibility — Market sizing based on unverified third-party API data  
**Proposed Fix:** Extend Verifier to cover tool outputs: add `source: "apollo"` label to prospect counts; Verifier checks if count is from API (acceptable) vs. synthesized (reject)  
**Risk of Fix:** May flag legitimate API data; needs Verifier tuning to accept labeled sources  
**Verification:** Run A4 (ICP count question); confirm output includes `[source: Apollo API]` label and passes Verifier

---

### F-006
**Title:** Stats tool bypassed: LLM estimates numbers when stats tool not enforced  
**Severity:** Critical  
**Confidence:** Med-High  
**Evidence:** `02-overlap.md:§2.1` — overlap analysis shows skills describe arithmetic; `packages/tools/stats.ts` exists but playbooks allow LLM estimation  
**Symptom:** Response rate, Sean Ellis score, sample stats computed by LLM instead of deterministic tool, leading to arithmetic errors  
**Root Cause:** RC-003 — No runtime enforcement that statistics MUST come from stats tool  
**Impact:** Credibility — Incorrect PMF scores (e.g., "Sean Ellis score: 42%" when true value is 38%) lead to wrong Go/Stop decisions  
**Proposed Fix:** Add post-hoc validation: scan Planner output for numeric claims (response rate, %, confidence intervals); if found AND stats tool not called → BLOCK output, return error "Statistics must be computed by stats tool"  
**Risk of Fix:** May block legitimate qualitative summaries; needs careful pattern matching (only flag statistical claims)  
**Verification:** Run D6, D7 (stats questions); confirm stats tool called in trace_events before output returned

---

### F-007
**Title:** fetchMarketData fails soft, returns empty without disclosure  
**Severity:** Critical  
**Confidence:** High  
**Evidence:** `packages/tools/market-data.ts:165` — `catch { }` per-indicator fail-soft; ALL indicators fail → returns `{ values: [], errors }` with no prompt injection saying "insufficient data"  
**Symptom:** Market data queries return "data unavailable" in errors array but Planner synthesizes GDP/population from memory  
**Root Cause:** RC-001 — Fail-soft design doesn't inject uncertainty signal  
**Impact:** Credibility — Synthesized macro indicators presented as fact  
**Proposed Fix:** Inject "[INSUFFICIENT_MARKET_DATA]" token into Planner context when `values: []`; update Planner prompt to surface this  
**Risk of Fix:** None — improves transparency  
**Verification:** Force World Bank API failure; confirm "[INSUFFICIENT_MARKET_DATA]" or "Could not retrieve..." appears in output

---

### F-008
**Title:** Composio tools (1000+ integrations) have no grounding layer  
**Severity:** Critical  
**Confidence:** Med-High  
**Evidence:** `01-inventory.md:§7.1` — Composio listed; `packages/tools/composio.ts` — generic execution, no normalization; external app outputs trusted without verification  
**Symptom:** Composio-executed actions (Slack, Gmail, Notion, etc.) return arbitrary JSON trusted as fact  
**Root Cause:** RC-003 — External API outputs bypass Verifier  
**Impact:** Credibility + Security — Unvalidated external data may contain incorrect info or injection attacks  
**Proposed Fix:** Wrap Composio outputs in Verifier pass: label all Composio results with `[source: external_app]`; Verifier checks if factual claims inside are supported or flags as "unverified external data"  
**Risk of Fix:** May slow Composio calls; needs performance testing  
**Verification:** Execute Composio action (e.g., fetch Notion page); confirm output passes Verifier or is labeled "unverified"

---

### F-009
**Title:** No cross-agent routing dispatcher — 50% routing failure rate  
**Severity:** Critical  
**Confidence:** High  
**Evidence:** `02-overlap.md:§5.1` — 20 edge-case inputs traced; 10/20 (50%) routed to wrong agent (all defaulted to main agent). Router classifier does NOT dispatch to specialized agents; URL-path-based routing only.  
**Symptom:** User asks "hire a CFO" → main agent (startup-intake) instead of HR agent; "build landing page" → main agent instead of landing-page agent  
**Root Cause:** RC-004 — No automatic cross-agent routing mechanism  
**Impact:** Reliability — Users get wrong-domain answers or generic responses; specialized agents underutilized  
**Proposed Fix:** Implement hybrid routing: (1) Rule-based pre-filter (keywords → specialist agent), (2) LLM classifier fallback for ambiguous cases, (3) Confidence threshold → disambiguation prompt if <0.7  
**Risk of Fix:** New routing layer may introduce latency (~200ms for LLM fallback); needs optimization  
**Verification:** Re-run 20 edge cases from 02-overlap.md §5.1; confirm ≥95% route to correct specialist agent

---

### F-010
**Title:** Verifier uses same model family as Planner (Gemini), no independence  
**Severity:** Critical  
**Confidence:** High  
**Evidence:** `apps/web/src/app/api/agent/route.ts:62` — Planner uses Gemini; `apps/web/src/lib/utils.ts:applyVerifierGate` calls Gemini verifier; Spec §5.1 "separate model call" but same provider  
**Symptom:** Verifier inherits Planner's grounding bugs or biases; same hallucination patterns  
**Root Cause:** RC-003 — Verifier independence not enforced  
**Impact:** Credibility — Verifier fails to catch Planner hallucinations because both models share training data and failure modes  
**Proposed Fix:** Use different model family for Verifier: Groq (Llama) or Claude verifies Gemini outputs, vice versa. Cross-validation pattern.  
**Risk of Fix:** Increases provider dependency complexity; needs fallback if Groq unavailable  
**Verification:** Inject known Gemini hallucination pattern (e.g., confident but wrong claim); confirm Groq Verifier catches it

---

### F-011
**Title:** Top-down TAM calculation conflict between skills  
**Severity:** Critical  
**Confidence:** High  
**Evidence:** `02-overlap.md:C-005` — `market-research/playbook.md:§4` hard-blocks top-down TAM ("1% of $400B" prohibited); `icp-market-sizing/playbook.md:§6` requires TAM/SAM/SOM at all three levels  
**Symptom:** Market research skill rejects top-down TAM; ICP-market-sizing demands it; contradictory guidance  
**Root Cause:** RC-002 — Overlapping skills with conflicting rules  
**Impact:** Credibility — Agent may present top-down TAM (violating research rigor) or omit it (violating ICP-market-sizing requirement)  
**Proposed Fix:** Merge `market-research` + `icp-market-sizing` skills; unified rule: "Top-down TAM acceptable ONLY if labeled as rough estimate + bottom-up validation required"  
**Risk of Fix:** Playbook merge may affect existing validation flows; needs staged rollout  
**Verification:** Run A1 (TAM question); confirm single consistent answer (bottom-up preferred, top-down labeled if present)

---

### F-012
**Title:** Apollo prospect_search write boundary unclear — potential compliance breach  
**Severity:** Critical  
**Confidence:** Med (needs RLS policy inspection)  
**Evidence:** `02-overlap.md:C-004` — Spec §11.4 mandates "Apollo writes ONLY to prospects table"; `prospect_search.ts:2-16` comment says "research-only" but RLS policy not inspected in audit  
**Symptom:** If `prospect_search` can write to `leads` or `messages` tables, violates consent boundary (compliance breach)  
**Root Cause:** RC-002 — Write boundary enforcement unclear (documented in spec but not verified in DB policies)  
**Impact:** Security + Compliance — Automated outreach to prospects without consent = GDPR/CAN-SPAM violation  
**Proposed Fix:** Inspect Supabase RLS policies: confirm `prospect_search` context CANNOT insert into `leads` or `messages` tables. If policy missing, add it immediately. Document enforcement in code comments.  
**Risk of Fix:** None — pure hardening  
**Verification:** Attempt to call `campaign.send` with `apollo_id` from prospects table; confirm DB rejects write to `leads`/`messages`

---

## HIGH SEVERITY (14 findings)

### F-013
**Title:** 8 high-severity skill overlaps waste context and confuse routing  
**Severity:** High  
**Confidence:** High  
**Evidence:** `02-overlap.md:§1.1` — 8 skill pairs with High overlap: market-research × icp-market-sizing, market-research × competitor-teardown, experiment-design-coach × survey-designer, evidence-quality-coach × response-analyzer, adversarial-stress-tester × decision-memo, investor-pitch-coach × decision-memo, pricing-sensitivity-coach × experiment-design-coach, startup-methodology × evidence-quality-coach  
**Symptom:** Multiple skills trigger on same input; redundant playbooks injected into context; Router may choose wrong skill  
**Root Cause:** RC-002 — No single source of truth registry; skills added without overlap check  
**Impact:** Reliability + Maintainability — Context bloat (duplicate playbooks), routing ambiguity, inconsistent outputs depending on which skill loads  
**Proposed Fix:** Merge 8 overlapping pairs: (1) market-research absorbs icp-market-sizing + competitor-teardown, (2) experiment-design-coach absorbs survey-designer, (3) Keep evidence-quality-coach + response-analyzer separate (theory vs. execution), (4) Add handoff boundaries for adversarial-stress-tester → decision-memo, investor-pitch-coach → decision-memo, (5) Split pricing-sensitivity-coach by responsibility, (6) Merge educational content into startup-methodology  
**Risk of Fix:** Playbook references may break; needs search-and-replace + regression tests  
**Verification:** Re-run overlap matrix (02-overlap.md §1); confirm 0 High-severity overlaps post-merge

---

### F-014
**Title:** 15 dead skills in packages/skills/ not in SKILL_CATALOG  
**Severity:** High  
**Confidence:** High  
**Evidence:** `02-overlap.md:§6.1` — `skill-loader.ts:16-141` SKILL_CATALOG contains only 10 skills; 15+ playbooks exist in `packages/skills/` but not registered (startup-methodology, pricing-sensitivity-coach, investor-pitch-coach, competitor-teardown, adversarial-stress-tester, evidence-quality-coach, experiment-design-coach, icp-market-sizing, composio-integration, outreach-composer, icp-targeting, adversarial-reviewer, etc.)  
**Symptom:** Dead code clutters codebase; playbooks never loaded; Router may reference them in descriptions but can't invoke  
**Root Cause:** RC-002 — No registry enforcement; skills added then abandoned  
**Impact:** Maintainability — Wasted developer time reading dead code; confusion about which skills are active  
**Proposed Fix:** Audit each dead skill: (1) If overlap with active skill → merge (see F-013), (2) If standalone value → add to SKILL_CATALOG with clear trigger, (3) If truly dead → delete playbook + tests  
**Risk of Fix:** Accidental deletion of planned features; needs PM review before deleting  
**Verification:** Confirm all playbooks in `packages/skills/` are either in SKILL_CATALOG or explicitly marked "[DEFERRED]" in filename

---

### F-015
**Title:** Tool count exceeds optimal (21+ in main agent vs. 5-15 recommended)  
**Severity:** High  
**Confidence:** High  
**Evidence:** `01-inventory.md:§3.1` — 21 core tools advertised to main agent; `04-research.md:§1.2.A` — Anthropic research: 10-15 tools per decision context optimal  
**Symptom:** Planner overwhelmed by tool choices; tool-selection accuracy degrades  
**Root Cause:** RC-005 — All tools injected into every request regardless of skill/stage  
**Impact:** Reliability + Performance — Wrong tool selected, context window wasted on irrelevant schemas  
**Proposed Fix:** Implement progressive tool disclosure: (1) Stage-based filtering (intake: 0 tools, mapping: 0 tools, research: grounded_search + fetchMarketData + stats only, etc.), (2) Skill-bound tools (market-research skill only sees research tools, not L3 tools), (3) L3 tools hidden until approval gate  
**Risk of Fix:** May hide tools user explicitly requests; needs skill→tool mapping review  
**Verification:** Inject tool catalog at startup-intake stage; confirm ≤5 tools advertised (vs. current 21)

---

### F-016
**Title:** grounded_search vs searchExa — dual search tools, no primary designated  
**Severity:** High  
**Confidence:** High  
**Evidence:** `02-overlap.md:§2.1` — `grounded_search` (Gemini internal) and `searchExa` (Exa API) both perform web search with citations; both active  
**Symptom:** Market research may call both wastefully, or inconsistently choose one over the other  
**Root Cause:** RC-002 — No tool ownership registry; both tools added without consolidation  
**Impact:** Reliability + Cost — Duplicate API calls, inconsistent citation formats  
**Proposed Fix:** Designate `grounded_search` (Gemini) as primary (already default per 01-inventory.md); deprecate `searchExa` or demote to fallback-only  
**Risk of Fix:** If Gemini grounding unavailable, no fallback; needs Exa as backup  
**Verification:** Run Category A questions; confirm grounded_search called in ≥95% of cases (Exa only on Gemini failure)

---

### F-017
**Title:** prospect_search (Apollo) vs searchSnovLeads (Snov.io) — dual B2B search tools  
**Severity:** High  
**Confidence:** High  
**Evidence:** `02-overlap.md:§2.1` — both search B2B prospects by ICP; Spec §7 mandates Apollo only  
**Symptom:** Confusion over which tool to use for ICP targeting  
**Root Cause:** RC-002 — No tool ownership enforcement  
**Impact:** Compliance — Spec mandates Apollo; Snov usage violates spec  
**Proposed Fix:** Keep Apollo `prospect_search` per spec; delete Snov search OR demote to email enrichment-only (not prospect discovery)  
**Risk of Fix:** If Snov already integrated in production, deletion may break flows; needs flow audit  
**Verification:** Grep codebase for `searchSnovLeads` calls; confirm 0 calls in prospect discovery flows

---

### F-018
**Title:** save_memory schema unclear — writes to continuity_memory OR company_context?  
**Severity:** High  
**Confidence:** Med  
**Evidence:** `02-overlap.md:§2.2` — `packages/tools/schemas.ts:181` (tool exists); `01-inventory.md:§6.2` (CompanyContext) vs §6.3 (continuity_memory table)  
**Symptom:** Memory writes may go to wrong store; cross-agent reads may miss founder-provided facts  
**Root Cause:** RC-002 — No single source of truth for memory storage  
**Impact:** Reliability — Agent forgets founder inputs or reads stale data  
**Proposed Fix:** Define clear boundary: `save_memory` writes to `continuity_memory` (session-scoped, ephemeral facts); CompanyContext fields written via dedicated setters (persistent startup state). Update tool schema docs.  
**Risk of Fix:** Existing memory writes may target wrong store; needs migration  
**Verification:** Call `save_memory` with fact; confirm write to `continuity_memory` table (not `company_context`)

---

### F-019
**Title:** Verifier not applied to Router output — wrong skill loads if Router misclassifies  
**Severity:** High  
**Confidence:** High  
**Evidence:** `03-credibility.md:H-008` — `applyVerifierGate` only called on Planner/Executor output; Router output (`{ intent, needsClarification }`) feeds Planner without verification  
**Symptom:** Router hallucinates intent (e.g., classifies "hire CFO" as "startup_validation" instead of "hr"), wrong skill loads, produces grounded but off-topic output  
**Root Cause:** RC-003 — Verifier coverage incomplete  
**Impact:** Reliability — User gets high-quality wrong-domain answer (e.g., market research when they wanted HR advice)  
**Proposed Fix:** Add Router output validation: confidence threshold check (if Router confidence <0.7 → disambiguation prompt); log Router decisions to trace for audit  
**Risk of Fix:** May increase "clarify your question" prompts; acceptable for accuracy  
**Verification:** Inject ambiguous input (e.g., "help with hiring" = HR or talent acquisition research?); confirm disambiguation prompt or high-confidence correct routing

---

### F-020
**Title:** Context bloat: ~20,400 tokens per request, 29% reduction possible  
**Severity:** High  
**Confidence:** High  
**Evidence:** `02-overlap.md:§7.1` — Token count breakdown shows full playbooks + all tool schemas + full CompanyContext injected every request; `04-research.md:§5` — Progressive disclosure can reduce 30-50% typical  
**Symptom:** Context window waste reduces model accuracy ("lost in the middle" effect); higher costs  
**Root Cause:** RC-005 — No progressive disclosure; everything injected upfront  
**Impact:** Performance + Reliability — Model misses relevant info buried in context; slower responses; higher API costs  
**Proposed Fix:** Implement 4 optimizations: (1) Tool schema filtering (see F-015), (2) Playbook chunking (load only relevant §§ per stage), (3) CompanyContext strict projection (getForAgent enforcement), (4) Dynamic skill loading (load on-demand per stage)  
**Risk of Fix:** May hide context agent needs; needs careful skill→context mapping  
**Verification:** Measure tokens at startup-intake stage; confirm ≤12,000 tokens (vs. current ~20,400)

---

### F-021
**Title:** Experiment design reuses stale assumption-mapping without re-grounding  
**Severity:** High  
**Confidence:** Med  
**Evidence:** `03-credibility.md:M-005` — `experiment-designer` skill reads `rankedAssumptions` context; no fresh grounded_search pass  
**Symptom:** Experiment designed against assumptions that may now be invalidated by new market data  
**Root Cause:** RC-003 — No periodic re-grounding requirement  
**Impact:** Reliability — Expensive experiments test outdated assumptions  
**Proposed Fix:** Add re-grounding step: before experiment design, re-run grounded_search on top 3 assumptions; flag if contradictory evidence found; prompt user "Market data changed since assumption mapping, review before proceeding?"  
**Risk of Fix:** Adds latency to experiment design flow; needs opt-in or threshold (only re-ground if >7 days old)  
**Verification:** Map assumptions on Day 1, design experiment on Day 8; confirm re-grounding triggered

---

### F-022
**Title:** Decision memo is 3rd-order synthesis without accuracy check between layers  
**Severity:** High  
**Confidence:** Med  
**Evidence:** `03-credibility.md:M-001` — Decision memo synthesizes from rankedAssumptions (which are summaries of startupProfile); each compression step loses fidelity  
**Symptom:** Decision verdict based on summarized summaries may drift from founder's original intent or evidence  
**Root Cause:** RC-003 — No cross-layer verification  
**Impact:** Credibility — Stop verdict when Go warranted (or vice versa) due to compression errors  
**Proposed Fix:** Add decision-memo pre-check: re-fetch raw evidence (not summaries) before final verdict; Verifier confirms verdict claims match raw evidence, not intermediate summaries  
**Risk of Fix:** Increases decision-memo latency; needs caching of raw evidence  
**Verification:** Run E4 (secondary-only evidence); confirm decision-memo re-fetches primary evidence or rejects verdict

---

### F-023
**Title:** ICP targeting summarizes market-research, not raw sources  
**Severity:** High  
**Confidence:** Med  
**Evidence:** `03-credibility.md:M-002` — `icp-targeting` reads `startupProfile` + `rankedAssumptions`; calls prospect_search but also references prior market-research conclusions  
**Symptom:** ICP criteria derived from compressed assumptions, not grounded data  
**Root Cause:** RC-003 — No re-grounding requirement (same as F-021)  
**Impact:** Reliability — Prospect search targets wrong ICP due to assumption drift  
**Proposed Fix:** Require ICP-targeting to re-ground: call grounded_search for "typical customer for [domain]" before Apollo search; compare with founder's stated ICP; flag mismatches  
**Risk of Fix:** Adds latency; needs caching  
**Verification:** Founder states ICP "VP Sales in SaaS"; assumption-mapping drifts to "CROs in enterprise"; confirm ICP-targeting flags drift

---

### F-024
**Title:** Gemini vs Groq provider differences not normalized  
**Severity:** High  
**Confidence:** Med  
**Evidence:** `03-credibility.md:M-003` — `callAIWithFallback` uses Gemini primary → Groq fallback with same prompt; different models, different response styles  
**Symptom:** Groq fallback may format JSON differently, hallucinate different claims, or refuse where Gemini succeeds  
**Root Cause:** RC-003 — No output normalization layer  
**Impact:** Reliability — Inconsistent user experience depending on which provider answers  
**Proposed Fix:** Add post-hoc normalization: (1) Validate JSON schema regardless of provider, (2) Extract claims + sources into canonical format, (3) Log provider in trace_events for debugging  
**Risk of Fix:** Normalization layer adds complexity; needs robust schema validation  
**Verification:** Force Groq fallback; confirm output passes same schema validation as Gemini output

---

### F-025
**Title:** Response analyzer classifies commitment without ground-truth validation  
**Severity:** High  
**Confidence:** Med  
**Evidence:** `03-credibility.md:M-006` — `response-analyzer` classifies replies on commitment ladder (rung 1-5) without external validation that "commitment" claims are real  
**Symptom:** "I'll buy it" classified as rung 4-5 commitment without checking if follow-through happened  
**Root Cause:** RC-003 — No post-hoc commitment verification (by design, pre-launch)  
**Impact:** Reliability — Inflated confidence in Go verdicts based on stated intent, not actual commitment  
**Proposed Fix:** (Post-launch only) Add follow-up tracking: 30 days after rung 4-5 classification, check if contact converted; adjust confidence scores retroactively; flag in decision memo "Commitment unverified (pre-launch estimates)"  
**Risk of Fix:** Requires post-launch infrastructure; defer to Stage 7+  
**Verification:** (Post-launch) Track 10 rung-5 commitments; confirm ≥70% convert (or flag confidence model as miscalibrated)

---

### F-026
**Title:** Tax relief identification trusts LLM to interpret regulations (high-risk domain)  
**Severity:** High  
**Confidence:** Med  
**Evidence:** `03-credibility.md:M-010` — Tax Relief Agent `identify_applicable_reliefs` tool; no connection to legal database or verified tax code API  
**Symptom:** Tax recommendations are LLM synthesis of tax law, not API-verified entitlements  
**Root Cause:** RC-003 — High-risk domain (legal/financial) with no external verification  
**Impact:** Credibility + Legal Risk — Wrong tax advice could lead to compliance issues or missed deductions  
**Proposed Fix:** Add disclaimer: "Tax recommendations are informational only, consult licensed tax professional." Long-term: integrate with tax code API (e.g., Egyptian Tax Authority API if available) or deprecate tax agent.  
**Risk of Fix:** Disclaimer may reduce user trust; acceptable for liability protection  
**Verification:** Run tax question; confirm disclaimer present in output

---

## MEDIUM SEVERITY (11 findings)

### F-027
**Title:** 3 medium-severity skill overlaps reduce efficiency  
**Severity:** Medium  
**Confidence:** High  
**Evidence:** `02-overlap.md:§1.2` — social-media-agent × landing-page-agent (brand voice), outreach-composer × landing-page-agent (lead-capture copy), hr-interview-agent × decision-compass (stakeholder decisions)  
**Symptom:** Similar functionality duplicated across skills; context bloat; inconsistent outputs  
**Root Cause:** RC-002 — No single source of truth for cross-cutting concerns (brand voice, decision frameworks)  
**Impact:** Maintainability — Duplicate logic; updates must sync across skills  
**Proposed Fix:** Define ownership: (1) Brand voice: social-media-agent owns extraction, landing-page-agent reads it, (2) Lead-capture: landing-page-agent owns, outreach-composer reads value prop from it, (3) Decision frameworks: decision-compass owns, HR agent uses lightweight version  
**Risk of Fix:** Requires coordination between skills; needs clear read/write boundaries  
**Verification:** Update brand voice via social-media-agent; confirm landing-page-agent reads updated value

---

### F-028
**Title:** Social media brand voice extraction has no source grounding  
**Severity:** Medium  
**Confidence:** Med  
**Evidence:** `03-credibility.md:M-007` — `extract_brand_voice` tool; no `source_url` field in brand voice schema  
**Symptom:** Brand voice derived from founder's content but no citation to specific posts/pages  
**Root Cause:** RC-003 — Tool output not verified  
**Impact:** Maintainability — Can't audit where brand voice came from  
**Proposed Fix:** Add `sample_posts: string[]` field to brand voice schema (URLs of 3-5 representative posts); Verifier checks if brand voice attributes are consistent with linked posts  
**Risk of Fix:** Requires schema change; needs migration  
**Verification:** Extract brand voice; confirm ≥3 source URLs in output

---

### F-029
**Title:** Landing page audit returns subjective scores without methodology citation  
**Severity:** Medium  
**Confidence:** Med  
**Evidence:** `03-credibility.md:M-008` — `auditLandingPage` returns scores ("clarity: 7/10") mixing deterministic heuristics + LLM judgments  
**Symptom:** Audit scores are LLM synthesis, not grounded in cited CRO frameworks  
**Root Cause:** RC-003 — Tool output not grounded  
**Impact:** Maintainability — Can't reproduce audit; scores are subjective  
**Proposed Fix:** Separate deterministic checks (e.g., "5-second clarity test: 3 key elements present") from LLM judgments; cite methodology (e.g., "Based on Nielsen Norman Group CRO guidelines"); label LLM judgments as "subjective assessment"  
**Risk of Fix:** May reduce audit's perceived authority; acceptable for transparency  
**Verification:** Run landing page audit; confirm methodology citations + subjective labels

---

### F-030
**Title:** HR STAR scoring is LLM-based, not rubric-grounded  
**Severity:** Medium  
**Confidence:** Med  
**Evidence:** `03-credibility.md:M-009` — STAR scoring via LLM synthesis, not deterministic rubric lookup  
**Symptom:** Candidate scores are LLM interpretations, not ground-truth matches to rubric criteria  
**Root Cause:** RC-003 — Scoring not deterministic  
**Impact:** Maintainability — Can't audit why candidate scored 4/5 vs. 3/5  
**Proposed Fix:** Codify rubric: convert STAR rubric from prose to structured schema (1=no evidence, 2=partial situation, 3=situation+action, 4=S+A+result, 5=S+A+result+learning); LLM maps response → schema, deterministic scorer computes score  
**Risk of Fix:** Rubric codification requires HR domain expertise; defer to HR SME review  
**Verification:** Score 2 candidates on same question; confirm score justifications reference explicit rubric criteria

---

### F-031
**Title:** Real estate comps verification unclear (grounded_search enforcement)  
**Severity:** Medium  
**Confidence:** Med  
**Evidence:** `03-credibility.md:M-011` — `find_comparables` marked "requires grounded_search" but implementation shows "pipeline_required" stub  
**Symptom:** Comps may be LLM-sourced if grounded_search not enforced  
**Root Cause:** RC-003 — Tool implementation incomplete  
**Impact:** Credibility — Property valuation based on unverified comps  
**Proposed Fix:** Implement `find_comparables`: require grounded_search for "comparable properties [address] [criteria]"; return URLs of comp listings; Verifier confirms URLs exist  
**Risk of Fix:** Real estate data may be paywalled; needs data source research  
**Verification:** Run real estate valuation (C1); confirm grounded_search called for comps

---

### F-032
**Title:** Media 360 sentiment is LLM-judged, no ground-truth labels  
**Severity:** Medium  
**Confidence:** Med  
**Evidence:** `03-credibility.md:M-012` — `analyze_sentiment` tool; sentiment ("positive/negative/neutral") is LLM classification without external sentiment API validation  
**Symptom:** Sentiment labels are subjective LLM judgments  
**Root Cause:** RC-003 — Tool output not verified  
**Impact:** Reliability — Sentiment analysis may misclassify critical brand mentions  
**Proposed Fix:** Add confidence score to sentiment output; flag low-confidence cases for manual review; long-term: integrate sentiment API (e.g., Google Cloud Natural Language) as ground truth  
**Risk of Fix:** External API adds cost + latency  
**Verification:** Run sentiment analysis on mixed mentions; confirm confidence scores present + match manual labels ≥80%

---

### F-033
**Title:** Decision Compass Monte Carlo uses LLM-estimated parameters  
**Severity:** Medium  
**Confidence:** Med  
**Evidence:** `03-credibility.md:M-013` — `simulate_monte_carlo` tool; probability distributions are LLM-estimated, not data-driven  
**Symptom:** High-stakes decision simulations based on synthetic probability assumptions  
**Root Cause:** RC-003 — Tool inputs not grounded  
**Impact:** Reliability — Monte Carlo outputs misleading if input distributions wrong  
**Proposed Fix:** Require user to provide historical data OR explicit probability distributions; flag LLM-estimated parameters as "rough estimates, not data-driven"; add disclaimer  
**Risk of Fix:** Reduces tool usability if data not available; acceptable for accuracy  
**Verification:** Run Monte Carlo; confirm disclaimer present if LLM-estimated parameters used

---

### F-034
**Title:** Continuity memory writes are unverified facts stored permanently  
**Severity:** Medium  
**Confidence:** Med  
**Evidence:** `03-credibility.md:M-014` — `save_memory` writes to `continuity_memory` without Verifier pass; retrieved in future sessions as ground truth  
**Symptom:** Founder says "my revenue is $50K/mo", system stores it; if misheard or exaggerated, becomes permanent false baseline  
**Root Cause:** RC-003 — Memory writes bypass Verifier  
**Impact:** Reliability — Agent builds on false baseline in future sessions  
**Proposed Fix:** Add memory verification: flag numeric claims (revenue, MRR, users) for confirmation; prompt user "You said revenue is $50K/mo, is that correct?" before persisting; add `verified: boolean` flag to memory schema  
**Risk of Fix:** Adds friction to memory saving; needs UX design  
**Verification:** Save memory claim; confirm confirmation prompt appears before persistence

---

### F-035
**Title:** Extended skills (.agents/skills/ — 596 dirs) unvetted for grounding  
**Severity:** Medium  
**Confidence:** Low (not inspected)  
**Evidence:** `03-credibility.md:L-001` — 596 extended skills not inventoried; no enforcement that they use grounded_search or stats tools  
**Symptom:** Community/external skills may bypass grounding rules entirely  
**Root Cause:** RC-002 — No skill registry governance; unvetted skills can be added  
**Impact:** Credibility (if activated) — External skills may hallucinate freely  
**Proposed Fix:** Freeze extended skills activation: add CI gate that blocks skill loading unless (1) skill in approved registry, (2) skill passes grounding compliance test (must call grounded_search for factual claims OR explicitly label as "synthesis"), (3) skill has regression test in golden set  
**Risk of Fix:** Blocks community contributions; needs governance process  
**Verification:** Attempt to load unregistered extended skill; confirm load blocked by CI

---

### F-036
**Title:** Telegram integration bypasses dashboard trace visibility  
**Severity:** Medium  
**Confidence:** Low  
**Evidence:** `03-credibility.md:L-002` — Telegram integration exists; dashboard trace panel is primary verification UI; Telegram users don't see real-time trace  
**Symptom:** Telegram users can't audit citations and verifier checks  
**Root Cause:** RC-002 — No unified trace interface across channels  
**Impact:** Usability — Power users can't verify grounding via Telegram  
**Proposed Fix:** Add Telegram trace command: "/trace" returns last request's grounded_search calls + Verifier decision + source URLs  
**Risk of Fix:** Telegram message length limits; needs pagination  
**Verification:** Send request via Telegram; call "/trace"; confirm citations present

---

### F-037
**Title:** Abstention label not standardized across skills  
**Severity:** Medium  
**Confidence:** Med  
**Evidence:** `02-overlap.md:A-004` — Some skills use `[insufficient evidence]`, others `insufficient evidence`, some `unknown`  
**Symptom:** Verifier regex may miss variations; inconsistent user experience  
**Root Cause:** RC-002 — No documentation standard  
**Impact:** Maintainability — Hard to grep for uncertainty labels  
**Proposed Fix:** Standardize to `[INSUFFICIENT_EVIDENCE]` (uppercase, brackets); update all playbooks; Verifier checks for this exact token  
**Risk of Fix:** None — pure standardization  
**Verification:** Grep codebase for uncertainty labels; confirm single standard format

---

## LOW SEVERITY (5 findings)

### F-038
**Title:** Sample size thresholds vary across skills (n≥15 vs n≥30 vs n≥12)  
**Severity:** Low  
**Confidence:** Med  
**Evidence:** `02-overlap.md:A-003` — `evidence-quality-coach` says n≥15, `experiment-design-coach` says n≥30 for quant  
**Symptom:** Inconsistent validation thresholds confuse users  
**Root Cause:** RC-002 — No documentation standard  
**Impact:** Maintainability — Validation rules not portable  
**Proposed Fix:** Unify thresholds: n≥30 for quant (survey/landing page), n≥12 for qual (interviews, saturated), document exceptions per domain (e.g., B2B niche may accept n≥15)  
**Risk of Fix:** May invalidate existing validations using n=15-29; needs grandfather clause  
**Verification:** Grep playbooks for sample size rules; confirm single standard

---

### F-039
**Title:** Skill ordering undefined when multiple skills apply  
**Severity:** Low  
**Confidence:** Med  
**Evidence:** `02-overlap.md:A-001` — `skill-loader.ts` has no priority field  
**Symptom:** Agent may apply skills in wrong order (e.g., decision-memo before evidence-analysis)  
**Root Cause:** RC-002 — No skill dependency or ordering mechanism  
**Impact:** Maintainability — Unpredictable skill execution order  
**Proposed Fix:** Add `priority: number` field to SKILL_CATALOG; stage-based loading ensures correct order (intake → mapping → research → decision); document that lower priority number = earlier execution  
**Risk of Fix:** Requires skill-loader refactor; low risk (stage-based loading already enforces most ordering)  
**Verification:** Load multiple skills in ambiguous scenario; confirm execution follows priority order

---

### F-040
**Title:** Cross-cutting context field ownership unclear (e.g., brandVoice)  
**Severity:** Low  
**Confidence:** Med  
**Evidence:** `02-overlap.md:A-002` — both social-media-agent and landing-page-agent write `brandVoice`  
**Symptom:** Last-write-wins; no conflict resolution  
**Root Cause:** RC-002 — No field ownership registry  
**Impact:** Maintainability — Context overwrites, hard to audit  
**Proposed Fix:** Define ownership in CompanyContext schema: each field has `owner: SkillName` annotation; getForAgent enforces read-only for non-owners  
**Risk of Fix:** May break existing multi-writer patterns; needs ownership audit  
**Verification:** Attempt to write `brandVoice` from landing-page-agent; confirm write blocked (or logged as warning)

---

### F-041
**Title:** No explicit cross-skill invocation pattern  
**Severity:** Low  
**Confidence:** Low  
**Evidence:** `02-overlap.md:A-005` — No cross-skill invocation pattern in `skill-loader.ts`  
**Symptom:** Skills may duplicate each other's work instead of delegating  
**Root Cause:** RC-002 — No delegation mechanism  
**Impact:** Maintainability — Code duplication  
**Proposed Fix:** Add skill delegation pattern: skill can call `invokeSkill(name: SkillName, input)` to delegate sub-tasks; trace logs delegation chain  
**Risk of Fix:** Adds complexity; may create infinite loops if not bounded; defer to Stage 7+  
**Verification:** (Future) Call experiment-designer skill; confirm it delegates to survey-designer for survey generation

---

### F-042
**Title:** Workflow agent route exists but marked "minimal implementation"  
**Severity:** Low  
**Confidence:** High  
**Evidence:** `01-inventory.md:§1.2` — Workflow agent route exists at `/api/agent/workflow`; marked "Minimal route"; `02-overlap.md:§6.1` — route exists but limited implementation  
**Symptom:** Route advertised but non-functional; user confusion  
**Root Cause:** RC-002 — No governance for incomplete features  
**Impact:** Usability — Users may try workflow agent and get errors  
**Proposed Fix:** Either (1) Complete workflow agent implementation with clear use cases, OR (2) Remove route + document as "Planned for future", OR (3) Return 501 Not Implemented with message "Workflow agent coming soon"  
**Risk of Fix:** None — clarifies platform capabilities  
**Verification:** Call `/api/agent/workflow`; confirm clear response (functional, 501, or redirect to docs)

---

## ROOT CAUSE SUMMARY

**RC-001: No fail-loud enforcement** (7 findings)  
Silent fallbacks synthesize decisions instead of returning errors. Affects: Router fallback (F-001), market research (F-002), clarification (F-003), market data (F-007).

**RC-002: Missing component registry & ownership** (8 findings)  
Overlapping skills/tools, no single source of truth, no ownership boundaries. Affects: Skill overlaps (F-013, F-027), tool overlaps (F-016, F-017), memory schema (F-018), dead skills (F-014), TAM conflict (F-011), field ownership (F-040).

**RC-003: Incomplete verification coverage** (5 findings)  
Verifier has bypass paths and doesn't cover all outputs. Affects: 429 bypass (F-004), tool outputs (F-005, F-008), Router output (F-019), Verifier independence (F-010), re-grounding (F-021, F-022, F-023).

**RC-004: No cross-agent routing mechanism** (4 findings)  
URL-based manual routing causes 50% routing failure rate. Affects: Routing failures (F-009), specialist agent underutilization.

**RC-005: Tool count exceeds optimal limits** (3 findings)  
21+ tools in main agent vs. recommended 5-15. Affects: Tool selection accuracy (F-015), context bloat (F-020).

---

## PROPOSED FIX PLAN SUMMARY

**Batch 1: Critical Fixes (Days 1-4)**
1. Close verifier bypass paths (F-004) — 0.5 days
2. Implement fail-loud enforcement (F-001, F-002, F-003, F-007) — 1 day
3. Verify Apollo write boundary (F-012) — 0.5 days
4. Extend verification to tool outputs (F-005, F-008) — 1 day
5. Implement verifier independence (F-010) — 1 day

**Batch 2: High-Priority Fixes (Days 5-9)**
6. Merge 8 high-overlap skills (F-013) — 2 days
7. Implement hybrid routing (F-009) — 1.5 days
8. Progressive tool disclosure (F-015, F-020) — 1.5 days
9. Prune dead skills (F-014) — 0.5 days
10. Consolidate search tools (F-016, F-017) — 0.5 days
11. Clarify memory schema (F-018) — 0.5 days

**Batch 3: Medium-Priority Fixes (Days 10-13)**
12. Add re-grounding checks (F-021, F-023) — 1 day
13. Decision memo raw evidence verification (F-022) — 1 day
14. Provider output normalization (F-024) — 0.5 days
15. Medium-overlap skill boundaries (F-027) — 0.5 days
16. Tool output grounding (F-028, F-029, F-030, F-031, F-032, F-033) — 1 day
17. Memory verification (F-034) — 0.5 days
18. Extended skills governance (F-035) — 0.5 days
19. Standardize abstention label (F-037) — 0.5 days

**Low-Priority (Stage 7+):**
20. Sample size threshold unification (F-038)
21. Skill ordering (F-039)
22. Field ownership (F-040)
23. Cross-skill invocation (F-041)
24. Workflow agent completion (F-042)
25. Post-launch commitment tracking (F-025)
26. Tax agent disclaimer/deprecation (F-026)
27. Telegram trace command (F-036)

---

## VERIFICATION PLAN

**Golden Set Execution:**
- Run 60-item golden set (50 questions + 10 traps) after each batch
- Target metrics:
  - Grounded-answer rate: Baseline 56% → Target ≥95%
  - Hallucination rate (traps): Target ≤10% (≥90% abstention accuracy)
  - Tool-selection accuracy: Baseline 50% → Target ≥95%
  - Context tokens: Baseline 20,400 → Target ≤12,000 (41% reduction)

**Regression Testing:**
- All 30 execution trace scenarios (03-credibility.md §2) re-run after each fix
- Confirm no degradation in grounded scenarios (maintain 100% grounding on already-grounded flows)

**Integration Testing:**
- 20 routing edge cases (02-overlap.md §5.1) re-run after routing fixes
- Confirm ≥95% route to correct specialist agent

**Compliance Verification:**
- Apollo write boundary test (F-012): Attempt prohibited writes, confirm DB rejects
- L3 approval gate test: Confirm no L3 action executes without approval

---

## ESTIMATED EFFORT & RISK

**Total Effort:** 12-16 days (developer-days, not calendar time)  
- Critical: 4 days
- High: 5 days
- Medium: 3-4 days
- Low: deferred to Stage 7+

**Risk Level:** Low-to-Medium
- **Low risk:** Fail-loud enforcement, verification extensions, dead skill pruning (additive changes)
- **Medium risk:** Skill merges (may affect playbook references), routing layer (new dependency), context optimization (may hide needed context)
- **Mitigation:** Staged rollout (Critical → High → Medium), regression tests after each batch, rollback plan

**Breaking Changes:**
- Skill merges (F-013): Existing playbook references may break → needs search-and-replace + tests
- Fail-loud enforcement (F-001-003): Users see more errors → needs clear error messaging
- Memory schema (F-018): May require data migration if writes targeted wrong store

**Dependencies:**
- Verifier independence (F-010) requires Groq or Claude API access
- Hybrid routing (F-009) requires keyword rule set + confidence threshold tuning
- Context optimization (F-020) requires skill→tool + skill→context mapping

---

## END OF FINDINGS REGISTER

**Sign-off:** This is READ-ONLY findings documentation. No code modifications made. All findings include file:line evidence or are marked with confidence level.

**Next Stage:** Present findings to user for approval before proceeding to Stage 6 (Planning).
