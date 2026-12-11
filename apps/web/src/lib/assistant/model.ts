// Assistant model layer: JSON tool-loop over Gemini primary + Groq fallback.
// Mirrors callAIWithFallback (agent/route.ts:362) — same key rotation, timeout,
// usage accounting, and JSON-extraction idioms — but returns a structured
// {reply, citations, tool_calls} envelope instead of a bare string, because
// callAIWithFallback returns Promise<string> and cannot carry tool calls.
// No new SDK capability: both providers return JSON text; the route executes
// tools server-side (never trusts model-proposed side effects blindly).

import { GoogleGenerativeAI } from "@google/generative-ai";
import { z } from "zod";
import { getGeminiKeys, getGroqKeys, isQuotaError } from "@/lib/provider-keys";
import { withTimeout } from "@/lib/timeout";
import { claimHasOwnedRowSupport, findUnsupportedFactualClaims } from "@/lib/utils";
// Gateway-owned zod contracts (single source of truth, spec §2): model.ts
// reuses all 11 via the relative packages/tools form (repo convention — no
// @tools alias) and overrides ONLY update_experiment's patch. Task 3 owns
// packages/tools/schemas.ts — names/families are never redefined here.
import {
  TOOL_NAMES as GATEWAY_TOOL_NAMES,
  TOOL_SCHEMAS as GATEWAY_SCHEMAS,
  UUID,
  type ToolName,
} from "../../../../../packages/tools/schemas.ts";
export type { ToolName };

// update_experiment patch is STRICT (I6): the old z.record passthrough let
// status/design typos flow to the DAL/DB. The patch shape mirrors the
// gateway update_experiment contract (schemas.ts: status enum + design
// unknown) plus assumption_id (Task 6b's 3-edit chain — the DAL
// ExperimentPatch persists it; createExperimentArgs in schemas.ts shapes it
// as UUID-nullable-optional). Unknown keys throw fail-closed (.strict()).
const updateExperimentPassthroughArgs = z.object({
  experiment_id: UUID,
  patch: z
    .object({
      status: z.enum(["draft", "approved", "running", "completed"]).optional(),
      design: z.unknown().optional(),
      assumption_id: UUID.nullable().optional(),
    })
    .strict(),
});

export const TOOL_SCHEMAS = {
  ...GATEWAY_SCHEMAS,
  update_experiment: updateExperimentPassthroughArgs,
} as const;

export type AssistantToolName = keyof typeof TOOL_SCHEMAS;

/** Tools that mutate or delete EXISTING user rows (vs additive tools that
 * only create). Destructive calls are never executed from chat directly —
 * the server emits them as proposals and the user confirms in the UI
 * (Project C). Additive tools execute immediately and offer undo instead.
 * Future delete_* tools (Project A) join this set and inherit the loop. */
export const DESTRUCTIVE_ASSISTANT_TOOLS: AssistantToolName[] = [
  "update_experiment",
  "composio_execute_action",
  "composio_remote_bash",
  "delegate_platform_agent",
];

export function isDestructiveAssistantTool(name: string): boolean {
  return (DESTRUCTIVE_ASSISTANT_TOOLS as string[]).includes(name);
}

export const TOOL_NAMES: AssistantToolName[] = GATEWAY_TOOL_NAMES;

export interface AssistantToolCall {
  name: AssistantToolName;
  args: Record<string, unknown>;
}

/** Strict-parse one model-proposed tool call; throws on unknown names/args. */
export function parseAssistantToolCall(
  name: string,
  args: unknown
): AssistantToolCall {
  const schema = (TOOL_SCHEMAS as Record<string, z.ZodTypeAny>)[name];
  if (!schema) throw new Error(`Unknown assistant tool: ${name}`);
  const parsed = schema.parse(args) as Record<string, unknown>;
  return { name: name as AssistantToolName, args: parsed };
}

export interface CitedRow {
  claim?: string;
  title?: string;
  value?: string;
  label?: string;
  source_url?: string;
  // Task 6c Step-4: grounding_status rides the adapter — dropping it
  // degrades unverified rows to `undefined`, which the URL-support check
  // treats as grounded.
  grounding_status?: string | null;
}

/** Adapter: heterogeneous grounded rows → the critic's {claim, source_url} shape. */
export function adaptCitedRows(
  rows: CitedRow[]
): Array<{ claim?: string; source_url?: string; grounding_status?: string | null }> {
  return rows.map((r) => ({
    claim: r.claim ?? r.title ?? r.value ?? r.label ?? "",
    source_url: r.source_url,
    grounding_status: r.grounding_status ?? null,
  }));
}

export interface CriticVerdict {
  blocked: boolean;
  unsupported: string[];
}

/** Verifier-as-critic: flagged draft → refusal + trace row (caller persists).
 * URL support covers evidence rows; owned-row support covers startups and
 * memories (no URL by nature) — a line passes on either. Only real http(s)
 * sources count as URLs: pseudo-sources like "memory" go through the
 * owned-row path so invented figures sharing a memory token stay blocked. */
export function criticScan(
  draft: string,
  adapted: Array<{ claim?: string; source_url?: string; grounding_status?: string | null }>
): CriticVerdict {
  const isHttp = (u: unknown): u is string =>
    typeof u === "string" && /^https?:\/\//i.test(u);
  const urlOnly = adapted.map((e) => ({
    claim: e.claim,
    source_url: isHttp(e.source_url) ? (e.source_url as string) : undefined,
    // Task 6c Step-4: carry grounding_status into the URL-support check so
    // unverified rows cannot back claims.
    grounding_status: e.grounding_status ?? null,
  }));
  // 6c-ownedpath: carry grounding_status into the owned-support check too —
  // dropping it let unverified rows back claims via the owned path although
  // the URL path rejects them. URL-less startup/memory rows arrive as null
  // (legacy grounded) and keep passing.
  const ownedRows = adapted.map((e) => ({
    claim: e.claim,
    grounding_status: e.grounding_status ?? null,
  }));
  const unsupported = findUnsupportedFactualClaims(draft, urlOnly).filter(
    (line) => !claimHasOwnedRowSupport(line, ownedRows)
  );
  return { blocked: unsupported.length > 0, unsupported };
}

function extractJson<T>(text: string, fallback: T): T {
  try {
    const m = text.match(/\{[\s\S]*\}|\[[\s\S]*\]/);
    if (m) return JSON.parse(m[0]) as T;
    return JSON.parse(text) as T;
  } catch {
    return fallback;
  }
}

export interface AssistantUsage {
  totalTokenCount?: number;
  promptTokenCount?: number;
  candidatesTokenCount?: number;
}

export interface AssistantTurn {
  role: "user" | "assistant";
  content: string;
}

export interface AssistantModelResult {
  reply: string;
  citations: Array<{ kind: string; id: string; label: string }>;
  toolCalls: AssistantToolCall[];
  usage: AssistantUsage[];
  dispatched: boolean;
}

/** Save trigger: without it the model never proposes save_memory on
 * "remember X" requests (live gap 2026-10-07: one proposal in all of prod
 * history). This sentence is the intended exception to the propose-no-tool
 * rule below — a remember-request IS its own authorization. The second
 * sentence (live gap 2026-10-09) allows ONE proactive save per turn for
 * durable user facts/preferences stated without being asked — never for
 * transient task content, and still subject to the critic + approval queue. */
export const SAVE_MEMORY_TRIGGER =
  "When the user asks you to remember, store, note, or keep a fact, preference, style, or episode about them or their work, propose a save_memory tool call in the same turn (kind + value of 1..500 chars, startup_id only when they name a project). This remember-request is the exception to the propose-no-tool rule. You may also proactively propose at most one save_memory per turn, without being asked, for a durable fact, preference, or style the user states about themselves or their work — never for transient task content. Never claim in reply that you saved, noted, or remembered anything — the server's tool card is the ONLY save confirmation; in reply say 'I'll save…' and let the tool result speak. A save claim without a matching save_memory call is a hallucination and will be rewritten server-side.";

export function buildAssistantSystemInstruction(systemPrompt: string, context: string): string {
  return `${systemPrompt.trim()}

You are a grounded product assistant. Reply ONLY with valid JSON:
{"reply": string, "citations": [{"kind": string, "id": string, "label": string}], "tool_calls": [{"name": string, "args": object}]}
Rules: every factual claim about the user's data MUST cite a row id from the context below; with no supporting rows, say so explicitly and propose no tool. When the user provides new inputs, metrics, updates, corrections, or instructions, actively listen, acknowledge, incorporate their updates, and reason with their stated numbers. ${SAVE_MEMORY_TRIGGER} Tools marked destructive or capable of external actions must be proposed normally — the server holds them for user confirmation instead of executing them directly.
Citation markers: inside "reply", mark each cited claim INLINE with a marker whose letter matches the citation kind — [S#] startup, [A#] assumption, [E#] evidence, [D#] decision, [M#] memory (numbered in order of first use: [S1], [E1]…). The "citations" array MUST contain one entry per marker with the identical label (e.g. label "S1" for marker [S1]) and the cited row's id. Available tools:
${toolCatalog()}
Workspace and conversation context:
${context}`;
}

/** Thrown only on pre-dispatch total outage (no provider returned bytes). */
export class AssistantOutageError extends Error {
  retryAfter = 60;
  constructor(message = "AI providers temporarily unavailable. Please retry shortly.") {
    super(message);
  }
}

const ASSISTANT_GEMINI_MODEL =
  process.env.GEMINI_ASSISTANT_MODEL ?? "gemini-2.0-flash-lite";
const ASSISTANT_GROQ_MODEL =
  process.env.GROQ_ASSISTANT_MODEL ?? "openai/gpt-oss-120b";
const ASSISTANT_CALL_TIMEOUT_MS = 45_000;

function toolCatalog(): string {
  // Task 6a advertised set (advertised === wired): every tool WITH an
  // executeAssistantToolCall branch is shown. update_experiment HAS a wired
  // executor (proposal → confirm flow); it stays advertised with a
  // destructive PROPOSAL-ONLY note — the server never executes it from chat.
  // Task 6b owns its scoping (cross-user experiment_id → 403) + retry
  // refusal (422 NOT_DESTRUCTIVE), NOT its advertisement: hiding it from the
  // catalog while the endpoint still confirms it would BE the wrong-card
  // window, and catalog omission is not a scoping fix. compare_projects
  // parses and has a delegate-wired branch (6a follow-up) but stays
  // UNADVERTISED (Task-7/8-owned analysis): chat proposals hit the
  // ownership denial before any consume, never the trailing-else guard.
  // (advertised ⊆ executed — reviewer asserts this; http.ts TOOL_OWNERS
  // matches this list exactly).
  const entry = (name: AssistantToolName, shape: object) => ({
    ...(shape as Record<string, unknown>),
    ...(isDestructiveAssistantTool(name)
      ? { destructive: true, note: "PROPOSAL ONLY — never executes directly; the user confirms first" }
      : {}),
  });
  return JSON.stringify(
    {
      run_validation: { idea: "string(1..2000)", uploaded_data: "optional" },
      save_memory: {
        kind: "fact|preference|style|episode|decision|insight|action_item",
        value: "string(1..500)",
        startup_id: "optional uuid",
      },
      create_experiment: {
        startup_id: "uuid",
        assumption_id: "optional uuid",
        type: "interview|survey|landing_page|presale",
        design: "object",
        status: "optional draft|approved|running|completed",
      },
      navigate: { startup_id: "uuid" },
      update_experiment: entry("update_experiment", {
        experiment_id: "uuid",
        patch: "{status?, design?, assumption_id?}",
      }),
      get_report_link: { startup_id: "uuid" },
      export_startup_csv: { startup_id: "uuid" },
      get_portfolio_summary: {},
      export_portfolio_csv: {},
      get_portfolio_status: {},
      stress_test_thesis: {
        startup_id: "uuid",
        attack_vectors: "optional array of status_quo_inertia|unit_economics_fragility|distribution_bottleneck|regulatory_pdpl_kill|big_tech_commoditization",
        intensity: "optional rigorous|brutal",
      },
      audit_landing_page: {
        url: "url",
        focus_elements: "optional array of 5_second_clarity|value_prop_sharpness|social_proof_audit|cta_friction_check|copy_credibility",
      },
      simulate_customer_panel: {
        startup_id: "uuid",
        panel_size: "optional number(3..5)",
        simulation_scenario: "pricing_pushback|switching_inertia|feature_prioritization|pitch_reaction",
      },
      plan_task: {
        title: "string(1..300)",
        description: "optional string",
        steps: "array of {title: string, description?: string} (1..10 steps)",
        startup_id: "optional uuid",
      },
      update_task_step: {
        task_id: "uuid",
        step_id: "string(e.g. step_1)",
        status: "pending|in_progress|completed|failed|skipped",
        result: "optional string",
      },
      composio_search_tools: {
        query: "string — search 1000+ app tools by use case (e.g. send email via gmail, create github issue, post to slack, sync crm)",
      },
      composio_manage_connection: {
        toolkits: "array of strings — app slugs to connect or check (e.g. [\"github\", \"slack\", \"gmail\", \"notion\", \"hubspot\"])",
      },
      composio_execute_action: {
        tool_slug: "string — exact Composio tool slug to run (e.g. GITHUB_CREATE_AN_ISSUE, SLACK_SEND_MESSAGE)",
        arguments: "object — parameter payload matching tool schema",
        connected_account_id: "optional string",
      },
      composio_list_toolkits: {
        category: "optional string",
        search: "optional string",
        limit: "optional number(1..50)",
      },
      composio_remote_bash: {
        command: "string — shell command to execute in secure Composio remote sandbox",
      },
      delegate_platform_agent: {
        agent_id: "decision_compass|landing_page|media_360|real_estate|social_media|tax_relief|hr|workflow",
        actions: {
          decision_compass: "analyze_strategic_options|run_swot_analysis|build_okr_alignment|compute_cost_benefit|run_sensitivity_analysis|collect_stakeholder_votes|track_decision_outcome|simulate_monte_carlo",
          landing_page: "generate_landing_page|audit_conversion|record_lead_capture|generate_ab_variant|compute_conversion_metrics",
          media_360: "analyze_sentiment|detect_crisis_signal|compute_share_of_voice|ingest_ads_campaign|compute_ads_roi|monitor_brand_mentions|schedule_monitoring_job",
          real_estate: "find_comparables|compute_cma_value|compute_cap_rate_value|compute_dcf_value|compute_replacement_cost|aggregate_valuation|assess_investment_risk",
          social_media: "extract_brand_voice|generate_platform_post|build_content_calendar|analyze_engagement|draft_auto_reply",
          tax_relief: "lookup_tax_rules|identify_applicable_reliefs|compute_tax_liability|parse_financial_document|generate_compliance_calendar",
          hr: "write_job_description|build_question_bank|validate_question|score_response|synthesize_feedback|draft_offer_letter",
          workflow: "run_full_launch_workflow (payload: {timeout_ms?: number}; requires a selected company)",
        },
        payload: "The exact arguments required by the chosen action; use only user-provided or workspace-grounded data.",
        note: "Specialist work is routed through its platform API and requires your confirmation before execution.",
      },
    },
    null,
    2
  );
}

interface Envelope {
  reply?: unknown;
  citations?: unknown;
  tool_calls?: unknown;
}

function normalizeEnvelope(raw: string): {
  reply: string;
  citations: AssistantModelResult["citations"];
  toolCalls: AssistantToolCall[];
} {
  const env = extractJson<Envelope>(raw, {});
  const reply = typeof env.reply === "string" ? env.reply : "";
  const citations = Array.isArray(env.citations)
    ? (env.citations as Array<{ kind: string; id: string; label: string }>)
    : [];
  const toolCalls: AssistantToolCall[] = [];
  if (Array.isArray(env.tool_calls)) {
    for (const tc of env.tool_calls as Array<{ name: string; args: unknown }>) {
      // Strict: one malformed tool call fails the turn, never half-executes.
      toolCalls.push(parseAssistantToolCall(tc.name, tc.args));
    }
  }
  return { reply, citations, toolCalls };
}

/**
 * Single tool-loop turn: model proposes reply + citations + tool calls as JSON.
 * Gemini primary (key rotation on quota) → Groq fallback (json_object mode).
 * Throws AssistantOutageError on total pre-dispatch outage (caller refunds quota).
 */
export async function callAssistantWithTools(args: {
  systemPrompt: string;
  context: string;
  history: AssistantTurn[];
  message: string;
  usageAcc?: AssistantUsage[];
}): Promise<AssistantModelResult> {
  const systemInstruction = buildAssistantSystemInstruction(args.systemPrompt, args.context);
  const historyText = args.history
    .map((t) => `${t.role === "user" ? "User" : "Assistant"}: ${t.content}`)
    .join("\n");
  const fullPrompt = `${historyText}\nUser: ${args.message}\nAssistant JSON:`;

  const geminiKeys = getGeminiKeys();
  if (geminiKeys.length > 0) {
    let lastErr: unknown = null;
    for (let i = 0; i < geminiKeys.length; i++) {
      try {
        const client = new GoogleGenerativeAI(geminiKeys[i]);
        const model = client.getGenerativeModel({
          model: ASSISTANT_GEMINI_MODEL,
          systemInstruction,
          generationConfig: { responseMimeType: "application/json" },
        });
        const result = await withTimeout(
          model.generateContent(fullPrompt),
          ASSISTANT_CALL_TIMEOUT_MS,
          "gemini:assistant"
        );
        const um = (
          result.response as unknown as {
            usageMetadata?: AssistantUsage;
          }
        )?.usageMetadata;
        if (um && typeof um.totalTokenCount === "number" && um.totalTokenCount > 0) {
          args.usageAcc?.push({
            totalTokenCount: um.totalTokenCount,
            promptTokenCount: um.promptTokenCount,
            candidatesTokenCount: um.candidatesTokenCount,
          });
        }
        const text = result.response.text();
        if (text && text.trim().length > 0) {
          const { reply, citations, toolCalls } = normalizeEnvelope(text);
          return { reply, citations, toolCalls, usage: args.usageAcc ?? [], dispatched: true };
        }
        lastErr = new Error("Gemini returned empty text");
      } catch (err) {
        lastErr = err;
        if (!isQuotaError(err) || i === geminiKeys.length - 1) break;
        await new Promise((r) => setTimeout(r, Math.min(2000 * (i + 1), 8000)));
      }
    }
    void lastErr;
  }

  const groqKeys = getGroqKeys();
  if (groqKeys.length > 0) {
    let lastErr: unknown = new Error("Groq unavailable for assistant");
    for (let attempt = 0; attempt < 3; attempt++) {
      const key = groqKeys[attempt % groqKeys.length];
      if (attempt > 0) await new Promise((r) => setTimeout(r, 500 * 2 ** (attempt - 1)));
      try {
        const res = await fetch("https://api.groq.com/openai/v1/chat/completions", {
          method: "POST",
          headers: {
            Authorization: `Bearer ${key}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            model: ASSISTANT_GROQ_MODEL,
            response_format: { type: "json_object" },
            messages: [
              { role: "system", content: `${systemInstruction} You MUST reply ONLY with valid JSON.` },
              { role: "user", content: fullPrompt },
            ],
            temperature: 0.2,
          }),
          signal: AbortSignal.timeout(30_000),
        });
        if (res.status === 429 || res.status >= 500 || res.status === 401) {
          lastErr = Object.assign(new Error(`Groq ${res.status} for assistant`), {
            status: res.status,
          });
          continue;
        }
        if (!res.ok)
          throw Object.assign(new Error(`Groq ${res.status} for assistant`), {
            status: res.status,
          });
        const data = await res.json();
        const u = data?.usage;
        if (typeof u?.total_tokens === "number") {
          args.usageAcc?.push({
            totalTokenCount: u.total_tokens,
            promptTokenCount: u.prompt_tokens,
            candidatesTokenCount: u.completion_tokens,
          });
        }
        const content: string | undefined = data?.choices?.[0]?.message?.content;
        if (content && content.trim().length > 0) {
          const { reply, citations, toolCalls } = normalizeEnvelope(content);
          return { reply, citations, toolCalls, usage: args.usageAcc ?? [], dispatched: true };
        }
        lastErr = new Error("Groq returned empty content");
      } catch (err) {
        lastErr = err;
      }
    }
    void lastErr;
  }

  throw new AssistantOutageError();
}
