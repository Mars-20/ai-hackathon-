# AI-OS Platform Inventory — Stage 1: Complete Component Registry

**Date:** 2025-01-10  
**Status:** READ-ONLY DOCUMENTATION  
**Confidence:** High for identified components; Medium for .agents/skills (596 dirs, sampled)

---

## Executive Summary

The AI-OS platform is a **multi-agent validation and business operations system** built on a Router→Planner→Executor→Verifier runtime pattern. The architecture includes:

- **8 specialized agent routes** (`/api/agent/*`)
- **25+ packaged skills** (`packages/skills/`)
- **596+ community/extended skills** (`.agents/skills/` - large collection, partially inventoried)
- **21 core tools** + **agent-specific tool families** (`packages/tools/`)
- **Main orchestrator:** Defined as HERMAS in spec (Section 5.0), currently DEFERRED — single pack (Validation Copilot) operational, cross-pack delegation not yet implemented
- **Storage:** Supabase Postgres with RLS policies
- **Integrations:** Telegram, Gemini/Groq, Apollo.io, Composio (1000+ app connectors)

---

## 1. AGENTS

### 1.1 Main Orchestrator: HERMAS (DEFERRED)

**File Reference:** `AI_OS_Validation_Copilot_Spec_v2_3.md:Section 5.0`

**Status:** Architecturally specified but NOT IMPLEMENTED. Build decision recorded in spec §5.0:
> "DEFER the full HERMAS loop; DOWNGRADE to the shared-table continuity mechanism now. With exactly one Skill Pack built, a delegation layer has nothing to delegate between."

**Design (when implemented):**
- **Role:** Platform supervisor — single entry point, delegates to skill packs
- **Responsibilities:** 
  1. Delegation (route requests to appropriate skill packs)
  2. Continuity ownership (cross-pack memory via shared DB tables)
  3. Approval-gate ownership (L3 actions surface through HERMAS)
  4. Prioritization (multi-pack result ordering)
  5. Platform health monitoring (Verifier rejection rate, budget alerts)
- **Boundaries:** Cannot skip L3 approval or overrule Verifier rejections
- **Implementation notes:** Lightweight loop above per-pack Router→Planner→Executor→Verifier; no new DB tables until Skill Pack #2

**Current State:** Cross-pack continuity carried by existing schema (`startups`, `assumptions`, `evidence`, `decisions`, `trace_events`). No orchestrator process running.

---

### 1.2 Specialized Agents

| Agent | Route | Role | System Prompt Location | Available Tools | Entry Point | Called By | Last Modified |
|-------|-------|------|----------------------|----------------|-------------|-----------|---------------|
| **Validation Copilot** | `/api/agent` (main route) | Startup idea validation: assumption mapping → market research → experiment design → decision memo | Inline in route.ts (PLANNER_MODEL prompt composition) | `run_validation`, `save_memory`, `create_experiment`, `update_experiment`, `navigate`, `grounded_search` (via Gemini grounding), `prospect_search` (Apollo MCP), `stats`, `campaign`, `save_artifact`, portfolio tools | `apps/web/src/app/api/agent/route.ts:2640` | User via dashboard/Telegram | Most active route |
| **HR Interview Agent** | `/api/agent/hr` | Job descriptions, interview question banks, STAR scoring, offer letters | `packages/skills/hr-interview-agent/playbook.md` (loaded via SkillLoader) | `write_job_description`, `build_question_bank`, `validate_question`, `score_response`, `synthesize_feedback`, `draft_offer_letter` | `apps/web/src/app/api/agent/hr/route.ts:278` | User | SOLID-compliant implementation |
| **Social Media Agent** | `/api/agent/social-media` | Brand voice extraction, platform post generation, content calendar, engagement analysis, auto-replies | `packages/skills/social-media-agent/playbook.md` | `extract_brand_voice`, `generate_platform_post`, `build_content_calendar`, `analyze_engagement`, `draft_auto_reply` | `apps/web/src/app/api/agent/social-media/route.ts:182` | User | Context-aware |
| **Landing Page Agent** | `/api/agent/landing-page` | Generate/audit/optimize validation landing pages, A/B variant generation, conversion tracking | `packages/skills/landing-page-agent/playbook.md` | `generate_landing_page`, `audit_conversion`, `record_lead_capture` (L3 plans_write), `generate_ab_variant`, `compute_conversion_metrics` | `apps/web/src/app/api/agent/landing-page/route.ts:324` | User | Conversion-focused |
| **Decision Compass** | `/api/agent/decision-compass` | Strategic option analysis, SWOT, OKR alignment, cost-benefit, sensitivity analysis, stakeholder voting (L3), Monte Carlo simulation | Inline instructions per tool | `analyze_strategic_options`, `run_swot_analysis`, `build_okr_alignment`, `compute_cost_benefit`, `run_sensitivity_analysis`, `collect_stakeholder_votes` (L3), `track_decision_outcome`, `simulate_monte_carlo` | `apps/web/src/app/api/agent/decision-compass/route.ts:41` | User | Decision-making support |
| **Media 360** | `/api/agent/media-360` | Brand mention monitoring, sentiment analysis, crisis detection, share-of-voice, ads ROI | Inline instructions per tool | `monitor_brand_mentions`, `analyze_sentiment`, `detect_crisis_signal`, `compute_share_of_voice`, `ingest_ads_campaign`, `compute_ads_roi`, `generate_media_report`, `schedule_monitoring_job` (plans_write) | `apps/web/src/app/api/agent/media-360/route.ts:36` | User | Media intelligence |
| **Real Estate Valuation** | `/api/agent/real-estate` | Property valuation via CMA, cap rate, DCF, replacement cost methods; risk assessment | Inline instructions per tool | `find_comparables`, `compute_cma_value`, `compute_cap_rate_value`, `compute_dcf_value`, `compute_replacement_cost`, `aggregate_valuation`, `assess_investment_risk` | `apps/web/src/app/api/agent/real-estate/route.ts:37` | User | Valuation engine |
| **Tax Relief Agent** | `/api/agent/tax-relief` | Tax rule lookup, relief identification, liability computation, document parsing, compliance calendar, application drafting | Inline instructions per tool | `lookup_tax_rules`, `identify_applicable_reliefs`, `compute_tax_liability`, `parse_financial_document`, `generate_compliance_calendar`, `draft_relief_application`, `validate_tax_calculation` | `apps/web/src/app/api/agent/tax-relief/route.ts:36` | User | Tax compliance |
| **Workflow Agent** | `/api/agent/workflow` | Generic workflow orchestration (minimal implementation observed) | Unknown (route exists, limited implementation) | Workflow-specific tools (not fully inventoried) | `apps/web/src/app/api/agent/workflow/route.ts:22` | User | Minimal route |

**Common Pattern:**
- All agents follow authentication → rate limiting → skill enablement check → tool execution → trace logging
- All agents write `trace_events` for observability
- Family budgets enforced via `packages/tools/tool-guard.ts`

---

## 2. SKILLS

Skills are **loaded playbooks** (instruction sets), not separate processes. Loaded via `SkillLoader` from `packages/skills/`.

### 2.1 Packaged Skills (`packages/skills/`)

| Skill Name | Description | Trigger Conditions | Inputs | Outputs | Referenced Files | Context Dependencies (read) | Context Dependencies (write) |
|------------|-------------|-------------------|--------|---------|------------------|---------------------------|----------------------------|
| `startup-intake` | Extract structured startup profile from founder pitch | First message in validation flow | Free-text idea description, clarification answers | `Startup` record (name, one-liner, domain, target_customer, stage, business_model) | `playbook.md` | None | `startupProfile` |
| `assumption-mapping` | Risk-rank desirability/viability/feasibility assumptions | After intake complete | Startup profile | Ranked assumption list with risk levels | `playbook.md` | `startupProfile` | `rankedAssumptions`, `riskyAssumption` |
| `market-research` | Grounded web research with citations or "insufficient evidence" label | User requests market data or after assumption mapping | Query, domain hint | Claims with source URLs or explicit uncertainty | `playbook.md` | `startupProfile`, `rankedAssumptions` | None (read-only evidence gathering) |
| `icp-targeting` | Apollo prospect search for ICP validation | When assumption map includes target customer | ICP criteria (titles, seniority, industry, company size) | Prospect shortlist with match reasons (research-only, NO automated outreach) | Likely inline in market-research or standalone | `startupProfile`, `rankedAssumptions` | None (writes to `prospects` table, never `leads`) |
| `survey-designer` | Design interview questions/survey items with leading-question validation | Experiment design phase | Assumption to test | Interview script or survey with bias-checked questions | `playbook.md` | `startupProfile`, `rankedAssumptions` | None (proposes experiment design) |
| `experiment-designer` | Pick cheapest experiment for riskiest assumption | After assumption mapping, before primary evidence collection | Ranked assumptions | Experiment proposal (interview/survey/landing_page/presale) with cost/evidence-strength ranking | `playbook.md` | `startupProfile`, `rankedAssumptions`, `riskyAssumption` | None (proposes, doesn't execute) |
| `outreach-composer` | Draft outbound email copy for approved campaigns (P1 scope) | L3-approved campaign start | Campaign parameters, founder-approved facts | Email copy (business name, opt-out link, fact-checked claims) — DRAFT ONLY, requires L3 approval | `playbook.md` | `startupProfile` | None (drafts, never sends directly) |
| `response-analyzer` | Classify replies/survey data/uploaded notes on commitment ladder | After primary evidence collected | Interview notes, CSV, survey responses | Classified responses (opinion → intent → time_given → contact_shared → commitment), response rate, sample stats | `playbook.md` | `startupProfile` | None (analyzes evidence) |
| `decision-memo` | Go/Iterate/Stop/Test More verdict with confidence, sample size, next experiment | After evidence analysis | All assumptions, all evidence, scorecard | Decision verdict, rationale, confidence level, next_experiment, investor scorecard (RACS model) | `playbook.md` | `startupProfile`, `rankedAssumptions` | `decisionMemo` |
| `social-media-agent` | Brand voice, content calendar, engagement analysis, auto-replies | User requests social media help | Platform, existing content samples, engagement data | Brand voice profile, post templates, content calendar, engagement insights | `playbook.md` | `startupProfile`, `decisionMemo`, `brandVoice`, `platformMetrics`, `audienceInsight`, `conversionMetrics` | `brandVoice`, `platformMetrics`, `audienceInsight` |
| `landing-page-agent` | Generate/audit/optimize landing pages | User requests landing page or during experiment execution | Startup profile, value prop, CTA | Landing page copy/structure, conversion audit, A/B variants | `playbook.md` | `startupProfile`, `riskyAssumption`, `decisionMemo`, `brandVoice`, `audienceInsight` | `publishedLandingPage`, `leadPipeline`, `conversionMetrics` |
| `hr-interview-agent` | Job descriptions, question banks, scoring, offers | User requests HR help | Role title, department, seniority, evaluation dimensions | JD, interview questions (STAR-validated), candidate scores, offer letter | `playbook.md` | `startupProfile`, `decisionMemo`, `teamMembers`, `openRoles` | `openRoles`, `hiringRubrics`, `candidates`, `teamMembers` |
| `adversarial-stress-tester` | VC-style stress test: status quo inertia, unit economics, distribution bottleneck, regulatory risk, big tech commoditization | User requests stress test or investor readiness check | Startup profile, attack vectors, intensity (rigorous/brutal) | Adversarial questions, risk assessment per vector | Likely `playbook.md` | `startupProfile`, assumptions | None (analysis tool) |
| `competitor-teardown` | Detailed competitor analysis | User names competitor or market research phase | Competitor name/URL | Feature comparison, pricing, positioning analysis | Likely `playbook.md` | `startupProfile` | None (research output) |
| `composio-integration` | Wrapper for Composio's 1000+ app connectors | User requests external app integration (Slack, Gmail, Notion, etc.) | Tool slug, action parameters, connected account | Action execution result | `playbook.md` | None (external integration) | Varies by tool |
| `decision-compass` | Strategic decision framework (covered under agent tools above) | User requests decision analysis | Decision context, options, constraints | SWOT, cost-benefit, sensitivity analysis, Monte Carlo simulation | Multiple tool-specific instructions | `startupProfile`, `decisionMemo`, `decisionSessions`, `strategicObjectives` | `decisionSessions` |
| `evidence-quality-coach` | Validates evidence strength against commitment ladder | Automatic validation layer in evidence processing | Evidence records | Quality score, strength classification, warnings for weak evidence | Likely inline or `playbook.md` | `startupProfile`, evidence records | None (validation layer) |
| `experiment-design-coach` | Reviews experiment designs for bias and validity | Before experiment approval | Experiment design | Validation report, bias warnings, sample size recommendations | Likely `playbook.md` | `rankedAssumptions` | None (review layer) |
| `investor-pitch-coach` | Pitch deck review and investor readiness scoring | User requests pitch help or investor readiness check | Pitch deck, decision memo, scorecard | Pitch feedback, investor scorecard (RACS model: Risk, Assumptions, Confidence, Sample) | Likely `playbook.md` | `startupProfile`, `decisionMemo`, scorecard | None (coaching output) |
| `pricing-sensitivity-coach` | Price testing and elasticity analysis | User tests pricing assumption | Price points, demand signals | Elasticity estimates, pricing recommendations | Likely `playbook.md` | `startupProfile`, market data | None (analysis) |
| `media-360` | Media monitoring (covered under agent tools above) | User requests media intelligence | Brand name, monitoring parameters | Mentions, sentiment, share-of-voice, crisis signals | Multiple tool-specific instructions | `startupProfile`, `brandVoice`, `platformMetrics` | `mediaMentions`, `shareOfVoice` |
| `real-estate-valuation` | Property valuation (covered under agent tools above) | User requests property valuation | Property details, comps, financials | Valuation via CMA/cap rate/DCF/replacement cost | Multiple tool-specific instructions | `startupProfile` | `propertyPortfolio`, `latestValuation` |
| `startup-methodology` | Methodology selector/explainer (Lean Startup, Jobs-to-be-Done, etc.) | User asks about validation methodology | Context | Methodology recommendations with rationale | Likely `playbook.md` | None | None (educational) |
| `tax-relief` | Tax compliance (covered under agent tools above) | User requests tax help | Tax profile, documents | Relief identification, liability calculations, compliance calendar | Multiple tool-specific instructions | `startupProfile` | `taxProfile`, `taxReliefs` |
| `workflows` | Generic workflow orchestration support | Via workflow agent | Workflow definition | Execution trace | Likely `playbook.md` | Varies | Varies |

**Activation Mechanism:**
- `SkillLoader.load(name: SkillName)` reads playbook from `packages/skills/{name}/playbook.md`
- `SkillLoader.list()` returns all registered skills
- `SkillLoader.findWritersOf(contextField)` finds skills that write to a given CompanyContext field
- `SkillLoader.findReadySkills(availableFields)` finds skills whose dependencies are satisfied

**File Reference:** `packages/skills/skill-loader.ts:16-141`

---

### 2.2 Extended Skills (`.agents/skills/`)

**Location:** `d:\Downloads\Ai_OS\.agents\skills`  
**Count:** 596 subdirectories detected  
**Confidence:** Low — large collection, not fully inspected. Sample of 50 listed below.

**Sample (first 50 alphabetically):**
1. a11y-audit
2. ab-test-setup
3. abstract-algebra
4. ad-creative
5. adaptyv
6. adversarial-reviewer
7. adversarial-stress-tester
8. aeo
9. aeon
10. agent-decision-receipts
11. agent-designer
12. agent-protocol
13. agent-workflow-designer
14. agenthub
15. agile-product-owner
16. ai-act-readiness
17. ai-security
18. aims-audit
19. alphagenome
20. analytical-method-validation
21. analytics-tracking
22. andreessen
23. anndata
24. api-design-reviewer
25. api-test-suite-builder
26. app-store-optimization
27. apple-hig-expert
28. arbor
29. arboreto
30. arquiteto-de-empresa
31. astropy
32. atlassian-admin
33. atlassian-templates
34. audit-flutter-package
35. autoresearch-agent
36. autoskill
37. aws-solution-architect
38. azure-cloud-architect
39. baseline-ui
40. behuman
41. benchling-integration
42. bgpt-paper-search
43. bids
44. biopython
45. bioservices
46. board
47. board-deck-builder
48. board-meeting
49. board-prep
50. boardroom

**Nature:** Likely community-contributed or externally sourced skill library. Each directory presumably contains a skill definition (playbook/instructions). Full inventory deferred due to volume — recommend automated scan with schema validation.

---

## 3. TOOLS

Tools are **executable functions** with side effects, not instructions. Defined in `packages/tools/`.

### 3.1 Core Tools (21 primary tools)

**File Reference:** `packages/tools/schemas.ts:14-120`, `packages/tools/index.ts:1-22`

| Tool Name | Schema | Side Effects | External Dependencies | Input | Output | Family | Referenced By |
|-----------|--------|--------------|---------------------|-------|--------|--------|---------------|
| `run_validation` | `runValidationArgs` | Writes to `startups`, `assumptions`, `evidence`, `decisions`, `trace_events` | Gemini (planner), Groq (router) | `idea` (string, 1-2000 chars), `uploaded_data` (optional) | Decision verdict, assumptions, evidence, experiments | `plans_write` | Main agent route |
| `save_memory` | `saveMemoryArgs` | Writes to `continuity_memory` or similar (memory store) | None (internal DB) | `kind` (fact/preference/style/episode/decision/insight/action_item), `value` (string, 1-500 chars), `startup_id` (optional UUID) | Memory record ID | `general` | Main agent route, continuity layer |
| `create_experiment` | `createExperimentArgs` | Writes to `experiments` table | None | `startup_id`, `assumption_id`, `type` (interview/survey/landing_page/presale), `design` (JSON), `status` (optional) | Experiment record | `plans_write` | Main agent route |
| `update_experiment` | `updateExperimentArgs` | Updates `experiments` table | None | `experiment_id`, `patch` (status, design) | Updated experiment record | `plans_write` | Main agent route |
| `navigate` | `navigateArgs` | None (read-only) | None | `startup_id` | Startup context summary | `reports` | Dashboard navigation |
| `get_report_link` | `getReportLinkArgs` | None (read-only) | None | `startup_id` | Report URL | `reports` | Reporting UI |
| `export_startup_csv` | `exportStartupCsvArgs` | None (generates file) | None | `startup_id` | CSV export | `reports` | Reporting UI |
| `get_portfolio_summary` | `getPortfolioSummaryArgs` | None (read-only) | None | None (workspace-scoped) | Portfolio stats | `reports` | Dashboard |
| `export_portfolio_csv` | `exportPortfolioCsvArgs` | None (generates file) | None | None (workspace-scoped) | CSV export | `reports` | Portfolio view |
| `get_portfolio_status` | `getPortfolioStatusArgs` | None (read-only) | None | None | Portfolio status | `analysis` | AI Venture Partner mode |
| `compare_projects` | `compareProjectsArgs` | None (read-only) | Gemini (for deep comparison) | `startup_ids` (2-10 UUIDs), `depth` (quick/deep, optional) | Comparison report | `analysis` | Multi-project analysis |
| `stress_test_thesis` | `stressTestThesisArgs` | None (read-only analysis) | Gemini | `startup_id`, `attack_vectors` (optional array), `intensity` (rigorous/brutal, optional) | Adversarial risk assessment | `analysis` | Investor readiness check |
| `audit_landing_page` | `auditLandingPageArgs` | None (read-only analysis) | Web fetch, Gemini | `url`, `focus_elements` (optional array) | Landing page audit report | `analysis` | Landing page optimization |
| `simulate_customer_panel` | `simulateCustomerPanelArgs` | None (simulation, no DB writes) | Gemini (persona generation) | `startup_id`, `panel_size` (3-5), `simulation_scenario` | Synthetic customer feedback | `analysis` | Scenario testing |
| `plan_task` | `planTaskArgs` | Writes to `tasks` table (or similar) | None | `title`, `description`, `steps`, `startup_id` (optional) | Task plan with steps | `plans_write` | Enterprise task planner |
| `update_task_step` | `updateTaskStepArgs` | Updates task step status | None | `task_id`, `step_id`, `status`, `result` (optional) | Updated step record | `general` | Task execution tracking |
| `composio_search_tools` | `composioSearchToolsArgs` | None (search only) | Composio API | `query` (1-500 chars) | Available Composio tools matching query | `general` | Integration discovery |
| `composio_manage_connection` | `composioManageConnectionArgs` | Manages OAuth connections | Composio API | `toolkits` (array of toolkit names, 1-10) | Connection status | `general` | Integration setup |
| `composio_execute_action` | `composioExecuteActionArgs` | Executes external app action via Composio | Composio API + target app | `tool_slug`, `arguments` (record), `connected_account_id` (optional) | Action result | `general` | External integrations |
| `composio_list_toolkits` | `composioListToolkitsArgs` | None (list only) | Composio API | `category`, `search`, `limit` (all optional) | Toolkit list | `general` | Integration catalog |
| `composio_remote_bash` | `composioRemoteBashArgs` | Executes bash command remotely | Composio API | `command` (1-2000 chars) | Command output | `general` | Remote execution (high-risk) |

**Tool Families** (quota enforcement grouping):
- `reports`: Read-only reporting tools
- `analysis`: AI-powered analysis tools (may call LLM)
- `plans_write`: High-side-effect tools (create/update records)
- `general`: Everything else

**Family Budget Enforcement:**
- `packages/tools/tool-guard.ts:214` — `checkAgentToolBudget(family, projectedTotal)` throws on overage
- Per-family caps defined in environment or hardcoded (not fully visible in sampled code)

---

### 3.2 Agent-Specific Tool Families

**File Reference:** `packages/tools/schemas.ts:122-200` (AGENT_FAMILY_OF map)

**HR Interview Agent Tools:**
- `write_job_description`, `build_question_bank`, `validate_question`, `score_response`, `synthesize_feedback`, `draft_offer_letter`
- **Family:** `general` (except `draft_offer_letter` likely subject to L3 approval)

**Social Media Agent Tools:**
- `extract_brand_voice`, `generate_platform_post`, `build_content_calendar`, `analyze_engagement`, `draft_auto_reply`
- **Family:** `general`

**Landing Page Agent Tools:**
- `generate_landing_page`, `audit_conversion`, `record_lead_capture` (plans_write), `generate_ab_variant`, `compute_conversion_metrics`
- **Family:** `general` + `plans_write` for `record_lead_capture`

**Decision Compass Agent Tools:**
- `analyze_strategic_options`, `run_swot_analysis`, `build_okr_alignment`, `compute_cost_benefit`, `run_sensitivity_analysis`, `collect_stakeholder_votes` (plans_write, L3), `track_decision_outcome`, `simulate_monte_carlo`
- **Family:** `analysis` + `plans_write` for voting

**Media 360 Agent Tools:**
- `monitor_brand_mentions`, `analyze_sentiment`, `detect_crisis_signal`, `compute_share_of_voice`, `ingest_ads_campaign`, `compute_ads_roi`, `generate_media_report`, `schedule_monitoring_job` (plans_write)
- **Family:** `general` + `analysis` + `plans_write` for scheduling

**Real Estate Valuation Agent Tools:**
- `find_comparables`, `compute_cma_value`, `compute_cap_rate_value`, `compute_dcf_value`, `compute_replacement_cost`, `aggregate_valuation`, `assess_investment_risk`
- **Family:** `analysis`

**Tax Relief Agent Tools:**
- `lookup_tax_rules`, `identify_applicable_reliefs`, `compute_tax_liability`, `parse_financial_document`, `generate_compliance_calendar`, `draft_relief_application`, `validate_tax_calculation`
- **Family:** `general` + `analysis`

---

### 3.3 Internal/Helper Tools

**File Reference:** Scattered across route implementations

- `grounded_search`: Wraps Gemini `googleSearchRetrieval` tool, returns claims with source URLs or "insufficient evidence". **Not exposed as direct tool** — called internally by agents.
- `fetch_page`: Reads specific URLs (respects robots.txt, 10s timeout). Internal helper.
- `stats`: Deterministic arithmetic (sample stats, Sean Ellis score, response rate, confidence intervals). Code-based, not LLM. Internal helper.
- `campaign`: CRUD for `leads` and `messages` tables. Enforces consent and idempotency. Internal, called by outreach flows.
- `save_artifact`: Persists assumption maps / experiment designs / decision memos to DB, returns shareable URL. Internal.
- `prospect_search`: **Apollo.io MCP integration**. Research-only: writes to `prospects` table, never `leads` or `messages`. Hard boundary enforced at RLS level (Section 11.4). Internal, called by `icp-targeting` skill.

---

## 4. PROMPTS / CONSTITUTION / RULES

### 4.1 System Prompts

| Component | Location | Injected Where | Content Summary |
|-----------|----------|----------------|-----------------|
| **Planner (Gemini)** | Inline in `apps/web/src/app/api/agent/route.ts` | `callAIWithFallback({ systemPrompt, ... })` per skill | Skill-specific instructions loaded from playbooks via `composePackSystemInstruction()` or inline. Bilingual: Arabic directive appended when `lang === "ar"`. |
| **Router (Groq)** | Inline in `apps/web/src/app/api/agent/route.ts:runRouterClassifier` | Groq chat completion system message | "You are the Router classifier for a startup validation copilot. Reply ONLY with valid JSON: {"intent": string, "needsClarification": boolean}. Set needsClarification to true when the idea is unclear, vague, or novel..." |
| **Verifier (Gemini)** | Inline in `apps/web/src/lib/utils.ts:applyVerifierGate` | Gemini call after Planner produces output | "You are a Verifier agent. Your job is to check every factual claim against the provided sources. Mark any unsupported claim as 'unsupported' and explain why. Never fabricate sources." (paraphrased — actual prompt in code) |
| **Skill Playbooks** | `packages/skills/{skill-name}/playbook.md` | Loaded by `SkillLoader.load(name)`, injected into Planner context via `composePackSystemInstruction()` | Per-skill instructions: acceptance criteria, examples, anti-patterns, output schema requirements |
| **HR Interview Agent** | `packages/skills/hr-interview-agent/playbook.md` | Loaded for HR agent skills | STAR framework, bias detection, rubric scoring rules |
| **Social Media Agent** | `packages/skills/social-media-agent/playbook.md` | Loaded for social media skills | Brand voice extraction rules, engagement heuristics, auto-reply templates |
| **Landing Page Agent** | `packages/skills/landing-page-agent/playbook.md` | Loaded for landing page skills | Conversion heuristics, 5-second clarity test, CTA friction analysis |

**Bilingual Support:**
- Arabic directive appended to all Planner prompts when `lang === "ar"`: "اكتب كل النصوص الموجهة للمستخدم... بالعربية الفصحى المبسطة الواضحة. أبقِ أسماء الحقول والـ enums والروابط (URLs) والمعرفات (IDs)... بالإنجليزية."
- **File Reference:** `apps/web/src/app/api/agent/route.ts:398-401`

---

### 4.2 Constitutional Rules / Safety Boundaries

**File Reference:** `AI_OS_Validation_Copilot_Spec_v2_3.md:Section 5.3, Section 10, Section 12`

| Rule | Enforcement Location | Description |
|------|---------------------|-------------|
| **Evidence Model (Section 5.3)** | Verifier layer (`apps/web/src/lib/utils.ts:applyVerifierGate`) | Secondary evidence (web research) never sufficient alone for "validated" verdict. Primary evidence required (rung 3+: time given, contact shared, commitment). |
| **L3 Approval Gate (Section 10)** | `apps/web/src/lib/hermas/approval-gate.ts` (specified, CHECK IF IMPLEMENTED) | No L3 action (send email, charge money, make external API call with side effects) executes without explicit human approval. |
| **Verifier Rejection is Final (Section 12)** | Verifier layer | HERMAS/agents cannot override or bypass a Verifier rejection. Unsupported claims must be marked "insufficient evidence" or removed. |
| **Apollo Hard Limit (Section 11.4)** | RLS policy + code guards | `prospect_search` writes ONLY to `prospects` table. Writes to `leads` or `messages` from `prospect_search` context = hard-blocked at DB level. Manual founder review required to move prospect → lead. |
| **Grounding Requirement (Section 12)** | `grounded_search` helper, Gemini `googleSearchRetrieval` tool | Every factual claim must carry a source URL from actual tool output. No fabricated citations. |
| **Consent Gate (Section 11)** | `campaign` tool logic | No message sent to a lead without logged consent. Consent timestamp recorded before any outreach. |
| **Prompt Injection Hardening** | `toUntrusted()` wrapper in route.ts | User-controlled content wrapped in `<untrusted>` tags, truncated per-field (500 chars), system instructions separated from user content. |
| **Budget Guards** | `isBudgetExceeded()` checks, `assertPhaseBudget()` | Per-task cost cap ($0.50 default), max tool calls (15), hard timeout (90s). Throws 429 with `retryAfter` on overage. |
| **Rate Limiting** | `checkRateLimit()` per route | Per-user, per-route limits (defaults in `lib/rate-limit.ts`). Returns 429 with `retryAfter` header. |

---

## 5. ROUTING / ORCHESTRATION

### 5.1 Agent/Skill/Tool Selection

**File Reference:** `apps/web/src/app/api/agent/route.ts:runRouterClassifier` (lines ~460-520)

**Flow:**
1. **Router Classifier (Groq)**: Fast intent classification before Planner runs
   - Input: User's raw message
   - Output: `{ intent: string, needsClarification: boolean }`
   - Fallback: Fail-open with warning → continues to Planner
   - **Model:** `openai/gpt-oss-120b` (or `GROQ_ROUTER_MODEL` env override)
   - **Timeout:** 30s per attempt, 3 attempts with exponential backoff
   - **File Reference:** `route.ts:460-520`

2. **Clarification Gate**: If Router sets `needsClarification: true`:
   - Planner generates ≤5 clarifying questions (bilingual)
   - User answers → stored → re-submitted to Router
   - **File Reference:** `route.ts:generateClarificationQuestions` (~524-580)

3. **Skill Activation**:
   - Current state: Skills loaded on-demand via `SkillLoader.load(skillName)`
   - Skill selection: Determined by agent route (URL path) + user intent
   - Validation Copilot: Skills progress sequentially (`startup-intake` → `assumption-mapping` → `market-research` → `experiment-designer` → `decision-memo`)
   - Specialized agents: Single-skill per tool call (e.g., HR agent calls `build_question_bank` skill)
   - **File Reference:** `packages/skills/skill-loader.ts:91-99`

4. **Tool Selection**:
   - Planner (Gemini) chooses tools based on loaded skill playbook instructions
   - Tool catalog advertised to Planner: All tools in family, filtered by enablement
   - Executor validates tool calls against `TOOL_SCHEMAS` (Zod parsing)
   - Family budget checked before execution via `checkAgentToolBudget()`
   - **File Reference:** `packages/tools/tool-guard.ts:214`

**Ambiguity Handling:**
- Novel/unclear ideas trigger clarification questions (up to 5)
- If still ambiguous after clarification, Router defaults to `startup_validation` intent (fail-soft)
- **Uncertain finding:** No evidence of explicit "ask user to disambiguate" logic beyond clarification questions

---

### 5.2 Routing Rules Summary

| Condition | Route Destination | Mechanism |
|-----------|------------------|-----------|
| URL path `/api/agent` | Main Validation Copilot agent | Direct route match |
| URL path `/api/agent/hr` | HR Interview Agent | Direct route match |
| URL path `/api/agent/social-media` | Social Media Agent | Direct route match |
| URL path `/api/agent/landing-page` | Landing Page Agent | Direct route match |
| URL path `/api/agent/decision-compass` | Decision Compass Agent | Direct route match |
| URL path `/api/agent/media-360` | Media 360 Agent | Direct route match |
| URL path `/api/agent/real-estate` | Real Estate Valuation Agent | Direct route match |
| URL path `/api/agent/tax-relief` | Tax Relief Agent | Direct route match |
| URL path `/api/agent/workflow` | Workflow Agent | Direct route match |
| Unclear idea (Router `needsClarification: true`) | Clarification question generation | Router classifier LLM decision |
| Groq 429/5xx | Failover to next Groq key in pool, then error | Exponential backoff with key rotation |
| Gemini 429/5xx | Failover to next Gemini key in pool, then Groq | Key rotation with politeness pause |
| Budget exceeded | 429 response with `retryAfter: 60` | Hard budget guard |

**No LLM-based cross-agent routing observed** — routing is URL-path-based (user/UI chooses agent explicitly).

---

## 6. MEMORY / STATE / STORAGE

### 6.1 Database Schema (Supabase Postgres)

**File Reference:** Migrations in `packages/supabase/migrations/` (only 2 files found)

**Core Tables** (from spec §9 and code references):

| Table | Purpose | Who Writes | Who Reads | Key Columns | RLS Policies |
|-------|---------|------------|-----------|-------------|--------------|
| `startups` | One row per venture | Validation Copilot (`startup-intake` skill) | All agents | `id`, `owner_id`, `name`, `one_liner`, `domain`, `target_customer`, `stage`, `business_model`, `created_at`, `updated_at` | Tenant isolation (workspace_id match) |
| `assumptions` | Risk-ranked assumption list | `assumption-mapping` skill | Validation skills, decision-memo | `id`, `startup_id`, `statement`, `category` (desirability/viability/feasibility), `risk_level`, `status` (untested/testing/validated/invalidated), `reasoning`, `created_at` | Cascade delete on startup |
| `evidence` | Secondary and primary evidence | `market-research`, `response-analyzer`, tools | All validation skills, Verifier | `id`, `startup_id`, `assumption_id`, `evidence_type` (secondary/primary), `source_type`, `source_url`, `claim`, `strength` (opinion/intent/time_given/contact_shared/commitment), `sample_size`, `collected_at`, `grounding_status`, `quarantined_at` | Cascade delete on startup |
| `experiments` | Validation experiment designs | `experiment-designer`, `create_experiment` tool | All validation skills | `id`, `startup_id`, `assumption_id`, `type` (interview/survey/landing_page/presale), `design` (JSONB), `status` (draft/approved/running/completed), `approved_by`, `approved_at`, `created_at` | Cascade delete on startup |
| `prospects` | Apollo-sourced research data (READ-ONLY for outreach) | `prospect_search` tool | Founder review UI only | `id`, `startup_id`, `assumption_id`, `source` ('apollo'), `company_name`, `company_domain`, `title`, `seniority`, `apollo_id`, `match_reason`, `outreach_status` (not_contacted/founder_contacted_manually), `created_at` | **Hard limit:** No UPDATE/DELETE from `prospect_search` context. No path to `leads` or `messages` from this table except manual founder action. |
| `leads` | Consented outreach targets | `campaign` tool (after founder approval) | Outreach flows | `id`, `startup_id`, `email`, `name`, `consent_given_at`, `consent_source`, `status`, `created_at` | Consent required for insert |
| `messages` | Outreach message log | `campaign` tool | Outreach flows, response analyzer | `id`, `lead_id`, `direction` (outbound/inbound), `content`, `sent_at`, `opened_at`, `replied_at` | Linked to lead |
| `decisions` | Go/Iterate/Stop/Test More verdicts | `decision-memo` skill | Dashboard, portfolio tools | `id`, `startup_id`, `verdict`, `confidence`, `rationale`, `next_experiment`, `sample_size`, `scorecard` (JSONB: RACS model), `created_at` | Cascade delete on startup |
| `trace_events` | Full execution trace (tool calls, costs, latencies, verifier checks) | Every agent route, every tool, Verifier | Observability, debugging, self-improvement pipeline | `id`, `workspace_id`, `startup_id`, `actor` (router/planner/executor/verifier), `event_type`, `payload` (JSONB), `cost_usd`, `latency_ms`, `created_at`, `status` | Workspace-scoped |
| `workspace_enabled_skills` | Skill pack enablement per workspace | Skill registry (`enableSkill()`) | Skill guards (`checkSkillEnabled()`) | `id`, `workspace_id`, `skill_name`, `enabled_by`, `enabled_at`, `auto_suggested`, `suggested_reason` | Workspace-scoped, unique(workspace_id, skill_name) |
| `company_context` | CompanyContext JSON blob (cross-agent continuity) | `CompanyContextService.merge()` | `CompanyContextService.get()`, all agents | `workspace_id`, `startup_id`, `context_json` (JSONB), `updated_at` | Workspace-scoped |
| `continuity_memory` | Long-term memory embeddings (pgvector) | `workspaceMemory.store()` (Continuity Layer) | `workspaceMemory.retrieve()`, `loadSessionContext()` | `id`, `workspace_id`, `startup_id`, `content`, `metadata`, `embedding` (vector(768)), `created_at`, `deleted_at` (soft delete) | IVFFlat index on embedding, soft delete for Right to Forget |
| `api_access_log` | Public API call log | Public API middleware | Audit, rate limit enforcement | `id`, `workspace_id`, `api_key_hash`, `endpoint`, `method`, `request_body_hash` (not plaintext), `latency_ms`, `created_at` | Workspace-scoped |
| `improvement_signals` | Self-improvement pipeline signals | `recordSignal()` | Weekly analysis cron | `id`, `workspace_id`, `pack_id`, `tool_name`, `outcome`, `verifier_accepted`, `metadata` (NO conversation content), `created_at` | Metadata-only, privacy-safe |

**Uncertain:** Full schema not read (migrations partially listed). Recommend reading all migration files for complete picture.

**File Reference:**
- Spec: `AI_OS_Validation_Copilot_Spec_v2_3.md:Section 9` (lines 348+)
- Migrations: `packages/supabase/migrations/20261203000000_skill_pack_registry.sql`, `20261203000001_skill_pack_registry_idempotent.sql`

---

### 6.2 CompanyContext (Cross-Agent State)

**File Reference:** `packages/context/company-context-service.ts:1-300`

**Purpose:** Single write-path for all agents. Agents call `merge()` to publish findings; call `getForAgent()` to receive typed slice.

**Schema** (TypeScript interfaces, not DB schema):
- **Shared fields:** `workspaceId`, `startupId`, `lastModifiedAt`
- **Per-agent slices:** `startupProfile`, `rankedAssumptions`, `riskyAssumption`, `decisionMemo`, `brandVoice`, `platformMetrics`, `audienceInsight`, `conversionMetrics`, `publishedLandingPage`, `leadPipeline`, `teamMembers`, `openRoles`, `hiringRubrics`, `candidates`, `decisionSessions`, `strategicObjectives`, `riskTolerance`, `decisionMakers`, `mediaMentions`, `shareOfVoice`, `activeCampaigns`, `propertyPortfolio`, `latestValuation`, `taxProfile`, `taxReliefs`

**Operations:**
- `get(workspaceId, startupId)`: Fetch full context
- `merge(workspaceId, startupId, patch)`: Apply partial update (last-write-wins)
- `getForAgent<T>(workspaceId, startupId, agentName)`: Return typed slice per agent (Interface Segregation Principle)

**Concurrency:** Last-write-wins via `lastModifiedAt`. Agent runtime ensures sequential per-workspace writes.

**Persistence:** Stored in `company_context` table as JSONB.

---

### 6.3 Continuity Layer (Short-term + Long-term Memory)

**File Reference:** Spec `AI_OS_Validation_Copilot_Spec_v2_3.md:Section 5.4`, code `apps/web/src/lib/continuity/continuity-server.ts` (not read yet, inferred from spec)

**Design:**
- **Short-term (session):** Redis (Upstash), TTL-based, key pattern `session:{sessionId}:{key}`
- **Long-term (workspace):** Postgres `continuity_memory` table with pgvector embeddings (768-dim, text-embedding-004)
- **Operations:**
  - `sessionMemory.set/get/clear(sessionId, key, value)`
  - `workspaceMemory.store(workspaceId, content, metadata)` — generates embedding, stores
  - `workspaceMemory.retrieve(workspaceId, query, limit)` — cosine similarity search (`<=>` operator)
  - `workspaceMemory.forget(workspaceId, filter)` — soft delete (sets `deleted_at`)
  - `loadSessionContext(workspaceId, intent)` — returns ≤10 most relevant points
- **Right to Forget:** Soft delete immediate, hard delete via daily cron (24hr delay)
- **Audit:** `data:erasure_requested` event logged to `audit_trail` on soft delete

**Status:** Specified in detail (spec §5.4, §5.9), implementation status UNCERTAIN (files not read).

---

## 7. INTEGRATIONS

### 7.1 External Services

| Integration | Purpose | Configuration | Used By | File Reference |
|-------------|---------|---------------|---------|----------------|
| **Telegram** | Demo channel, notifications | Bot token in env vars | Main agent route (Telegram webhook handler) | Spec mentions, code location uncertain |
| **Gemini (Google AI)** | Planner, Verifier, grounded search | `GEMINI_API_KEY` or `GEMINI_API_KEYS` (comma-separated pool), model names in env | All agents | `apps/web/src/app/api/agent/route.ts:62-80` |
| **Groq** | Router classifier, fast fallback | `GROQ_API_KEY` or `GROQ_API_KEYS` (comma-separated pool) | All agents | `route.ts:62-80, :400-460` |
| **Apollo.io** | ICP prospect search (via MCP) | Apollo MCP server (`https://mcp.apollo.io/mcp`, OAuth) | `prospect_search` tool, `icp-targeting` skill | Spec §7, `lib/apollo.ts` (not read) |
| **Snov.io** | Email enrichment | API key in env | Lead enrichment flows | `lib/snov.ts` (not read) |
| **Supabase** | Database, Auth, RLS | `NEXT_PUBLIC_SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_ANON_KEY` | All agents, all storage | Throughout codebase |
| **Upstash Redis** | Short-term memory, rate limiting | Redis URL and token in env | Continuity layer, rate limiter | `lib/rate-limit.ts`, continuity layer |
| **Composio** | 1000+ app integrations (Slack, Gmail, Notion, etc.) | Composio API key, per-app OAuth | `composio_*` tools | `packages/tools/composio.ts` (not read) |
| **Exa Search** | Alternative grounded search | API key in env | `matchClaimsToSources()`, `searchExa()` | `lib/exa-search.ts` (not read) |
| **Wikidata** | Open-source entity discovery | Public API, no auth | `searchWikidata()` for regional leads | `lib/open-discovery.ts` (not read) |
| **OpenStreetMap** | Geographic data | Public API, no auth | `searchOsm()` for geo hints | `lib/open-discovery.ts` |

---

### 7.2 Provider Configuration

**Models:**
- **Planner:** `gemini-2.0-flash-lite` (env override: `GEMINI_PLANNER_MODEL`)
- **Verifier:** `gemini-2.0-flash-lite` (env override: `GEMINI_VERIFIER_MODEL`)
- **Grounding:** `gemini-2.0-flash-lite` (env override: `GEMINI_GROUNDING_MODEL`)
- **Router:** `openai/gpt-oss-120b` on Groq (env override: `GROQ_ROUTER_MODEL`)

**Timeouts:**
- Gemini call: 45s (env override: `GEMINI_CALL_TIMEOUT_MS`)
- Groq call: 30s (env override: `GROQ_CALL_TIMEOUT_MS`)
- Overall task: 90s hard limit

**Quota Resilience:**
- Multi-key pools: `GEMINI_API_KEYS` and `GROQ_API_KEYS` (comma-separated)
- Key rotation on 429/quota errors
- Exponential backoff (3 attempts for Groq, per-key rotation for Gemini)

**Cost Budgets:**
- Per-task max: $0.50 (env override: `max_cost_usd_per_task`)
- Max tool calls: 15
- Budget checks before each tool execution

**File Reference:** `apps/web/src/app/api/agent/route.ts:62-120, :400-500`

---

## 8. TESTS / EVALS

**Locations:**
- `eval/` directory (not inspected)
- `evals/` directory (not inspected)
- `__tests__/` directories (searched, none found in sampled paths)

**Spec References:**
- Section 13: Golden Task Set (50 questions, 10 "trap" questions testing "I don't know" response)
- Section 14: Eval Harness (LLM-as-judge with calibration examples)
- Property tests planned (spec tasks.md lists 25 properties to test with fast-check)

**Coverage (from spec, not code):**
- Grounded-answer rate (% of claims with citations)
- Hallucination rate on trap questions
- Tool-selection accuracy
- Task success rate
- Sample size thresholds
- L3 approval enforcement
- Apollo hard limit (prospect_search write isolation)
- Tenant data isolation
- Budget alerts at 80% threshold

**Status:** UNCERTAIN — test directories exist but not inspected. Spec provides detailed eval design; implementation status unknown.

---

## 9. DEPENDENCY GRAPH

```mermaid
graph TB
    User[User via Dashboard/Telegram]
    User --> MainAgent[Main Agent Route<br>/api/agent]
    User --> HRAgent[HR Agent<br>/api/agent/hr]
    User --> SocialAgent[Social Media Agent<br>/api/agent/social-media]
    User --> LandingAgent[Landing Page Agent<br>/api/agent/landing-page]
    User --> DecisionAgent[Decision Compass<br>/api/agent/decision-compass]
    User --> MediaAgent[Media 360<br>/api/agent/media-360]
    User --> RealEstateAgent[Real Estate Agent<br>/api/agent/real-estate]
    User --> TaxAgent[Tax Relief Agent<br>/api/agent/tax-relief]
    User --> WorkflowAgent[Workflow Agent<br>/api/agent/workflow]

    MainAgent --> Router[Router Classifier<br>Groq]
    MainAgent --> Planner[Planner<br>Gemini]
    MainAgent --> Verifier[Verifier<br>Gemini]
    
    Router --> SkillLoader[SkillLoader]
    Planner --> SkillLoader
    Planner --> Tools[Core Tools<br>packages/tools]
    
    SkillLoader --> Skills[Packaged Skills<br>packages/skills]
    SkillLoader --> ExtSkills[Extended Skills<br>.agents/skills]
    
    Tools --> Supabase[(Supabase<br>Postgres + RLS)]
    Tools --> Redis[(Upstash Redis)]
    Tools --> ApolloMCP[Apollo.io MCP]
    Tools --> Composio[Composio API]
    Tools --> Exa[Exa Search]
    
    HRAgent --> Tools
    SocialAgent --> Tools
    LandingAgent --> Tools
    DecisionAgent --> Tools
    MediaAgent --> Tools
    RealEstateAgent --> Tools
    TaxAgent --> Tools
    WorkflowAgent --> Tools
    
    Verifier --> Supabase
    
    CompanyContext[CompanyContextService] --> Supabase
    ContinuityLayer[Continuity Layer] --> Supabase
    ContinuityLayer --> Redis
    
    MainAgent --> CompanyContext
    HRAgent --> CompanyContext
    SocialAgent --> CompanyContext
    LandingAgent --> CompanyContext
    DecisionAgent --> CompanyContext
    MediaAgent --> CompanyContext
    RealEstateAgent --> CompanyContext
    TaxAgent --> CompanyContext
    
    MainAgent --> ContinuityLayer
    
    SkillRegistry[Skill Registry] --> Supabase
    HRAgent -.check enablement.-> SkillRegistry
    SocialAgent -.check enablement.-> SkillRegistry
    LandingAgent -.check enablement.-> SkillRegistry
    DecisionAgent -.check enablement.-> SkillRegistry
    MediaAgent -.check enablement.-> SkillRegistry
    RealEstateAgent -.check enablement.-> SkillRegistry
    TaxAgent -.check enablement.-> SkillRegistry
    
    style MainAgent fill:#e1f5ff
    style Router fill:#fff4e1
    style Planner fill:#e1ffe1
    style Verifier fill:#ffe1e1
    style Skills fill:#f0e1ff
    style Tools fill:#ffe1f0
    style Supabase fill:#e1e1ff
```

---

## 10. FILE MANIFEST

### 10.1 Agent Routes

```
apps/web/src/app/api/agent/route.ts (main Validation Copilot, 2640+ lines)
apps/web/src/app/api/agent/hr/route.ts (HR Interview Agent)
apps/web/src/app/api/agent/social-media/route.ts (Social Media Agent)
apps/web/src/app/api/agent/landing-page/route.ts (Landing Page Agent)
apps/web/src/app/api/agent/decision-compass/route.ts (Decision Compass)
apps/web/src/app/api/agent/media-360/route.ts (Media 360)
apps/web/src/app/api/agent/real-estate/route.ts (Real Estate Valuation)
apps/web/src/app/api/agent/tax-relief/route.ts (Tax Relief)
apps/web/src/app/api/agent/workflow/route.ts (Workflow orchestration)
```

### 10.2 Core Libraries

```
packages/tools/schemas.ts (Tool schema registry, 21 primary tools + agent tools)
packages/tools/index.ts (Tool exports)
packages/tools/tool-guard.ts (Family budget enforcement)
packages/tools/reporting.ts (Report generation tools)
packages/tools/analysis.ts (Analysis tools)
packages/tools/plans.ts (Planning/write tools)
packages/tools/adversarial.ts (Stress testing tools)
packages/tools/market-data.ts (Market data fetching)
packages/tools/composio.ts (Composio integration)
packages/tools/social-media.ts (Social media tool implementations)
packages/tools/landing-page.ts (Landing page tool implementations)
packages/tools/hr-interview.ts (HR interview tool implementations)
packages/tools/decision-compass.ts (Decision compass tool implementations)

packages/skills/skill-loader.ts (Skill catalog and loader)
packages/skills/{skill-name}/playbook.md (25+ skill playbooks)

packages/context/company-context-service.ts (Cross-agent state management)
packages/supabase/migrations/ (Database schema, 2+ migration files found)

apps/web/src/lib/skill-registry.ts (Workspace skill enablement)
apps/web/src/lib/utils.ts (Verifier, budget guards, validators)
apps/web/src/lib/rate-limit.ts (Rate limiting)
apps/web/src/lib/cost.ts (Cost tracking)
apps/web/src/lib/apollo.ts (Apollo.io integration, not read)
apps/web/src/lib/snov.ts (Snov.io integration, not read)
apps/web/src/lib/exa-search.ts (Exa search integration, not read)
apps/web/src/lib/continuity/continuity-server.ts (Continuity layer, not read)
apps/web/src/lib/hermas/playbook.ts (HERMAS playbook composition)
apps/web/src/lib/hermas/approval-gate.ts (L3 approval gate, not read)
```

### 10.3 Specifications

```
AI_OS_Validation_Copilot_Spec_v2_3.md (Master build spec, 348+ lines read, truncated)
.kiro/specs/professional-ai-harness/tasks.md (Implementation plan, 517+ lines read, truncated)
```

---

## 11. UNCERTAINTY LOG

Items marked "uncertain" that need verification before STAGE 2:

1. **HERMAS Implementation Status:** Spec says DEFERRED, but check if any orchestrator code exists in `apps/web/src/lib/hermas/` beyond playbook composition.
   - **What's needed:** Read `lib/hermas/orchestrator.ts`, `lib/hermas/approval-gate.ts` (if they exist)

2. **L3 Approval Gate Implementation:** Spec defines it (Section 10), referenced in Decision Compass route, but enforcement mechanism not fully traced.
   - **What's needed:** Verify `collect_stakeholder_votes` and other L3 tools actually block execution without approval, not just surface a notice

3. **Full Database Schema:** Only 2 migration files listed, but spec describes 15+ tables.
   - **What's needed:** Read all files in `packages/supabase/migrations/`, confirm RLS policies exist for every table

4. **Continuity Layer Implementation:** Detailed spec (§5.4), files inferred but not read.
   - **What's needed:** Read `apps/web/src/lib/continuity/continuity-server.ts`, `lib/continuity/continuity-layer.ts`, verify pgvector setup

5. **Extended Skills (.agents/skills/):** 596 directories, only first 50 sampled.
   - **What's needed:** Automated scan with schema validation to categorize (active/deprecated/external), check for manifest or README in each

6. **Test/Eval Implementation:** Directories exist (`eval/`, `evals/`), content not inspected.
   - **What's needed:** Read golden task sets, eval harness code, check if property tests (25 listed in tasks.md) are implemented

7. **Apollo Hard Limit Enforcement:** Spec §11.4 describes RLS policy blocking `prospect_search` writes to `leads`/`messages`.
   - **What's needed:** Read the actual RLS policy SQL, verify it's applied to both tables, test that violation throws

8. **Telegram Integration:** Mentioned in spec, webhook handler code not located.
   - **What's needed:** Search for Telegram bot token usage, webhook route, message handling code

9. **Self-Improvement Pipeline:** Spec §6 describes signal recording, weekly analysis, playbook versioning, rollback.
   - **What's needed:** Check if `lib/improvement/self-improvement-pipeline.ts` implements `recordSignal()`, `runWeeklyAnalysis()`, `applyAutoUpdate()`, `rollback()`

10. **Composio Tool Coverage:** 21 Composio tools listed in schemas, but actual implementations not inspected.
    - **What's needed:** Read `packages/tools/composio.ts`, verify OAuth flow, test at least 3 integrations (Slack, Gmail, Notion)

11. **Regional Lead Discovery (Wikidata/OSM):** Functions imported but not read.
    - **What's needed:** Read `lib/open-discovery.ts`, verify `searchWikidata()` and `searchOsm()` implementations

12. **Verifier Rejection Logging:** Spec says Verifier rejections should be logged to `trace_events` with status 'rejected'.
    - **What's needed:** Trace `applyVerifierGate()` to confirm rejections are logged before blocking, check `trace_events` for rejected entries

---

## 12. NEXT STEPS (STAGE 2)

Based on this inventory, recommended actions for **STAGE 2: Overlap & Conflict Analysis**:

1. **Build Skill × Skill Matrix:**
   - Compare trigger conditions and responsibilities of 25 packaged skills
   - Calculate overlap scores (High/Med/Low)
   - Example: Does `market-research` overlap with `icp-targeting`? Both touch prospect discovery.

2. **Build Tool × Tool Matrix:**
   - Check for tools with identical or near-identical functionality
   - Example: `grounded_search` (Gemini) vs `searchExa()` — both return cited claims

3. **Check Skill × Tool Overlap:**
   - Which skills re-implement logic that tools already provide?
   - Example: Does `response-analyzer` duplicate `stats` tool's arithmetic?

4. **Scan for Instruction Conflicts:**
   - Parse all playbooks and system prompts for contradictory directives
   - Example: "always search before answering" vs "answer directly when confident"

5. **Test 20 Edge-Case Inputs:**
   - Ambiguous requests that could match multiple agents/skills
   - Trace actual routing decisions
   - Example: "Help me hire someone" — HR agent or Validation Copilot's team-building advice?

6. **Identify Dead Code:**
   - Search for skills/tools with zero references in `trace_events` logs (if logs available)
   - Grep for imports: which skills are never `SkillLoader.load()`'d?

7. **Measure Context Bloat:**
   - Estimate token count per skill playbook
   - Sum tokens injected into each Planner call
   - Identify skills that could be condensed or lazy-loaded

8. **Resolve Uncertainties:**
   - Read the 11 uncertain items listed in §11 above
   - Update this inventory with findings before proceeding to conflict analysis

---

## APPENDICES

### A. Tool Family Definitions

**File Reference:** `packages/tools/schemas.ts:142-200`

```typescript
export const ToolFamily = {
  reports: "reports",        // Read-only reporting, no LLM calls
  analysis: "analysis",      // AI-powered analysis (may call LLM)
  plans_write: "plans_write", // High side-effect (create/update records)
  general: "general",        // Everything else
} as const;

export const FAMILY_OF: Record<ToolName, ToolFamily> = {
  // reports: 5 tools
  get_report_link: "reports",
  export_startup_csv: "reports",
  get_portfolio_summary: "reports",
  export_portfolio_csv: "reports",
  navigate: "reports",
  
  // analysis: 5 tools
  get_portfolio_status: "analysis",
  compare_projects: "analysis",
  stress_test_thesis: "analysis",
  audit_landing_page: "analysis",
  simulate_customer_panel: "analysis",
  
  // plans_write: 4 tools
  create_experiment: "plans_write",
  update_experiment: "plans_write",
  run_validation: "plans_write",
  plan_task: "plans_write",
  
  // general: 7 tools
  save_memory: "general",
  update_task_step: "general",
  composio_search_tools: "general",
  composio_manage_connection: "general",
  composio_execute_action: "general",
  composio_list_toolkits: "general",
  composio_remote_bash: "general",
};
```

---

### B. Skill Context Dependency Map

**File Reference:** `packages/skills/skill-loader.ts:16-141`

| Skill | Reads Context Fields | Writes Context Fields |
|-------|---------------------|----------------------|
| `startup-intake` | (none) | `startupProfile` |
| `assumption-mapping` | `startupProfile` | `rankedAssumptions`, `riskyAssumption` |
| `market-research` | `startupProfile`, `rankedAssumptions` | (none) |
| `survey-designer` | `startupProfile`, `rankedAssumptions` | (none) |
| `experiment-designer` | `startupProfile`, `rankedAssumptions`, `riskyAssumption` | (none) |
| `response-analyzer` | `startupProfile` | (none) |
| `decision-memo` | `startupProfile`, `rankedAssumptions` | `decisionMemo` |
| `social-media-agent` | `startupProfile`, `decisionMemo`, `brandVoice`, `platformMetrics`, `audienceInsight`, `conversionMetrics` | `brandVoice`, `platformMetrics`, `audienceInsight` |
| `landing-page-agent` | `startupProfile`, `riskyAssumption`, `decisionMemo`, `brandVoice`, `audienceInsight` | `publishedLandingPage`, `leadPipeline`, `conversionMetrics` |
| `hr-interview-agent` | `startupProfile`, `decisionMemo`, `teamMembers`, `openRoles` | `openRoles`, `hiringRubrics`, `candidates`, `teamMembers` |

**Usage:** `SkillLoader.findWritersOf('brandVoice')` → `['social-media-agent']`

---

### C. Rate Limit and Budget Constants

**File References:** `apps/web/src/lib/rate-limit.ts`, `apps/web/src/lib/utils.ts:BUDGET`

```typescript
// Rate Limits
export const RATE_MAX = 100;              // requests per window
export const RATE_WINDOW_MS = 60_000;     // 1 minute

// Budget Guards (per task)
export const BUDGET = {
  max_cost_usd: 0.50,
  max_tool_calls: 15,
  hard_timeout_ms: 90_000,
};

// Thresholds
export const BUDGET_ALERT_THRESHOLD = 0.80;  // 80% of limit triggers alert
export const VERIFIER_REJECTION_ALERT = 0.20; // >20% rejection rate = health alert
```

---

### D. Evidence Strength Ladder

**File Reference:** Spec §5.3

1. **Opinion** ("that sounds useful") — weakest
2. **Stated future intent** ("I would probably use that")
3. **Time given** (agreed to call, filled multi-question survey)
4. **Contact info shared voluntarily**
5. **Money or hard commitment** (pre-order, deposit, signed LOI, actual usage) — strongest

**Verifier Rule:** Cannot output "validated" or "strong Go" verdict without:
- Primary evidence at rung 3+ (time given or stronger)
- Sample size ≥ threshold (n≥30 quant or n≥12 saturated interviews, per skill acceptance criteria)
- Multiple distinct sources (≥3 for Go verdict)

---

## END OF INVENTORY

**Next Stage:** `audit/02-overlap.md` (Overlap & Conflict Analysis)

**Sign-off:** This inventory is READ-ONLY documentation. No code has been modified. All findings include file:line references or are marked "uncertain" with verification requirements.
