# Phase 1: Complete System Inventory

**Audit Identifier:** AUDIT-AI-OS-2026-11  
**Lead Auditor:** Principal Software Architect & AI Agent Systems Engineer  
**Date:** 2026-11-18  
**Scope:** Monorepo System Components, Agents, Skills, Tools, Context Engines, and API Endpoints  

---

## 1. Monorepo Structure & Package Manifests

The **AI_OS** codebase is organized as an npm workspace monorepo configured at root `package.json`:

```
Ai_OS/
├── apps/
│   └── web/                   # Next.js 15.5 App Router fullstack application
├── packages/
│   ├── admin/                 # RBAC, audit logging, admin DAL and query scoping
│   ├── context/               # CheckpointService, CompanyContextService, SupabaseContextStore
│   ├── db/                    # SQL migration scripts (schema.sql, schema-unified.sql, admin-migration.sql)
│   ├── skill-packs/           # 4 Certified Domain Skill Packs (playbooks, manifests, criteria)
│   ├── skills/                # 20 Specialized Agent Skills & dynamic skill-loader
│   └── tools/                 # 18 Core Tool modules, schemas, and security tool-guard
├── eval/                      # Deterministic Golden-Task & Assistant Contract harnesses
└── docs/                      # Architectural specifications, roadmaps, and audit logs
```

---

## 2. Tools Inventory (`packages/tools/`)

All agent tools implement typed input schemas (Zod/JSON-Schema) and execute through strict security guards:

| Tool Module | Key Exports / Functions | Responsibilities | Security Controls |
|---|---|---|---|
| `adversarial.ts` | `runAdversarialAudit`, `stressTestAssumptions` | Pre-flight stress testing, devil's advocate interrogation | Input schema bounds, timeout safeguards |
| `analysis.ts` | `analyzeCompanyData`, `evaluateMarketMetrics` | Statistical and business model analysis | Type validation, boundary checks |
| `campaign.ts` | `createCampaignDraft`, `validateCampaignBudget` | Go-to-market campaign drafting | Currency and date formatting validation |
| `composio.ts` | `executeComposioAction`, `getComposioTools` | Third-party MCP integration (CRM, GitHub, Slack) | OAuth token scoping, rate limits |
| `escape-html.ts` | `escapeHtml` | HTML entity encoding | XSS prevention in user-rendered strings |
| `fetch_page.ts` | `fetchPageContent` | Safe external web page retrieval and content extraction | SSRF defense, IP whitelist/denylist, size caps |
| `hr-interview.ts` | `conductHrScreening`, `scoreCandidateResponse` | HR interview questions and candidate grading | PII redaction, structured scoring rubrics |
| `landing-page.ts` | `generateLandingPageSpec`, `auditLandingPageCopy` | Landing page copy and conversion architecture | HTML sanitization, layout constraints |
| `market-data.ts` | `fetchMarketSizeEstimate`, `queryIndustryBenchmarks` | TAM/SAM/SOM calculations and macro benchmarks | Source verification, regional scoping |
| `plans.ts` | `generateExecutionPlan`, `trackMilestones` | 90-day execution roadmap creation | Temporal logic checks, DRI assignment |
| `prospect_search.ts` | `searchProspects`, `enrichLeadProfile` | Prospect discovery via Apollo & Snov APIs | Strict rate limiting, domain sanitization |
| `reporting.ts` | `buildExecutiveDossier`, `formatExportReport` | Multi-section business dossiers | Markdown formatting, citation linkage |
| `save_artifact.ts` | `saveSessionArtifact` | Session artifact persistence to disk/storage | Directory traversal protection |
| `schemas.ts` | Centralized Zod schemas | Shared tool parameter and response contracts | Strict schema enforcement |
| `social-media.ts` | `generateSocialMediaCampaign` | Multi-platform post creation (LinkedIn, X) | Tone moderation, length bounds |
| `stats.ts` | `calculateGrowthRate`, `computeUnitEconomics` | Unit economics (LTV, CAC, Runway, Burn Rate) | Zero-division protection, NaN guards |
| `tool-guard.ts` | `guardToolExecution`, `sanitizePrompt` | Security interception layer | Prompt injection filter, SSRF prevention |

---

## 3. Skills Inventory (`packages/skills/`)

Skills encapsulate domain intelligence, prompting templates, and deterministic reasoning flows:

| Skill Directory | Purpose & Domain Specialization | Primary Triggers |
|---|---|---|
| `adversarial-stress-tester` | Interrogates business hypotheses and exposes failure modes | Assumption stress test, risk review |
| `assumption-mapping` | Maps critical leap-of-faith assumptions in startup plans | Intake, business model canvas |
| `competitor-teardown` | Structured reverse-engineering of competitive offerings | Competitive intelligence, market analysis |
| `composio-integration` | Autonomous orchestration of external SaaS integrations | Action execution, tool calling |
| `decision-memo` | Generates rigorous board memos and decision frameworks | Boardroom deliberation, executive decisions |
| `evidence-quality-coach` | Audits data quality, citations, and confidence levels | Source evaluation, fact checking |
| `experiment-design-coach` | Guides founders in framing falsifiable hypotheses | Experimentation, pilot validation |
| `experiment-designer` | Builds comprehensive A/B and multivariate experiment plans | Growth experiments, CRO |
| `hr-interview-agent` | Conducts structured candidate interviews and evaluations | HR screening, talent acquisition |
| `icp-market-sizing` | Analyzes Ideal Customer Profiles and sizes serviceable markets | TAM/SAM calculations, ICP definition |
| `investor-pitch-coach` | Evaluates pitch decks and crafts fundraising narratives | Pitch review, investor readiness |
| `landing-page-agent` | Generates conversion-focused landing page specs and copy | Landing page creation, CRO audit |
| `market-research` | Synthesizes industry research, trends, and landscape reports | Market research, trend analysis |
| `outreach-composer` | Drafts personalized cold outreach campaigns across channels | B2B sales, outreach sequences |
| `pricing-sensitivity-coach`| Models price elasticity, packaging, and monetization | Pricing changes, tier design |
| `response-analyzer` | Analyzes qualitative survey and interview responses | Customer feedback, sentiment analysis |
| `social-media-agent` | Creates platform-optimized social media calendars and posts | Social strategy, brand distribution |
| `startup-intake` | YC-style 6-question structured founder diagnostic | Onboarding, discovery sprint |
| `startup-methodology` | Enforces Lean Startup and Customer Development frameworks | Methodology guidance, milestone tracking |
| `survey-designer` | Constructs unbiased customer validation surveys | Survey design, user research |
| `workflows` | Composable multi-step agent workflow pipelines | Autonomous task pipelines |

---

## 4. Skill Packs Inventory (`packages/skill-packs/`)

Certified Skill Packs group related skills, evidence models, and acceptance criteria into installable domain modules:

1. **`brand-identity`**:
   - `playbooks/`: Visual identity, messaging house, and tone guidelines.
   - `evidence-model.json`: Brand cohesion metrics and citation contracts.
   - `manifest.json`: Version `1.0.0`, dependencies, permissions.
2. **`business-health`**:
   - `playbooks/`: SaaS unit economics, runway modeling, and health scoring.
   - `evidence-model.json`: Financial formula mappings and metric bounds.
   - `manifest.json`: Version `1.0.0`, read-only financial data access.
3. **`customer-communication`**:
   - `playbooks/`: Omnichannel customer engagement and escalation matrix.
   - `evidence-model.json`: Tone adherence, sentiment thresholding.
   - `manifest.json`: Version `1.0.0`, notification integrations.
4. **`validation-copilot`**:
   - `playbooks/`: Hypotheses testing, customer interview synthesis, and pivot tracking.
   - `evidence-model.json`: Evidence-grounded verdict schema (`go`, `test_more`, `pivot`, `kill`).
   - `manifest.json`: Version `1.0.0`, session checkpointing.

---

## 5. Core Platform Engines (`apps/web/src/lib/`)

- **File Engine (`file-processor.ts`):** Universal file engine capable of reading, parsing, validating, and generating 8+ file formats (`.pdf`, `.docx`, `.xlsx`, `.csv`, `.json`, `.md`, `.txt`, `.html`). Hardened against RFC 5987 ByteString crashes, WinAnsi font errors, and CSV formula injection.
- **Agent Orchestrator (`agent/`):** Step execution runner, loop prevention, state persistence, and cancellation handlers.
- **Assistant Chat Engine (`assistant/`):** Streamed responses, real-time citation matching against database evidence, and tool dispatching.
- **Companion Memory & Hook (`companion/`):** Background asynchronous memory extractor (`executePostSessionHook`), conflict-detection DAL, and multi-tenant memory isolation.
- **Continuity Engine (`continuity/`):** Session state snapshots, incremental SSE reconnection, and resume tokens.
- **Hermas Multi-Agent Supervisor (`hermas/`):** High-level task routing, agent-to-agent delegation, and circuit breaking.
- **Security & Rate Limiting (`rate-limit.ts`, `tool-guard.ts`):** Upstash/memory sliding-window rate limiters, SSRF filters, regex prompt sanitizers.

---

## 6. API Route Topology (`apps/web/src/app/api/`)

- **Agent Endpoints:**
  - `POST /api/agent` (General multi-agent execution)
  - `POST /api/agent/hr` (HR screening execution)
  - `POST /api/agent/landing-page` (Landing page copy & spec generation)
  - `POST /api/agent/social-media` (Social media distribution generation)
  - `POST /api/agent/workflow` (Custom composite workflows)
- **Assistant & Companion:**
  - `POST /api/assistant/chat` (Streaming AI chat with tool calls & citations)
  - `GET /api/companion/memory` (Retrieve user/workspace long-term memory)
  - `PATCH /api/companion/memory/[id]` (Update/consolidate memory rows)
- **File Services:**
  - `POST /api/files/analyze` (Universal file inspection & structural analysis)
  - `POST /api/files/generate` (On-demand generation of documents/spreadsheets)
- **Admin & Governance:**
  - `/api/admin/overview`, `/api/admin/users`, `/api/admin/workspaces`, `/api/admin/ops/*` (RBAC-protected governance)
- **Prospects & Search:**
  - `POST /api/search` (Exa & web search)
  - `POST /api/startups/enrich` (Apollo & Snov enrichment)
