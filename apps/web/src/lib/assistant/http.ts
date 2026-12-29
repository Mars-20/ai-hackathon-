// Assistant chat HTTP handlers (companion http.ts pattern: handlers own the
// logic with injected deps; routes are thin wrappers).
//
// Response contract: pre-persist denials return JSON (400/402/403/409/422/429,
// 401 handled by routes/e2e); everything at/after persistence streams SSE
// (token/tool/done/error) with HTTP 200 so the client's streaming loop has
// one shape to parse.

import { z } from "zod";
import type { SupabaseClient } from "@supabase/supabase-js";
import { resolveAgentGate, type EntitlementStatus } from "@/lib/entitlements";
import { checkRateLimit } from "@/lib/rate-limit";
import { extractUsageCost, recordSpendAsync } from "@/lib/cost";
import { analyzeSurveyResponses, type SurveyQuestion } from "@/lib/surveys";
import { createManualMemory, getCompiledContext } from "@/lib/companion/dal";
import { containsBlockedSecret, containsBlockedSecretInArgs } from "@/lib/companion/scans";
import { resolveEffectiveWorkspaceId } from "@/lib/agent-workspace";
import { resolveOrder, stagePosition } from "@/lib/progress/tracks";
import {
  adaptCitedRows,
  AssistantOutageError,
  callAssistantWithTools,
  criticScan,
  isDestructiveAssistantTool,
  parseAssistantToolCall,
  type AssistantToolCall,
} from "./model";
import {
  consumeOne,
  checkFamilyAdvisory,
  consumeFamily,
  getDailyQuota,
  refundOne,
  secondsToUtcMidnight,
} from "./quota";
import {
  createExperiment,
  deleteExperiment,
  ExperimentError,
  updateExperiment,
} from "@/lib/experiments";
import {
  PROPOSED_ACTION_PREFIX,
  EXECUTING_ACTION_PREFIX,
  UNDONE_SUFFIX,
  packToolArgsForPersist,
  shapeToolCard,
  unpackPersistedToolArgs,
  type DeterministicPayload,
} from "@/lib/assistant/cards";
import {
  resolveLocale,
  systemPromptFor,
  type AiLocale,
} from "@/lib/ai-locale";
import {
  planTask,
  updateTaskStep,
  autoSaveDecisionMemory,
} from "./task-planner";
import { buildAssistantSessionSummary } from "./session-context";
import type { PlatformAgentCall, PlatformAgentDelegate } from "./agent-delegation";
import type {
  ImprovementRecorder,
  SessionContextLoader,
  SessionContextPoint,
} from "@/lib/hermas/wiring";
// Gateway-owned contracts (single source, spec §2): families + executor fns
// live in packages/tools (repo convention — relative form, no @tools alias,
// same as model.ts). http.ts owns ONLY the call-site adapter (toGuardDb) and
// the gateway order (ownership → rate → parse → family-consume → execute).
import {
  FAMILY_OF,
  TOOL_SCHEMAS,
  type ToolFamily,
  type ToolName,
} from "../../../../../packages/tools/schemas.ts";
import {
  exportPortfolioCsv,
  exportStartupCsv,
  getPortfolioSummary,
  getReportLink,
} from "../../../../../packages/tools/reporting.ts";
import {
  clampDepth,
  collectReportEvidence,
  getPortfolioStatus,
  truncateAnalysisContext,
} from "../../../../../packages/tools/analysis.ts";
import {
  stressTestThesis,
  auditLandingPage,
  simulateCustomerPanel,
} from "../../../../../packages/tools/adversarial.ts";
import {
  executeComposioAction,
  executeComposioRemoteBash,
  listComposioToolkits,
  manageComposioConnections,
  searchComposioTools,
} from "../../../../../packages/tools/composio.ts";
import type { GuardDb, GuardQuery } from "../../../../../packages/tools/tool-guard.ts";
// Task 6c Step-3: single composition point for user-content→prompt
// insertions (sanitize → 500-char cap → <untrusted> boundary).
import { sanitizeForPrompt, toUntrustedField } from "../../../../../packages/tools/tool-guard.ts";
// NOTE (GW3): escapeHtml lives in @/lib/companion/escape but is NO LONGER
// used on the SSE wire — tool result/denial summaries travel raw and cards
// render via React auto-escape. Re-adding a wire pre-escape reintroduces
// the literal-&lt; bug; only do so alongside a raw-HTML sink audit.

const UUID = z.string().uuid();
const MESSAGE_MAX = 4000;
const REPLY_MAX = 8000;
const THREAD_CAP = 200;
const HISTORY_TURNS = 20;

const postSchema = z.object({
  conversation_id: UUID.optional(),
  client_message_id: UUID,
  message: z.string().min(1).max(MESSAGE_MAX),
  workspace_id: UUID.optional(),
  locale: z.enum(["ar", "en"]).optional(),
});

const CITATION_KINDS = new Set([
  "startup",
  "assumption",
  "evidence",
  "decision",
  "memory",
]);

/**
 * The Pack the assistant belongs to.
 *
 * The assistant is the Validation Copilot surface, so its signals are recorded
 * against that Pack — `improvement_signals.pack_id` references a registered
 * Pack.
 */
const ASSISTANT_PACK_ID = "validation-copilot";

/** The tool name recorded for an assistant turn. */
const ASSISTANT_TOOL_NAME = "assistant_chat";

export interface StartupBrief {
  id: string;
  name: string;
  one_liner: string | null;
  domain: string | null;
  stage: string | null;
  stage_track?: string | null;
  stage_order?: Array<{ key: string; label: string }> | null;
}

export interface AssistantTools {
  saveMemory(
    userId: string,
    args: { kind: string; value: string; startup_id?: string }
  ): Promise<{ id: string; deterministic?: DeterministicPayload }>;
  createExperiment(
    userId: string,
    args: Record<string, unknown>
  ): Promise<{ id: string; deterministic?: DeterministicPayload }>;
  updateExperiment(
    userId: string,
    args: Record<string, unknown>
  ): Promise<{ id: string; deterministic?: DeterministicPayload }>;
  runValidation(
    userId: string,
    args: { idea: string; uploaded_data?: unknown }
  ): Promise<{ startup_id: string; deterministic?: DeterministicPayload }>;
  getReportLink(
    userId: string,
    args: { startup_id: string }
  ): Promise<{ url: string }>;
  exportStartupCsv(
    userId: string,
    args: { startup_id: string }
  ): Promise<{ url: string; deterministic?: DeterministicPayload }>;
  getPortfolioSummary(
    userId: string
  ): Promise<{ summary: string; deterministic?: DeterministicPayload }>;
  exportPortfolioCsv(
    userId: string
  ): Promise<{ url: string; deterministic?: DeterministicPayload }>;
  getPortfolioStatus(userId: string): Promise<{ summary: string }>;
  compareProjects(
    userId: string,
    args: { startup_ids: string[]; depth?: "quick" | "deep" },
    rawMessage?: string
  ): Promise<{ summary: string }>;
  planTask(
    userId: string,
    args: {
      title: string;
      description?: string;
      steps: Array<{ title: string; description?: string }>;
      startup_id?: string;
    }
  ): Promise<{ id: string; deterministic?: DeterministicPayload }>;
  updateTaskStep(
    userId: string,
    args: {
      task_id: string;
      step_id: string;
      status: "pending" | "in_progress" | "completed" | "failed" | "skipped";
      result?: string;
    }
  ): Promise<{ id: string; status: string; progress: number; deterministic?: DeterministicPayload }>;
  stressTestThesis(
    userId: string,
    args: {
      startup_id: string;
      attack_vectors?: Array<"status_quo_inertia" | "unit_economics_fragility" | "distribution_bottleneck" | "regulatory_pdpl_kill" | "big_tech_commoditization">;
      intensity?: "rigorous" | "brutal";
    }
  ): Promise<{ summary: string; deterministic?: DeterministicPayload }>;
  auditLandingPage(
    args: {
      url: string;
      focus_elements?: Array<"5_second_clarity" | "value_prop_sharpness" | "social_proof_audit" | "cta_friction_check" | "copy_credibility">;
    }
  ): Promise<{ summary: string; deterministic?: DeterministicPayload }>;
  simulateCustomerPanel(
    userId: string,
    args: {
      startup_id: string;
      panel_size?: number;
      simulation_scenario: "pricing_pushback" | "switching_inertia" | "feature_prioritization" | "pitch_reaction";
    }
  ): Promise<{ summary: string; deterministic?: DeterministicPayload }>;
  composioSearchTools(
    userId: string,
    args: { query: string }
  ): Promise<{ summary: string; deterministic?: DeterministicPayload }>;
  composioManageConnection(
    userId: string,
    args: { toolkits: string[] }
  ): Promise<{ summary: string; redirect_url?: string; deterministic?: DeterministicPayload }>;
  composioExecuteAction(
    userId: string,
    args: { tool_slug: string; arguments?: Record<string, unknown>; connected_account_id?: string }
  ): Promise<{ summary: string; deterministic?: DeterministicPayload }>;
  composioListToolkits(
    userId: string,
    args: { category?: string; search?: string; limit?: number }
  ): Promise<{ summary: string; deterministic?: DeterministicPayload }>;
  composioRemoteBash(
    userId: string,
    args: { command: string }
  ): Promise<{ summary: string; deterministic?: DeterministicPayload }>;
  delegatePlatformAgent?(
    userId: string,
    call: PlatformAgentCall
  ): Promise<{ summary: string; result: unknown }>;
}

export interface AssistantGrounding {
  compiled(userId: string, message: string): Promise<string>;
  startups(userId: string): Promise<StartupBrief[]>;
}

// ---- Gateway systems-map (Task 6a, single-flight) ----
// Families are NEVER redefined here: FAMILY_OF (packages/tools/schemas.ts)
// is the single source. Owners name the task that wires the executor.
// advertised === wired: every tool WITH an executeAssistantToolCall branch
// runs from CHAT (the model is shown toolCatalog in model.ts and a direct
// proposal for anything else hits the ownership denial, consuming nothing).
// compare_projects parses (Task 5 schemas) and has a thin defaultTools
// delegate (6a follow-up; analysis extensions stay Task-7/8-owned), but it
// is the SOLE unadvertised tool: the model is never shown it (toolCatalog
// in model.ts), chat proposals hit the ownership denial below, and retry
// still denies via hasToolExecutor (consumes nothing). Only direct
// executeAssistantToolCall callers reach the delegate branch.
// update_experiment HAS an executor (proposal → confirm flow) and stays
// ADVERTISED with a destructive PROPOSAL-ONLY catalog note: hiding it while
// the endpoint still confirms it would be the wrong-card window the brief
// forbids (advertised === wired, reviewer asserts advertised ⊆ executed).
// Cross-user safety does NOT depend on hiding: the executor
// (@/lib/experiments updateExperiment) calls assertOwnsStartup(userId, …)
// and throws on foreign experiment_ids. Task 6b owns scoping polish
// (cross-user experiment_id → 403 card) + retry refusal (NOT_DESTRUCTIVE).
// Wired-vs-advertised (6a + 6a-followup): 10 advertised (executors +
// catalog), compare_projects delegate-wired but gated-denied (owner 7/8)
// as the sole unadvertised tool.
type ToolOwner = "tools-gateway" | "task-7/8";

const TOOL_OWNERS: Record<ToolName, { owner: ToolOwner; advertised: boolean }> = {
  save_memory: { owner: "tools-gateway", advertised: true },
  create_experiment: { owner: "tools-gateway", advertised: true },
  update_experiment: { owner: "tools-gateway", advertised: true },
  run_validation: { owner: "tools-gateway", advertised: true },
  navigate: { owner: "tools-gateway", advertised: true },
  get_report_link: { owner: "tools-gateway", advertised: true },
  export_startup_csv: { owner: "tools-gateway", advertised: true },
  get_portfolio_summary: { owner: "tools-gateway", advertised: true },
  export_portfolio_csv: { owner: "tools-gateway", advertised: true },
  get_portfolio_status: { owner: "tools-gateway", advertised: true },
  compare_projects: { owner: "task-7/8", advertised: false },
  stress_test_thesis: { owner: "tools-gateway", advertised: true },
  audit_landing_page: { owner: "tools-gateway", advertised: true },
  simulate_customer_panel: { owner: "tools-gateway", advertised: true },
  plan_task: { owner: "tools-gateway", advertised: true },
  update_task_step: { owner: "tools-gateway", advertised: true },
  composio_search_tools: { owner: "tools-gateway", advertised: true },
  composio_manage_connection: { owner: "tools-gateway", advertised: true },
  composio_execute_action: { owner: "tools-gateway", advertised: true },
  composio_list_toolkits: { owner: "tools-gateway", advertised: true },
  composio_remote_bash: { owner: "tools-gateway", advertised: true },
  delegate_platform_agent: { owner: "tools-gateway", advertised: true },
};

function familyOfTool(name: string): ToolFamily {
  return FAMILY_OF[name as ToolName];
}

function isAdvertisedTool(name: string): boolean {
  return (TOOL_OWNERS as Record<string, { advertised: boolean }>)[name]?.advertised === true;
}

function ownerOfTool(name: string): string {
  return (
    (TOOL_OWNERS as Record<string, { owner: string }>)[name]?.owner ?? "unassigned"
  );
}

/** Advertised tool names (Task 6a parity lock): the reviewer asserts
 * advertised ⊆ executed — catalog entries must equal this list exactly, so
 * a catalog/ownership drift fails loudly instead of opening a wrong-card
 * window (model shown a tool the chat gate denies). */
export function advertisedToolNames(): ToolName[] {
  return (Object.keys(TOOL_OWNERS) as ToolName[]).filter(isAdvertisedTool);
}

/** Endpoint executability (matches advertisement: all 10 advertised tools
 * have an executeAssistantToolCall branch). Retry/confirm act on persisted
 * USER rows (card clicks), not model output: the gated-denied
 * compare_projects delegate (until Task 7/8) and unknown names are denied
 * with zero consume. The trailing-else guard in executeAssistantToolCall
 * is the second net if this list drifts. */
function hasToolExecutor(name: string): boolean {
  return (
    (FAMILY_OF as Record<string, unknown>)[name] !== undefined &&
    name !== "compare_projects"
  );
}

/** Thrown by the trailing-else guard for unknown / still-unwired tools.
 * Callers render a deterministic unadvertised card — never a wrong-card
 * fallback, never a quota consume. */
export class UnadvertisedToolError extends Error {
  readonly tool: string;
  readonly owner: string;
  constructor(tool: string, owner: string) {
    super(`Tool '${tool}' is not advertised (owner: ${owner})`);
    this.name = "UnadvertisedToolError";
    this.tool = tool;
    this.owner = owner;
  }
}

/** Per-row retry mutex (Task 6b, split-brain serialization): concurrent
 * retries of the SAME failed row share one execution — the leader runs
 * retryToolRow while waiters await its Response and return a clone (Response
 * bodies are single-use, so sharing without clone would break the second
 * reader). Keyed by tool-row message_id (globally unique UUIDs). Retries
 * persist a NEW row and never mutate the source, so waiters always observe
 * the same failed row the leader executed. Single-instance safe ONLY: two
 * server processes hold separate Maps and can still double-execute — the
 * window is small (one RPC round-trip) and the consequence is bounded (one
 * extra success row, zero extra consume, executor-side idempotency still
 * applies where the tool has it). A distributed lock is explicitly deferred
 * (no new infra for a card-click endpoint). */
const retryInflight = new Map<string, Promise<Response>>();

/** Per-tool-call limiter bucket (Task 6a): 10 tool calls/min/user across the
 * chat loop + tools endpoint. checkRateLimit defaults (RATE_MAX 10, 60s
 * window) apply — the NEW limiter is this key namespace, created here. */
function toolRateKey(userId: string): string {
  return `assistant-tools:${userId}`;
}

async function checkToolRate(
  ctx: AssistantHttpContext
): Promise<{ limited: boolean; retryAfter: number }> {
  const rate = ctx.rate ?? (async (key: string) => checkRateLimit({ key }));
  return rate(toolRateKey(ctx.userId));
}

/** Ownership errors from the experiments DAL (ExperimentError carries
 * .code; duck-typed check covers throws reconstructed across layers). */
function isExperimentOwnershipError(err: unknown): boolean {
  if (err instanceof ExperimentError) return err.code === "NOT_OWNED";
  return (
    typeof err === "object" &&
    err !== null &&
    (err as { code?: unknown }).code === "NOT_OWNED"
  );
}

/** Pinned denial JSON (Task 6a): reuses the existing assistant_quota banner
 * (plans/page.tsx:35 shows on reason=assistant_quota); no page change. */
const PLANS_QUOTA_URL = "/plans?reason=assistant_quota";

const DENIAL_ERRORS = {
  RATE_LIMITED: "Too many tool calls — slow down and retry shortly",
  FAMILY_QUOTA: "Tool family quota exhausted — renews tomorrow",
  SECRET_IN_ARGS: "Tool arguments contain a blocked secret",
  UNAVAILABLE: "This tool is not available yet",
} as const;

type DenialCode = keyof typeof DENIAL_ERRORS;

function denialJson(code: DenialCode, retryAfter: number, status: number): Response {
  return json(
    { error: DENIAL_ERRORS[code], code, retryAfter, plans_url: PLANS_QUOTA_URL },
    status,
    retryAfter > 0 ? retryAfter : undefined
  );
}

/** Best-effort stringify for the pre-parse secrets sweep (model output is
 * untrusted; circular/BigInt args sweep as "" and fail at parse instead). */
function argsTextForSweep(args: unknown): string {
  try {
    return JSON.stringify(args ?? null);
  } catch {
    return "";
  }
}

export interface AssistantHttpContext {
  userId: string;
  /** Trusted workspace selected by the authenticated caller (never from chat input). */
  workspaceId?: string | null;
  /** Optional company selection, validated against that workspace in the route. */
  startupId?: string | null;
  /** Secure server-side adapter for existing specialist agent routes. */
  delegateAgent?: PlatformAgentDelegate;
  /** User-scoped client (RLS). */
  db: SupabaseClient;
  /** Service-role client (quota RPCs, entitlement reads). */
  admin: SupabaseClient;
  entitlement: EntitlementStatus | null;
  quotaMax: number;
  /** Raw NEXT_LOCALE cookie value (route layer reads it via await cookies()). */
  cookieLocale?: string | null;
  nowMs?: () => number;
  rate?: (key: string) => Promise<{ limited: boolean; retryAfter: number }>;
  modelCaller?: typeof callAssistantWithTools;
  grounding?: AssistantGrounding;
  tools?: AssistantTools;
  spend?: (key: string, usd: number) => Promise<unknown>;
  /**
   * Loads the continuity context of a new session (Req 5.2).
   *
   * Injected so the assistant never reaches the Continuity Layer itself.
   */
  loadSessionContext?: SessionContextLoader;
  /**
   * Records the outcome of the turn in the Self-Improvement Pipeline
   * (Req 6.1, 6.3).
   */
  improvement?: ImprovementRecorder;
}

/** PII redaction for persisted chat content (emails + long digit sequences). */
export function redactPii(s: string): string {
  return s
    .replace(
      /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi,
      "[redacted-email]"
    )
    .replace(/\+?\d[\d\s-]{7,}\d/g, "[redacted-phone]");
}

const GATE_MESSAGES: Record<AiLocale, Record<string, string>> = {
  ar: {
    TRIAL_CONSUMED: "انتهت تجربتك المجانية — اشترك لمواصلة العمل",
    SUBSCRIPTION_REQUIRED: "هذا الإجراء يتطلب اشتراكًا",
    ACCOUNT_PAUSED: "حسابك موقوف مؤقتًا — راجع الإدارة",
  },
  en: {
    TRIAL_CONSUMED: "Your free trial has ended. Subscribe to continue.",
    SUBSCRIPTION_REQUIRED: "This action requires a subscription.",
    ACCOUNT_PAUSED: "Your account is paused. Contact an administrator.",
  },
};

function json(body: unknown, status: number, retryAfter?: number): Response {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (typeof retryAfter === "number") headers["Retry-After"] = String(retryAfter);
  return new Response(JSON.stringify(body), { status, headers });
}

function sse(events: unknown[]): Response {
  const text = events.map((e) => `data: ${JSON.stringify(e)}\n\n`).join("");
  return new Response(text, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache",
      Connection: "keep-alive",
    },
  });
}

function chunk(text: string, size = 60): string[] {
  const out: string[] = [];
  for (let i = 0; i < text.length; i += size) out.push(text.slice(i, i + size));
  return out;
}

interface ConvRow {
  id: string;
  user_id: string;
  title: string;
  workspace_id?: string | null;
  startup_id?: string | null;
}

/** Owned evidence rows for the critic (claim + source_url + grounding_status,
 * capped). Task 6c Step-4: grounding_status MUST ride along — without it an
 * unverified row arrives as `undefined` and claimHasUrlSupport treats it as
 * grounded. No new column (migration 20261009_add_evidence_grounding_status). */
async function ownedEvidenceRows(
  ctx: AssistantHttpContext
): Promise<Array<{ claim: string; source_url: string; grounding_status?: string | null }>> {
  try {
    const { data: owned } = (await ctx.db
      .from("startups")
      .select("id")
      .eq("owner_id", ctx.userId)
      .limit(50)) as unknown as { data: Array<{ id: string }> | null };
    const ids = (owned ?? []).map((s) => s.id);
    if (ids.length === 0) return [];
    const { data: rows } = (await ctx.db
      .from("evidence")
      .select("claim,source_url,grounding_status")
      .in("startup_id", ids)
      .limit(100)) as unknown as {
      data: Array<{ claim: string; source_url: string | null; grounding_status?: string | null }> | null;
    };
    return (rows ?? [])
      .filter((r) => typeof r.claim === "string" && typeof r.source_url === "string" && r.source_url.length > 0)
      .map((r) => ({ claim: r.claim, source_url: r.source_url as string, grounding_status: r.grounding_status ?? null }));
  } catch {
    return [];
  }
}

async function recentSurveyContext(
  ctx: AssistantHttpContext,
  startupIds: string[],
): Promise<{ text: string; claims: string[] }> {
  if (startupIds.length === 0) return { text: "", claims: [] };
  try {
    const { data: surveys, error: surveyError } = await ctx.db.from("surveys")
      .select("id,title,questions,startup_id")
      .in("startup_id", startupIds.slice(0, 20))
      .order("created_at", { ascending: false }).limit(5);
    if (surveyError || !surveys?.length) return { text: "", claims: [] };
    const ids = surveys.map((survey) => survey.id);
    const { data: responses, error: responseError } = await ctx.db.from("survey_responses")
      .select("survey_id,answers")
      .in("survey_id", ids)
      .order("created_at", { ascending: false }).limit(50);
    if (responseError || !responses?.length) return { text: "", claims: [] };
    const claims: string[] = [];
    const lines: string[] = [];
    for (const survey of surveys) {
      const related = responses.filter((response) => response.survey_id === survey.id);
      if (related.length === 0) continue;
      lines.push(`Survey for startup ${survey.startup_id}: ${toUntrustedField(redactPii(String(survey.title)))}; ${related.length} recent responses sampled.`);
      const analysis = analyzeSurveyResponses(
        Array.isArray(survey.questions) ? survey.questions as SurveyQuestion[] : [], related,
      );
      for (const item of analysis.slice(0, 8)) {
        const line = `${item.question_text}: ${item.answer_count} answers; examples: ${item.examples.join(" | ")}`;
        lines.push(toUntrustedField(line));
        claims.push(line);
      }
    }
    return { text: lines.join("\n"), claims };
  } catch {
    return { text: "", claims: [] };
  }
}

/** Owned startup claims for the critic (name + one-liner + stage + position
 * ordinal). Read fresh from the DB at critic time like evidence/memories —
 * the grounding object may be stale or stubbed. The stage/position text is
 * what makes a grounded "(1/4)" matchable (live regression 2026-10-09). */
async function ownedStartupRows(ctx: AssistantHttpContext): Promise<string[]> {
  try {
    const extended = (await ctx.db
      .from("startups")
      .select("name,one_liner,stage,stage_track,stage_order")
      .eq("owner_id", ctx.userId)
      .limit(50)) as unknown as { data: StartupBrief[] | null };
    const rows = (extended.data ?? []) as StartupBrief[];
    return rows
      .filter((s) => typeof s.name === "string")
      .map((s) => {
        const order = resolveOrder(
          s.stage_track ?? null,
          (s.stage_order ?? null) as Array<{ key: string; label: string }> | null,
        );
        const pos = stagePosition(order, s.stage ?? "idea");
        const position = pos >= 0 ? ` stage ${pos + 1}/${order.length}` : "";
        return `${s.name}: ${s.one_liner ?? ""} ${s.stage ?? ""}${position}`;
      });
  } catch {
    return [];
  }
}

/** Approved memory values for the critic. Memories carry no URL, so they
 * are keyed with source "memory" — claimHasUrlSupport only needs a truthy
 * source plus token overlap. Live regression 2026-10-07: a just-saved
 * memory cited as [M1] was critic-blocked because the adapted rows
 * excluded memories entirely, so saved memories could never be quoted. */
async function ownedMemoryRows(
  ctx: AssistantHttpContext
): Promise<Array<{ claim: string; source_url: string }>> {
  try {
    const { data: rows } = (await ctx.db
      .from("companion_memory")
      .select("value")
      .eq("user_id", ctx.userId)
      .eq("status", "approved")
      .order("created_at", { ascending: false })
      .limit(200)) as unknown as {
      data: Array<{ value: unknown }> | null;
    };
    return (rows ?? [])
      .filter((r) => typeof r.value === "string" && r.value.length > 0)
      .map((r) => ({ claim: r.value as string, source_url: "memory" }));
  } catch {
    return [];
  }
}

interface Row {
  [k: string]: unknown;
}

async function getOwnedConversation(
  db: SupabaseClient,
  userId: string,
  id: string
): Promise<ConvRow | null> {
  const { data } = await db
    .from("assistant_conversations")
    .select("id,user_id,title,workspace_id,startup_id")
    .eq("id", id)
    .eq("user_id", userId)
    .maybeSingle();
  return (data as unknown as ConvRow | null) ?? null;
}

async function defaultGrounding(userId: string, db: SupabaseClient, workspaceId?: string | null, startupId?: string | null): Promise<AssistantGrounding> {
  void userId;
  void db;
  return {
    compiled: (uid, message) => getCompiledContext(uid, message).catch(() => ""),
    startups: async (uid) => {
      // Extended select first; pre-migration-0016 fallback to legacy
      // columns so grounding never degrades on old schemas.
      let extendedQuery = db
        .from("startups")
        .select("id,name,one_liner,domain,stage,stage_track,stage_order")
        .eq("owner_id", uid)
        .limit(50);
      if (workspaceId) extendedQuery = extendedQuery.eq("workspace_id", workspaceId);
      if (startupId) extendedQuery = extendedQuery.eq("id", startupId);
      const extended = (await extendedQuery) as unknown as { data: StartupBrief[] | null };
      if (extended.data) return extended.data;
      let legacyQuery = db
        .from("startups")
        .select("id,name,one_liner,domain,stage")
        .eq("owner_id", uid)
        .limit(50);
      if (workspaceId) legacyQuery = legacyQuery.eq("workspace_id", workspaceId);
      if (startupId) legacyQuery = legacyQuery.eq("id", startupId);
      const { data } = await legacyQuery;
      return ((data ?? []) as unknown as StartupBrief[]);
    },
  };
}

/** Human-readable one-liner for a destructive proposal card (the
 * PROPOSED_ACTION_PREFIX marker is added by the caller). */
function proposalSummary(tc: AssistantToolCall): string {
  if (tc.name === "update_experiment") {
    const patch = (tc.args.patch ?? {}) as Record<string, unknown>;
    const bits = Object.keys(patch).join(", ");
    return `Update experiment ${String(tc.args.experiment_id ?? "?")} (${bits || "patch"})`;
  }
  if (tc.name === "delegate_platform_agent") {
    const agent = String(tc.args.agent_id ?? "specialist");
    const action = String(tc.args.action ?? "task");
    const payload = tc.args.payload && typeof tc.args.payload === "object"
      ? JSON.stringify(tc.args.payload)
      : "{}";
    const preview = payload.length > 1200 ? `${payload.slice(0, 1200)}…` : payload;
    return `Send ${agent}.${action} for confirmation with payload: ${preview}`;
  }
  return `Apply ${tc.name}`;
}

/** Shared tool executor: the chat loop, the retry endpoint and the confirm
 * endpoint all run tools through here, so proposals, retries and live calls
 * can never drift apart. Returns the card summary (+ deep link, if any, +
 * server-computed deterministic payload for table/code/file cards). */
export async function executeAssistantToolCall(
  tools: AssistantTools,
  userId: string,
  tc: AssistantToolCall,
  rawMessage = ""
): Promise<{ summary: string; url?: string; deterministic?: DeterministicPayload }> {
  // ✅ FIX F-018: save_memory writes to companion_memory (session-scoped),
  // NOT company_context (persistent). The write boundary is enforced by
  // tools.saveMemory which inserts to companion_memory table only.
  // This prevents session ephemera from polluting the structured company DB.
  if (tc.name === "save_memory") {
    const r = await tools.saveMemory(userId, {
      kind: tc.args.kind as string,
      value: tc.args.value as string,
      startup_id: tc.args.startup_id as string | undefined,
    });
    return {
      summary: `Saved to memory (${r.id})`,
      ...(r.deterministic ? { deterministic: r.deterministic } : {}),
    };
  } else if (tc.name === "create_experiment") {
    const r = await tools.createExperiment(userId, tc.args);
    return {
      summary: `Experiment created (${r.id})`,
      ...(r.deterministic ? { deterministic: r.deterministic } : {}),
    };
  } else if (tc.name === "update_experiment") {
    const r = await tools.updateExperiment(userId, tc.args);
    return {
      summary: `Experiment updated (${r.id})`,
      ...(r.deterministic ? { deterministic: r.deterministic } : {}),
    };
  } else if (tc.name === "run_validation") {
    const r = await tools.runValidation(userId, {
      idea: tc.args.idea as string,
      uploaded_data: tc.args.uploaded_data,
    });
    return {
      summary: `Validation session started`,
      url: `/validate?startup_id=${r.startup_id}`,
      ...(r.deterministic ? { deterministic: r.deterministic } : {}),
    };
  } else if (tc.name === "navigate") {
    const sid = tc.args.startup_id as string;
    return { summary: `Opening project`, url: `/validate?startup_id=${sid}` };
  } else if (tc.name === "get_report_link") {
    const r = await tools.getReportLink(userId, {
      startup_id: tc.args.startup_id as string,
    });
    return { summary: `Report ready`, url: r.url };
  } else if (tc.name === "export_startup_csv") {
    const r = await tools.exportStartupCsv(userId, {
      startup_id: tc.args.startup_id as string,
    });
    return {
      summary: `Report export ready`,
      url: r.url,
      ...(r.deterministic ? { deterministic: r.deterministic } : {}),
    };
  } else if (tc.name === "get_portfolio_summary") {
    const r = await tools.getPortfolioSummary(userId);
    return {
      summary: r.summary,
      ...(r.deterministic ? { deterministic: r.deterministic } : {}),
    };
  } else if (tc.name === "export_portfolio_csv") {
    const r = await tools.exportPortfolioCsv(userId);
    return {
      summary: `Portfolio export ready`,
      url: r.url,
      ...(r.deterministic ? { deterministic: r.deterministic } : {}),
    };
  } else if (tc.name === "get_portfolio_status") {
    const r = await tools.getPortfolioStatus(userId);
    return { summary: r.summary };
  } else if (tc.name === "compare_projects") {
    // Task 6a follow-up: delegate exists (emissions wired) but the tool stays
    // UNADVERTISED per R14 — chat/retry gates still deny before reaching here,
    // so this branch serves direct executeAssistantToolCall callers only.
    // The prompt message threads through (Task C I-deep): clampDepth grants
    // deep ONLY on an explicit deep ask in the raw message, so dropping it
    // (delegate default "") made model-requested deep unreachable.
    const r = await tools.compareProjects(userId, {
      startup_ids: tc.args.startup_ids as string[],
      depth: tc.args.depth as "quick" | "deep" | undefined,
    }, rawMessage);
    return { summary: r.summary };
  } else if (tc.name === "plan_task") {
    const r = await tools.planTask(userId, {
      title: tc.args.title as string,
      description: tc.args.description as string | undefined,
      steps: (tc.args.steps ?? []) as Array<{ title: string; description?: string }>,
      startup_id: tc.args.startup_id as string | undefined,
    });
    return {
      summary: `Task planned: ${tc.args.title} (${r.id})`,
      ...(r.deterministic ? { deterministic: r.deterministic } : {}),
    };
  } else if (tc.name === "update_task_step") {
    const r = await tools.updateTaskStep(userId, {
      task_id: tc.args.task_id as string,
      step_id: tc.args.step_id as string,
      status: tc.args.status as "pending" | "in_progress" | "completed" | "failed" | "skipped",
      result: tc.args.result as string | undefined,
    });
    return {
      summary: `Task step updated (${r.progress}% complete, ${r.status})`,
      ...(r.deterministic ? { deterministic: r.deterministic } : {}),
    };
  } else if (tc.name === "stress_test_thesis") {
    const args = TOOL_SCHEMAS.stress_test_thesis.parse(tc.args);
    const r = await tools.stressTestThesis(userId, {
      startup_id: args.startup_id,
      attack_vectors: args.attack_vectors,
      intensity: args.intensity,
    });
    return {
      summary: r.summary,
      ...(r.deterministic ? { deterministic: r.deterministic } : {}),
    };
  } else if (tc.name === "audit_landing_page") {
    const args = TOOL_SCHEMAS.audit_landing_page.parse(tc.args);
    const r = await tools.auditLandingPage({
      url: args.url,
      focus_elements: args.focus_elements,
    });
    return {
      summary: r.summary,
      ...(r.deterministic ? { deterministic: r.deterministic } : {}),
    };
  } else if (tc.name === "simulate_customer_panel") {
    const args = TOOL_SCHEMAS.simulate_customer_panel.parse(tc.args);
    const r = await tools.simulateCustomerPanel(userId, {
      startup_id: args.startup_id,
      panel_size: args.panel_size,
      simulation_scenario: args.simulation_scenario,
    });
    return {
      summary: r.summary,
      ...(r.deterministic ? { deterministic: r.deterministic } : {}),
    };
  } else if (tc.name === "composio_search_tools") {
    const args = TOOL_SCHEMAS.composio_search_tools.parse(tc.args);
    const r = await tools.composioSearchTools(userId, { query: args.query });
    return {
      summary: r.summary,
      ...(r.deterministic ? { deterministic: r.deterministic } : {}),
    };
  } else if (tc.name === "composio_manage_connection") {
    const args = TOOL_SCHEMAS.composio_manage_connection.parse(tc.args);
    const r = await tools.composioManageConnection(userId, { toolkits: args.toolkits });
    return {
      summary: r.summary,
      ...(r.redirect_url ? { url: r.redirect_url } : {}),
      ...(r.deterministic ? { deterministic: r.deterministic } : {}),
    };
  } else if (tc.name === "composio_execute_action") {
    const args = TOOL_SCHEMAS.composio_execute_action.parse(tc.args);
    const r = await tools.composioExecuteAction(userId, {
      tool_slug: args.tool_slug,
      arguments: args.arguments,
      connected_account_id: args.connected_account_id,
    });
    return {
      summary: r.summary,
      ...(r.deterministic ? { deterministic: r.deterministic } : {}),
    };
  } else if (tc.name === "composio_list_toolkits") {
    const args = TOOL_SCHEMAS.composio_list_toolkits.parse(tc.args);
    const r = await tools.composioListToolkits(userId, {
      category: args.category,
      search: args.search,
      limit: args.limit,
    });
    return {
      summary: r.summary,
      ...(r.deterministic ? { deterministic: r.deterministic } : {}),
    };
  } else if (tc.name === "composio_remote_bash") {
    const args = TOOL_SCHEMAS.composio_remote_bash.parse(tc.args);
    const r = await tools.composioRemoteBash(userId, { command: args.command });
    return {
      summary: r.summary,
      ...(r.deterministic ? { deterministic: r.deterministic } : {}),
    };
  } else if (tc.name === "delegate_platform_agent") {
    const call = TOOL_SCHEMAS.delegate_platform_agent.parse(tc.args) as PlatformAgentCall;
    if (!tools.delegatePlatformAgent) {
      throw new Error("Specialist agent delegation is unavailable in this context");
    }
    const delegated = await tools.delegatePlatformAgent(userId, call);
    return {
      summary: delegated.summary,
      deterministic: {
        kind: "code",
        code: JSON.stringify(delegated.result, null, 2).slice(0, 6000),
      },
    };
  } else {
    // Trailing-else guard (Task 6a): unknown / still-unwired tools NEVER
    // fall through to a wrong card. Callers check advertised-ness BEFORE
    // any quota consume and render a deterministic unadvertised denial
    // instead of reaching here.
    throw new UnadvertisedToolError(tc.name, ownerOfTool(tc.name));
  }
}

/**
 * Executor-thrown structured payload (Task 4 wire): gateway executors may
 * throw errors carrying a deterministic card payload (code/table/filename)
 * for denial cards. Absent today — the failure spreads stay empty — but the
 * push sites already carry it so later tasks need no new plumbing.
 */
function thrownDeterministic(err: unknown): DeterministicPayload | undefined {
  if (err instanceof Error) {
    return (err as Error & { deterministic?: DeterministicPayload }).deterministic;
  }
  return undefined;
}

// ---- GuardDb call-site adapter (Task 6a) ----
// packages/tools executors take GuardDb (tool-guard.ts:30-35 documents this
// shape): rpc passthrough + a postgrest chain with an .all() multi-row
// terminator. Supabase builders are thenable, so .all() awaits the built
// chain; select/eq/in/order/limit/maybeSingle/single/insert ride the native
// builder. The adapter wraps the SERVICE-ROLE client once: gateway executors
// enforce workspace-gated ownership in logic (assertReadableStartup, ...),
// never via RLS.
interface GuardChain {
  select(columns?: string): GuardChain;
  eq(column: string, value: unknown): GuardChain;
  in(column: string, values: unknown[]): GuardChain;
  order(column: string, options?: { ascending?: boolean }): GuardChain;
  limit(count: number): GuardChain;
  maybeSingle(): Promise<{ data: unknown; error: unknown }>;
  single(): Promise<{ data: unknown; error: unknown }>;
  insert(values: unknown): GuardChain;
  then(
    onFulfilled: (value: { data: unknown; error: unknown }) => unknown,
    onRejected?: (reason: unknown) => unknown
  ): unknown;
}

function toGuardDb(admin: SupabaseClient): GuardDb {
  const wrap = (chain: GuardChain): GuardQuery => ({
    select: (columns?) => wrap(chain.select(columns)),
    eq: (column, value) => wrap(chain.eq(column, value)),
    in: (column, values) => wrap(chain.in(column, values)),
    order: (column, options) => wrap(chain.order(column, options)),
    limit: (count) => wrap(chain.limit(count)),
    maybeSingle: () => chain.maybeSingle(),
    single: () => chain.single(),
    all: () =>
      new Promise<{ data: unknown; error: unknown }>((resolve, reject) => {
        void chain.then(
          (v) => resolve(v),
          (e) => reject(e)
        );
      }),
    insert: (values) => wrap(chain.insert(values)),
  });
  return {
    rpc: async (name, params) => {
      const { data, error } = await admin.rpc(name, params);
      return { data: data as unknown, error: error as unknown };
    },
    from: (table: string) => wrap(admin.from(table) as unknown as GuardChain),
  };
}

/** Exported for the delegate-parity tests (gateway branches must stay thin
 * over the packages/tools fns); production callers reach it via
 * `ctx.tools ?? defaultTools(ctx.db, ctx.admin)`. */
export function defaultTools(
  db: SupabaseClient,
  admin: SupabaseClient,
  locale: AiLocale = "en",
  workspaceId?: string | null,
  startupId?: string | null,
  delegateAgent?: PlatformAgentDelegate
): AssistantTools {
  // Bilingual column labels for Composio tool-result tables
  const isAr = locale === "ar";
  const lbl = {
    toolSlug:   isAr ? "أداة" : "Tool Slug",
    status:     isAr ? "الحالة" : "Status",
    success:    isAr ? "ناجح" : "Success",
    notice:     isAr ? "ملاحظة/فشل" : "Notice/Failed",
    summary:    isAr ? "الملخص" : "Summary",
    output:     isAr ? "بيانات الناتج" : "Output Data",
    stream:     isAr ? "المصدر" : "Stream",
    content:    isAr ? "المحتوى" : "Content",
    stdout:     "stdout",
    stderr:     "stderr",
    empty:      isAr ? "(فارغ)" : "(empty)",
    none:       isAr ? "(لا يوجد)" : "(none)",
    failed:     isAr ? "فشل" : "Failed",
  };
  // Gateway delegates (Task 6a): thin branches over the Task-3 pure fns.
  // Ownership stays inside the executors (workspace-gated reads on the
  // service-role adapter) — defaultTools adds no second gate to drift.
  const guard = toGuardDb(admin);
  return {
    saveMemory: (userId, args) =>
      createManualMemory(userId, {
        kind: args.kind,
        value: args.value,
        startup_id: args.startup_id ?? null,
      }),
    createExperiment: (userId, args) =>
      createExperiment(db, userId, {
        startup_id: args.startup_id as string,
        assumption_id: (args.assumption_id as string | null | undefined) ?? null,
        type: args.type as string,
        design: args.design,
        status: (args.status as string | undefined) ?? "draft",
      }),
    updateExperiment: (userId, args) =>
      updateExperiment(db, userId, {
        experiment_id: args.experiment_id as string,
        // Task 6b chain link 3: forward assumption_id (the old narrowing
        // cast silently dropped it at the type level; the DAL spread +
        // ExperimentPatch already persist it).
        patch: args.patch as { status?: string; design?: unknown; assumption_id?: string | null },
      }),
    runValidation: async (userId, args) => {
      // v1 limitation, fail-closed per GW2 (mirrors packages/tools/plans.ts):
      // uploaded_data has NO carrier column, so a non-null value rejects
      // with an explicit error instead of being silently dropped here.
      if (args.uploaded_data !== undefined && args.uploaded_data !== null) {
        throw new Error(
          "runValidation does not persist uploaded_data in v1 (no carrier column); resubmit with idea only"
        );
      }
      const effectiveWorkspaceId = await resolveEffectiveWorkspaceId(db, userId, workspaceId ?? "");
      if (!effectiveWorkspaceId) throw new Error("No workspace available for validation");
      const id = crypto.randomUUID();
      const idea = args.idea.trim();
      const { error } = await db.from("startups").insert({
        id,
        workspace_id: effectiveWorkspaceId,
        owner_id: userId,
        name: idea.slice(0, 120),
        one_liner: idea.slice(0, 280),
        domain: "general",
        target_customer: null,
        stage: "idea",
        business_model: null,
      });
      if (error) throw error;
      return { startup_id: id };
    },
    getReportLink: (userId, args) => getReportLink(guard, userId, args),
    exportStartupCsv: async (userId, args) => {
      const r = await exportStartupCsv(guard, userId, args);
      return { url: r.url, deterministic: { downloadUrl: r.url } };
    },
    getPortfolioSummary: async (userId) => {
      const r = await getPortfolioSummary(guard, userId);
      return {
        summary: r.summary_text,
        deterministic: {
          kind: "table",
          table: { columns: r.table.columns, rows: r.table.rows },
        },
      };
    },
    exportPortfolioCsv: async (userId) => {
      const r = await exportPortfolioCsv(guard, userId);
      return { url: r.url, deterministic: { downloadUrl: r.url } };
    },
    getPortfolioStatus: async (userId) => {
      const r = await getPortfolioStatus(guard, userId);
      return { summary: r.summary_text };
    },
    // Task 6a follow-up: thin compare_projects delegate (same shape as the
    // 6a delegates — ownership inside collectReportEvidence's workspace gate,
    // quota at the gateway order, never here; Ruling 7 inherited so retries
    // add no new charge logic). Both Task-7 flags emit via the widened
    // traceTool as verification payloads (reuse, not a second trace path).
    compareProjects: async (userId, args, rawMessage = "") => {
      const resolved = clampDepth(args, rawMessage);
      if (args.depth === "deep" && resolved === "quick") {
        await traceTool(admin, "verification", {
          depth_clamped: true,
          requested: args.depth,
          resolved,
        });
      }
      const collected = await collectReportEvidence(guard, userId, {
        startup_ids: args.startup_ids,
      });
      const header =
        `Compare (${resolved}): ${args.startup_ids.length} requested, ` +
        `${collected.excluded_count} excluded, ${collected.rows.length} rows`;
      const body = collected.rows.map((r) => r.claim).join("; ");
      const base = body.length > 0 ? `${header} — ${body}` : header;
      const truncated = truncateAnalysisContext(base);
      if (truncated.context_truncated) {
        await traceTool(admin, "verification", { context_truncated: true });
      }
      return { summary: truncated.result_summary };
    },
    planTask: async (userId, args) => {
      const t = await planTask(admin, userId, args);
      return {
        id: t.id,
        deterministic: {
          kind: "table",
          table: {
            columns: ["Step", "Title", "Status"],
            rows: t.steps.map((s, idx) => [`Step ${idx + 1}`, s.title, s.status]),
          },
        },
      };
    },
    updateTaskStep: async (userId, args) => {
      const t = await updateTaskStep(admin, userId, args);
      return {
        id: t.id,
        status: t.status,
        progress: t.progress,
        deterministic: {
          kind: "table",
          table: {
            columns: ["Step", "Title", "Status"],
            rows: t.steps.map((s, idx) => [`Step ${idx + 1}`, s.title, s.status]),
          },
        },
      };
    },
    stressTestThesis: async (userId, args) => {
      const r = await stressTestThesis(guard, userId, args);
      return {
        summary: r.summary,
        deterministic: r.deterministic as DeterministicPayload,
      };
    },
    auditLandingPage: async (args) => {
      const r = await auditLandingPage(args);
      return {
        summary: r.summary,
        deterministic: r.deterministic as DeterministicPayload,
      };
    },
    simulateCustomerPanel: async (userId, args) => {
      const r = await simulateCustomerPanel(guard, userId, args);
      return {
        summary: r.summary,
        deterministic: r.deterministic as DeterministicPayload,
      };
    },
    composioSearchTools: async (userId, args) => {
      const r = await searchComposioTools(args.query, userId);
      return {
        summary: r.summary,
        deterministic: {
          kind: "table",
          table: r.table,
        },
      };
    },
    composioManageConnection: async (userId, args) => {
      const r = await manageComposioConnections(args.toolkits, userId);
      return {
        summary: r.summary,
        redirect_url: r.redirect_url,
        deterministic: {
          kind: "table",
          table: r.table,
        },
      };
    },
    composioExecuteAction: async (userId, args) => {
      const r = await executeComposioAction(
        args.tool_slug,
        args.arguments || {},
        userId,
        args.connected_account_id
      );
      return {
        summary: r.summary,
        deterministic: {
          kind: "table",
          table: {
            columns: ["Field", "Value"],
            rows: [
              [lbl.toolSlug, args.tool_slug],
              [lbl.status, r.successful ? lbl.success : lbl.notice],
              [lbl.summary, r.summary],
              [lbl.output, typeof r.data === "object" ? JSON.stringify(r.data, null, 2).slice(0, 500) : String(r.data ?? "")],
            ],
          },
        },
      };
    },
    composioListToolkits: async (userId, args) => {
      const r = await listComposioToolkits(args);
      return {
        summary: r.summary,
        deterministic: {
          kind: "table",
          table: r.table,
        },
      };
    },
    composioRemoteBash: async (userId, args) => {
      const r = await executeComposioRemoteBash(args.command, userId);
      return {
        summary: r.summary,
        deterministic: {
          kind: "table",
          table: {
            columns: [lbl.stream, lbl.content],
            rows: [
              [lbl.stdout, r.stdout || lbl.empty],
              [lbl.stderr, r.stderr || lbl.none],
              [lbl.status, r.successful ? lbl.success : lbl.failed],
            ],
          },
        },
      };
    },
    delegatePlatformAgent: async (userId, call) => {
      if (!delegateAgent || !workspaceId) throw new Error("Specialist delegation is unavailable without a verified workspace");
      return delegateAgent(userId, workspaceId, startupId ?? null, call);
    },
  };
}

function systemPrompt(locale: AiLocale = "en"): string {
  return [
    systemPromptFor(locale),
    "Ground every factual claim about the user's data in the context rows and cite them.",
    "When no supporting rows exist, refuse explicitly and name the missing data.",
    "Never invent startups, numbers, URLs, or decisions.",
  ].join(" ");
}

function refusalFor(locale: AiLocale = "en"): string {
  return locale === "ar"
    ? "لا أجد بيانات في مساحات عملك تدعم الإجابة عن هذا — أخبرني باسم المشروع أو أضف البيانات أولا."
    : "I can't find supporting data in your workspaces for this — tell me the project name or add the data first.";
}

interface Persisted {
  content: string;
  citations: Array<{ kind: string; id: string; label: string }>;
}

/**
 * Loads the continuity context of a new session (Req 5.2).
 *
 * The Continuity Layer is reached through the injected port only, and a
 * failing layer never fails the turn: the session simply starts without
 * context.
 */
async function loadSessionContextPoints(
  ctx: AssistantHttpContext,
  workspaceId: string | null,
  intent: string
): Promise<SessionContextPoint[]> {
  if (!ctx.loadSessionContext || !workspaceId) return [];
  try {
    const points = await ctx.loadSessionContext(workspaceId, intent);
    return Array.isArray(points) ? points : [];
  } catch {
    return [];
  }
}

/**
 * Records the outcome of the turn in the Self-Improvement Pipeline
 * (Req 6.1, 6.3).
 *
 * Only metadata is recorded — the reply itself never reaches the signal
 * store.
 */
async function recordTurnOutcome(
  ctx: AssistantHttpContext,
  params: {
    workspaceId: string | null;
    conversationId: string;
    outcome: "success" | "failure" | "partial";
    latencyMs: number;
    costUsd: number;
  }
): Promise<void> {
  if (!ctx.improvement || !params.workspaceId) return;
  try {
    await ctx.improvement({
      workspaceId: params.workspaceId,
      packId: ASSISTANT_PACK_ID,
      toolName: ASSISTANT_TOOL_NAME,
      sessionId: params.conversationId,
      outcome: params.outcome,
      verifierAccepted: params.outcome === "success",
      latencyMs: params.latencyMs,
      costUsd: params.costUsd,
      createdAt: new Date(),
    });
  } catch {
    // A failing signal store must never break the reply.
  }
}

async function persistAssistantTurn(
  db: SupabaseClient,
  conversationId: string,
  reply: string,
  citations: Persisted["citations"]
): Promise<void> {
  await db.from("assistant_messages").insert({
    id: crypto.randomUUID(),
    conversation_id: conversationId,
    client_message_id: crypto.randomUUID(),
    role: "assistant",
    content: redactPii(reply).slice(0, REPLY_MAX),
    citations,
  });
}

/** Record enterprise assistant action to assistant_audit_log (best-effort, fail-open). */
async function recordAssistantAudit(
  admin: SupabaseClient,
  params: {
    userId: string;
    workspaceId?: string | null;
    actionType: string;
    toolName?: string;
    summary?: string;
    success?: boolean;
    errorCode?: string;
    durationMs?: number;
    conversationId?: string;
  }
): Promise<void> {
  try {
    await admin.from("assistant_audit_log").insert({
      user_id: params.userId,
      workspace_id: params.workspaceId ?? null,
      action_type: params.actionType,
      tool_name: params.toolName ?? null,
      summary: params.summary ? redactPii(params.summary).slice(0, 500) : null,
      success: params.success ?? true,
      error_code: params.errorCode ?? null,
      duration_ms: params.durationMs ?? null,
      conversation_id: params.conversationId ?? null,
    });
  } catch {
    // Best-effort audit logging
  }
}

/** Widened trace detail (Task 6a): every family-gate evaluation records the
 * decision inputs alongside the tool event. Merged into the trace payload
 * (NOT new event types — the m2 CHECK widening is Task-1-owned schema; the
 * `tool_call`/`tool_result` types below write on every schema generation). */
export interface TraceWidenDetail {
  guard_decision?: boolean;
  guard_blocked?: boolean;
  family?: string;
  consumed?: number;
}

// ---- Service-role trace assertion (Task 6a) ----
// trace_events has zero public RLS policies: a user-scoped write is silently
// dropped, so every trace MUST go through the service-role client. Routes
// register their admin client via markServiceRoleClient; traceTool throws on
// any unregistered client (fail-loud, never RLS-silenced). Tests register
// their fake admin the same way.
const serviceRoleClients = new WeakSet<object>();

export function markServiceRoleClient<T extends object>(client: T): T {
  serviceRoleClients.add(client);
  return client;
}

function assertServiceRoleClient(db: SupabaseClient): void {
  if (!serviceRoleClients.has(db)) {
    throw new Error(
      "traceTool requires the service-role client (unregistered client — RLS would silently drop the write)"
    );
  }
}

async function traceTool(
  db: SupabaseClient,
  eventType: "tool_call" | "tool_result" | "verification",
  payload: Record<string, unknown>,
  detail?: TraceWidenDetail
): Promise<void> {
  assertServiceRoleClient(db);
  try {
    await db.from("trace_events").insert({
      startup_id: null,
      workspace_id: null,
      actor: "executor",
      event_type: eventType,
      payload: { ...payload, ...(detail ?? {}) },
    });
  } catch {
    // best-effort only — trace failure must not break the stream
  }
}

export async function handleAssistantPost(
  ctx: AssistantHttpContext,
  rawBody: unknown
): Promise<Response> {
  const parsed = postSchema.safeParse(rawBody);
  if (!parsed.success) {
    return json({ error: "Invalid request", code: "INVALID" }, 400);
  }
  const { conversation_id, client_message_id, message, locale: bodyLocale } = parsed.data;
  // Effective locale: body.locale > NEXT_LOCALE cookie > "en"
  // (resolveLocale pins the parenthesized fallback chain).
  const effectiveLocale = resolveLocale(bodyLocale, ctx.cookieLocale);
  const nowMs = (ctx.nowMs ?? Date.now)();
  const modelCaller = ctx.modelCaller ?? callAssistantWithTools;
  const spend = ctx.spend ?? recordSpendAsync;

  // 2. rate limit (fail-closed)
  const rate = ctx.rate ?? (async (key: string) => checkRateLimit({ key }));
  const rl = await rate(`assistant:${ctx.userId}`);
  if (rl.limited) {
    return json(
      { error: effectiveLocale === "ar" ? "طلبات كثيرة جدًا. أعد المحاولة بعد قليل." : "Too many requests", code: "RATE_LIMITED", retryAfter: rl.retryAfter },
      429,
      rl.retryAfter
    );
  }

  // Secret sweep before quota: blocked input consumes nothing.
  if (containsBlockedSecret(message)) {
    return json({ error: effectiveLocale === "ar" ? "تحتوي الرسالة على بيانات سرية لا يمكن إرسالها." : "Message contains a blocked secret", code: "SECRET_BLOCKED" }, 422);
  }

  // 3. entitlement gate (402, mirrors agent shape + plans_url)
  const gate = resolveAgentGate(ctx.entitlement);
  if (!gate.allowed) {
    return json(
      {
        error: GATE_MESSAGES[effectiveLocale][gate.code] ?? GATE_MESSAGES[effectiveLocale].SUBSCRIPTION_REQUIRED,
        code: gate.code,
        plans_url: "/plans",
      },
      402
    );
  }

  // 4. conversation resolve (uniform 403, no existence oracle)
  let conversation: ConvRow | null = null;
  let isNew = false;
  // True when a user row with this client_message_id already exists (retry
  // after an undelivered turn): the re-execution must NOT re-insert it —
  // unique(conversation_id, client_message_id) would 23505.
  let userRowPersisted = false;
  if (conversation_id) {
    conversation = await getOwnedConversation(ctx.db, ctx.userId, conversation_id);
    if (!conversation) return json({ error: effectiveLocale === "ar" ? "غير مسموح بالوصول إلى هذه المحادثة." : "Forbidden", code: "FORBIDDEN" }, 403);
    if (ctx.workspaceId && (
      conversation.workspace_id !== ctx.workspaceId ||
      (conversation.startup_id ?? null) !== (ctx.startupId ?? null)
    )) return json({ error: effectiveLocale === "ar" ? "تغيّر سياق المحادثة. افتح محادثة جديدة من مساحة العمل الحالية." : "Conversation context changed", code: "CONTEXT_CHANGED" }, 409);
  } else {
    // Double-submit of a new-chat request: same client id already persisted?
    const ownConvos = (await ctx.db
      .from("assistant_conversations")
      .select("id")
      .eq("user_id", ctx.userId)) as unknown as { data: Array<{ id: string }> | null };
    const ids = (ownConvos.data ?? []).map((c) => c.id);
    if (ids.length > 0) {
      const { data: dupe } = await ctx.db
        .from("assistant_messages")
        .select("id,conversation_id,role,content,citations")
        .eq("client_message_id", client_message_id)
        .in("conversation_id", ids)
        .maybeSingle();
      const dupeRow = dupe as unknown as {
        conversation_id: string;
        role: string;
        content: string;
        citations: Persisted["citations"];
      } | null;
      if (dupeRow && dupeRow.role === "user") {
        const { data: follow } = await ctx.db
          .from("assistant_messages")
          .select("role,content,citations")
          .eq("conversation_id", dupeRow.conversation_id)
          .order("seq", { ascending: true });
        const rows = (follow ?? []) as unknown as Array<{
          role: string;
          content: string;
          citations: Persisted["citations"];
        }>;
        // Replay only a DELIVERED exchange; an outage persisted the user row
        // with no answer — that retry must re-execute, not echo the question.
        const assistantRow = [...rows].reverse().find((r) => r.role === "assistant");
          if (assistantRow) {
            const reply = assistantRow.content;
            const citations = assistantRow.citations ?? [];
            return sse([
              ...chunk(reply).map((text) => ({ type: "token", text })),
              {
                type: "done",
                conversation_id: dupeRow.conversation_id,
                citations,
                deduped: true,
              },
            ]);
          }
          // Undelivered (outage persisted only the question): adopt the
          // existing thread and re-execute there — no orphan duplicate.
          const adopted = await getOwnedConversation(
            ctx.db,
            ctx.userId,
            dupeRow.conversation_id
          );
          if (adopted) {
            conversation = adopted;
            userRowPersisted = true;
          } else {
            return json({ error: "Forbidden", code: "FORBIDDEN" }, 403);
          }
      }
    }
    if (!conversation) {
      const id = crypto.randomUUID();
      const { error } = await ctx.db.from("assistant_conversations").insert({
        id,
        user_id: ctx.userId,
        title: message.slice(0, 60),
        workspace_id: ctx.workspaceId ?? null,
        startup_id: ctx.startupId ?? null,
      });
      if (error) return json({ error: "Could not start conversation", code: "INVALID" }, 400);
      conversation = {
        id,
        user_id: ctx.userId,
        title: message.slice(0, 60),
        workspace_id: ctx.workspaceId ?? null,
        startup_id: ctx.startupId ?? null,
      };
      isNew = true;
    }
  }

  // Same-conversation retry: same client id already has a persisted exchange.
  const { data: existing } = await ctx.db
    .from("assistant_messages")
    .select("role,content,citations")
    .eq("conversation_id", conversation.id)
    .eq("client_message_id", client_message_id)
    .maybeSingle();
  const existingRow = existing as unknown as {
    role: string;
    content: string;
    citations: Persisted["citations"];
  } | null;
  if (existingRow && existingRow.role === "user") {
    const { data: follow } = await ctx.db
      .from("assistant_messages")
      .select("role,content,citations")
      .eq("conversation_id", conversation.id)
      .order("seq", { ascending: true });
    const rows = (follow ?? []) as unknown as Array<{
      role: string;
      content: string;
      citations: Persisted["citations"];
    }>;
    const assistantRow = [...rows].reverse().find((r) => r.role === "assistant");
    if (assistantRow) {
      const reply = assistantRow.content;
      const citations = assistantRow.citations ?? [];
      return sse([
        ...chunk(reply).map((text) => ({ type: "token", text })),
        { type: "done", conversation_id: conversation.id, citations, deduped: true },
      ]);
    }
    // No delivered answer (e.g. outage persisted only the question):
    // fall through and re-execute — quota was never consumed for it.
    // The user row already exists: skip the insert below (unique guard).
    userRowPersisted = true;
  }

  // Thread cap 200 (before quota: 409 consumes nothing).
  const { data: counted } = (await ctx.db
    .from("assistant_messages")
    .select("id")
    .eq("conversation_id", conversation.id)) as unknown as {
    data: unknown[] | null;
  };
  if ((counted ?? []).length >= THREAD_CAP) {
    return json(
      { error: effectiveLocale === "ar" ? "امتلأت هذه المحادثة. ابدأ محادثة جديدة." : "Conversation is full — start a new chat", code: "CONVERSATION_FULL" },
      409
    );
  }

  // 5. quota consume (fail-closed on RPC error → 429)
  const quotaMax = ctx.quotaMax || getDailyQuota();
  let quota;
  try {
    quota = await consumeOne(ctx.admin, ctx.userId, quotaMax);
  } catch {
    return json(
      { error: effectiveLocale === "ar" ? "تعذر التحقق من الحصة الآن. أعد المحاولة بعد قليل." : "Quota check unavailable. Try again shortly.", code: "QUOTA_UNAVAILABLE", retryAfter: 60 },
      429,
      60
    );
  }
  if (!quota.allowed) {
    const retryAfter = secondsToUtcMidnight(nowMs);
    return json(
      {
        error: effectiveLocale === "ar" ? "انتهت حصتك اليومية من المحادثة — جدد غدًا أو راجع الخطط" : "Your daily chat quota is exhausted. Try again tomorrow or review plans.",
        code: "ASSISTANT_QUOTA_EXHAUSTED",
        retryAfter,
        plans_url: "/plans?reason=assistant_quota",
      },
      402,
      retryAfter
    );
  }

  // Persist the user message (swept + redacted) — unless this is a retry
  // of an undelivered turn whose row is already stored (see above).
  const safeMessage = redactPii(sanitizeForPrompt(message));
  if (!userRowPersisted) {
    await ctx.db.from("assistant_messages").insert({
      id: crypto.randomUUID(),
      conversation_id: conversation.id,
      client_message_id,
      role: "user",
      content: safeMessage.slice(0, REPLY_MAX),
    });
  }
  // 6a. The tenant boundary of everything written below, and the continuity
  // context a new session resumes with (Req 5.2).
  const workspaceId = await resolveEffectiveWorkspaceId(
    ctx.db,
    ctx.userId,
    ctx.workspaceId ?? ""
  ).catch(() => null);
  const contextPoints = isNew
    ? await loadSessionContextPoints(ctx, workspaceId, message)
    : [];

  // 6. grounding: compiled memory context + owned startups + last turns.
  // Task 6c Step-3: every user-content→prompt insertion below goes through
  // toUntrustedField (sanitize → 500-char per-field cap → <untrusted>
  // boundary). Persistence keeps the un-tagged safeMessage (wire-only tags).
  const grounding = ctx.grounding ?? (await defaultGrounding(ctx.userId, ctx.db, workspaceId, ctx.startupId));
  const tools = ctx.tools ?? defaultTools(ctx.db, ctx.admin, effectiveLocale, workspaceId, ctx.startupId, ctx.delegateAgent);
  const compiledRaw = await grounding.compiled(ctx.userId, message).catch(() => "");
  const startups = await grounding.startups(ctx.userId).catch(() => []);
  const surveyContext = await recentSurveyContext(ctx, startups.map((s) => s.id));
  const { data: historyRows } = (await ctx.db
    .from("assistant_messages")
    .select("role,content,created_at")
    .eq("conversation_id", conversation.id)
    .order("seq", { ascending: true })) as unknown as {
    data: Array<{ role: string; content: string; created_at: string }> | null;
  };
  const history = (historyRows ?? [])
    .filter((r) => r.role === "user" || r.role === "assistant")
    .slice(-HISTORY_TURNS)
    .map((r) => ({ role: r.role as "user" | "assistant", content: r.content }));
  const startupBrief = startups
    .map((s) => {
      const order = resolveOrder(
        s.stage_track ?? null,
        (s.stage_order ?? null) as Array<{ key: string; label: string }> | null,
      );
      const pos = stagePosition(order, s.stage ?? "idea");
      const position = pos >= 0 ? ` stage ${pos + 1}/${order.length}` : "";
      // Per-row wrap (not whole-block): one huge field must not crowd out
      // the rest of the prompt. The [startup:<id>] marker stays OUTSIDE the
      // cap/tags (raw, as pre-6c) so truncation of a long one_liner can never
      // amputate the citation ID the model references.
      return `${toUntrustedField(
        redactPii(`- ${s.name} (${s.stage ?? "idea"}${position}): ${s.one_liner ?? ""}`)
      )} [startup:${s.id}]`;
    })
    .join("\n");
  // Compiled memory is user-controlled text (approved values) → same wrap.
  const compiled = toUntrustedField(redactPii(compiledRaw));
  const context = `Startups:\n${startupBrief}\n\nMemory:\n${compiled}\n\nRecent survey responses (observations, not verified market facts):\n${surveyContext.text}`;
  // Prompt copy of the user message (persistence above keeps safeMessage).
  const promptMessage = toUntrustedField(redactPii(message));
  const promptHistory = history.map((h) => ({
    role: h.role,
    content: toUntrustedField(redactPii(h.content)),
  }));

  // 7. model call; total pre-dispatch outage → refund + SSE error.
  let turn;
  try {
    turn = await modelCaller({
      systemPrompt: systemPrompt(effectiveLocale),
      context: `${context}\n\nUser direct input & message:\n${promptMessage}`,
      history: promptHistory,
      message: promptMessage,
    });
  } catch (err) {
    if (err instanceof AssistantOutageError) {
      try {
        await refundOne(ctx.admin, ctx.userId);
      } catch {
        // best-effort refund
      }
      try {
        await spend(`assistant:${ctx.userId}`, 0).catch(() => {});
      } catch {
        // never break the error event
      }
      return sse([
        {
          type: "error",
          code: "MODEL_UNAVAILABLE",
          message: effectiveLocale === "ar"
            ? "مزودو الذكاء الاصطناعي غير متاحين مؤقتاً. أعد المحاولة بعد قليل."
            : "AI providers temporarily unavailable. Please retry shortly.",
          retryAfter: 60,
        },
      ]);
    }
    throw err;
  }

  // 8. execute tool calls sequentially — gateway order per call (Task 6a):
  // (a) ownership/advertised → secrets sweep → (b) tool rate → (c) strict
  // re-parse → (d) family-consume(1, the direct run IS the first execution)
  // → (e) execute. Every pre-execution denial persists a failed card, traces
  // guard_blocked, and consumes NOTHING (failures → inline cards, no extra
  // quota — same partial-success contract as before).
  const toolEvents: unknown[] = [];
  for (const rawCall of turn.toolCalls as AssistantToolCall[]) {
    const rawName =
      typeof (rawCall as unknown as { name?: unknown })?.name === "string"
        ? ((rawCall as unknown as { name: string }).name)
        : "";
    const rawArgs: unknown = (rawCall as unknown as { args?: unknown })?.args;
    // (a) ownership: advertised/wired only. Unadvertised (compare_projects
    // until Task 7/8 — delegate-wired but gated-denied, the sole
    // unadvertised tool) → deterministic
    // denial card, zero consume.
    if (!isAdvertisedTool(rawName)) {
      const summary =
        `Action failed: '${rawName || "unknown"}' is not available yet` +
        ` (owner: ${ownerOfTool(rawName)}) — you can retry this action.`;
      await traceTool(
        ctx.admin,
        "tool_result",
        { tool: rawName, ok: false, error: "unadvertised" },
        { guard_decision: false, guard_blocked: true }
      );
      const denied = await persistDeniedToolCall(
        ctx.db,
        conversation.id,
        rawName,
        summary,
        rawArgs ?? null
      );
      toolEvents.push(denied.event);
      continue;
    }
    // Secrets sweep on the raw args (pre-parse, pre-consume): model-proposed
    // args carrying a key/PEM marker never reach an executor.
    if (containsBlockedSecretInArgs(argsTextForSweep(rawArgs))) {
      const summary = `Action failed: tool arguments contain a blocked secret — edit and resend.`;
      await traceTool(
        ctx.admin,
        "tool_result",
        { tool: rawName, ok: false, error: "secret_in_args" },
        { guard_decision: false, guard_blocked: true }
      );
      // Tainted args are DROPPED from the persisted row (never store secrets).
      const denied = await persistDeniedToolCall(ctx.db, conversation.id, rawName, summary, {});
      toolEvents.push(denied.event);
      continue;
    }
    // (b) per-tool-call rate (assistant-tools:<user> 10/min).
    const toolRate = await checkToolRate(ctx);
    if (toolRate.limited) {
      const summary = `Action failed: too many tool calls — retry in ${toolRate.retryAfter}s.`;
      await traceTool(
        ctx.admin,
        "tool_result",
        { tool: rawName, ok: false, error: "rate_limited" },
        { guard_decision: false, guard_blocked: true }
      );
      const denied = await persistDeniedToolCall(
        ctx.db,
        conversation.id,
        rawName,
        summary,
        rawArgs ?? null
      );
      toolEvents.push(denied.event);
      continue;
    }
    // (c) strict re-parse: model output is untrusted — the loop never
    // executes on the unchecked cast.
    let tc: AssistantToolCall;
    try {
      tc = parseAssistantToolCall(rawName, rawArgs);
    } catch {
      const summary = `Action failed: invalid tool arguments — you can retry this action.`;
      await traceTool(
        ctx.admin,
        "tool_result",
        { tool: rawName, ok: false, error: "invalid_args" },
        { guard_decision: false, guard_blocked: true }
      );
      const denied = await persistDeniedToolCall(
        ctx.db,
        conversation.id,
        rawName,
        summary,
        rawArgs ?? null
      );
      toolEvents.push(denied.event);
      continue;
    }
    // Telegram supplies a trusted, membership-checked workspace in ctx.
    // Recheck every model-provided company reference at the execution edge;
    // prompt grounding alone is not an authorization boundary.
    if (ctx.workspaceId) {
      const requestedStartupIds = [
        tc.args.startup_id,
        ...(Array.isArray(tc.args.startup_ids) ? tc.args.startup_ids : []),
      ].filter((id): id is string => typeof id === "string");
      let inWorkspace = true;
      if (requestedStartupIds.length) {
        if (ctx.startupId && requestedStartupIds.some((id) => id !== ctx.startupId)) {
          inWorkspace = false;
        } else {
          const { data: matches, error: scopeError } = await ctx.admin
            .from("startups")
            .select("id")
            .eq("workspace_id", ctx.workspaceId)
            .in("id", [...new Set(requestedStartupIds)]);
          inWorkspace = !scopeError && (matches?.length ?? 0) === new Set(requestedStartupIds).size;
        }
      }
      if (inWorkspace && typeof tc.args.experiment_id === "string") {
        const { data: experiment, error: scopeError } = await ctx.admin
          .from("experiments")
          .select("id,workspace_id")
          .eq("id", tc.args.experiment_id)
          .maybeSingle();
        inWorkspace = !scopeError && experiment?.workspace_id === ctx.workspaceId;
      }
      if (!inWorkspace) {
        const denied = await persistDeniedToolCall(
          ctx.db,
          conversation.id,
          tc.name,
          "Action denied: this company or experiment is outside the selected workspace.",
          tc.args
        );
        toolEvents.push(denied.event);
        continue;
      }
    }
    // Redacted once, reused for the trace payload, the persisted row, and
    // the SSE event (spec §5 requires `args` on tool events).
    const safeArgs = JSON.parse(redactPii(JSON.stringify(tc.args)));
    const family = familyOfTool(tc.name);
    await traceTool(
      ctx.admin,
      "tool_call",
      { tool: tc.name, args: safeArgs },
      { family }
    );
    // Destructive tools (Project C): never execute from chat — persist a
    // proposal row and emit a needs-confirm card. The user confirms via the
    // tools endpoint, which consumes the first family unit at confirm time.
    if (isDestructiveAssistantTool(tc.name)) {
      const proposalId = crypto.randomUUID();
      const proposal = `${PROPOSED_ACTION_PREFIX}${proposalSummary(tc)}`;
      await ctx.db.from("assistant_messages").insert({
        id: proposalId,
        conversation_id: conversation.id,
        client_message_id: crypto.randomUUID(),
        role: "tool",
        content: proposal,
        tool_name: tc.name,
        tool_args: safeArgs,
      });
      toolEvents.push({
        type: "tool",
        tool: tc.name,
        args: safeArgs,
        // GW3: raw wire copy — cards render via React auto-escape
        // ({card.result_summary} JSX text; no dangerouslySetInnerHTML
        // consumer exists), so pre-escaping would render literally as
        // &lt;. The persisted row keeps the raw proposal, as before.
        result_summary: proposal.slice(PROPOSED_ACTION_PREFIX.length),
        needs_confirm: true,
        message_id: proposalId,
      });
      continue;
    }
    // (d) family-consume(1): the direct run IS the first execution.
    // Fail-closed on RPC error (deny the tool, never bypass).
    let familyAllowed = false;
    let familyRetryAfterMs = 0;
    try {
      const decision = await consumeFamily(ctx.admin, ctx.userId, family, 1);
      familyAllowed = decision.allowed;
      familyRetryAfterMs = decision.retryAfterMs;
    } catch {
      const summary = `Action failed: quota check unavailable — you can retry this action.`;
      await traceTool(
        ctx.admin,
        "tool_result",
        { tool: tc.name, ok: false, error: "quota_unavailable" },
        { family, consumed: 0, guard_decision: false, guard_blocked: true }
      );
      const denied = await persistDeniedToolCall(
        ctx.db,
        conversation.id,
        tc.name,
        summary,
        safeArgs
      );
      toolEvents.push(denied.event);
      continue;
    }
    if (!familyAllowed) {
      const summary =
        `Action failed: tool family quota exhausted (${family}) — renews tomorrow, ` +
        `or see /plans?reason=assistant_quota.`;
      void recordAssistantAudit(ctx.admin, {
        userId: ctx.userId,
        conversationId: conversation.id,
        actionType: "quota_denied",
        toolName: tc.name,
        summary,
        success: false,
      });
      await traceTool(
        ctx.admin,
        "tool_result",
        { tool: tc.name, ok: false, error: "family_quota", retryAfterMs: familyRetryAfterMs },
        { family, consumed: 0, guard_decision: false, guard_blocked: true }
      );
      const denied = await persistDeniedToolCall(
        ctx.db,
        conversation.id,
        tc.name,
        summary,
        safeArgs
      );
      toolEvents.push(denied.event);
      continue;
    }
    try {
      const { summary, url, deterministic } = await executeAssistantToolCall(tools, ctx.userId, {
        name: tc.name,
        args: tc.args,
      }, message);
      await traceTool(
        ctx.admin,
        "tool_result",
        { tool: tc.name, ok: true },
        { family, consumed: 1, guard_decision: true }
      );
      const safeSummary = redactPii(summary).slice(0, 2000);
      void recordAssistantAudit(ctx.admin, {
        userId: ctx.userId,
        conversationId: conversation.id,
        actionType: "tool_call",
        toolName: tc.name,
        summary: safeSummary,
        success: true,
      });
      const rowId = crypto.randomUUID();
      await ctx.db.from("assistant_messages").insert({
        id: rowId,
        conversation_id: conversation.id,
        client_message_id: crypto.randomUUID(),
        role: "tool",
        content: safeSummary,
        tool_name: tc.name,
        // I1 carrier: the deterministic payload rides the existing tool_args
        // JSONB (no migration); retry/confirm unpack before re-parse.
        tool_args: packToolArgsForPersist(safeArgs, deterministic, url),
      });
      toolEvents.push({
        type: "tool",
        tool: tc.name,
        args: safeArgs,
        // GW3: raw wire copy (React auto-escape owns rendering);
        // `safeSummary` above stays raw for the persisted row.
        result_summary: safeSummary,
        ...(url ? { url } : {}),
        ...(deterministic ? { deterministic } : {}),
        message_id: rowId,
      });
    } catch (toolErr) {
      const msg = toolErr instanceof Error ? toolErr.message : String(toolErr);
      const errDet = thrownDeterministic(toolErr);
      await traceTool(
        ctx.admin,
        "tool_result",
        { tool: tc.name, ok: false, error: msg },
        { family, consumed: 1, guard_decision: true }
      );
      const summary = `Action failed: ${msg.slice(0, 500)} — you can retry this action.`;
      void recordAssistantAudit(ctx.admin, {
        userId: ctx.userId,
        conversationId: conversation.id,
        actionType: "tool_error",
        toolName: tc.name,
        summary,
        success: false,
        errorCode: msg.slice(0, 50),
      });
      const rowId = crypto.randomUUID();
      await ctx.db.from("assistant_messages").insert({
        id: rowId,
        conversation_id: conversation.id,
        client_message_id: crypto.randomUUID(),
        role: "tool",
        content: summary,
        tool_name: tc.name,
        tool_args: packToolArgsForPersist(safeArgs, errDet),
      });
      toolEvents.push({ type: "tool", tool: tc.name, result_summary: summary, error: true, message_id: rowId, ...(errDet ? { deterministic: errDet } : {}) });
    }
  }

  // 8b. anti-hallucinated-save guard (live gap 2026-10-10): the model
  // sometimes claims "saved/remembered" in reply text without proposing a
  // save_memory tool call (screenshot proof: reply-only, no tool card, no
  // DB row). The ONLY trusted save signal is a successful save_memory
  // toolEvent below — never the reply prose. If the reply claims a save
  // but no save_memory succeeded this turn, rewrite to an honest retry
  // message + trace. Successful saves keep the original reply.
  let reply = turn.reply;
  const SAVE_CLAIM_RE =
    /successfully (noted|remembered)|have .*remembered|saved to memory|تم الحفظ|اتحفظ|حفظت|تذكرت|تم التذكر/i;
  const hasSuccessfulSave = toolEvents.some(
    (e) =>
      typeof e === "object" &&
      e !== null &&
      (e as { type?: unknown; tool?: unknown; error?: unknown }).type === "tool" &&
      (e as { tool?: unknown }).tool === "save_memory" &&
      !(e as { error?: unknown }).error
  );
  if (SAVE_CLAIM_RE.test(reply) && !hasSuccessfulSave) {
    reply =
      effectiveLocale === "ar"
        ? "لم يتم الحفظ فعلاً — لم أنفذ أداة الحفظ في هذه المحاولة. قل لي بالنص: Remember this: … وسأحفظها وأعرض بطاقة التأكيد."
        : "That wasn't actually saved — no save ran this turn. Say 'Remember this: …' and I'll save it with a confirmation card.";
    await traceTool(ctx.admin, "tool_result", {
      hallucinated_save_blocked: true,
      original_reply_excerpt: turn.reply.slice(0, 200),
    });
  }

  // 8c. anti-hallucinated-plan guard (spec §5 save-claim guard, corrected):
  // the model sometimes claims "experiment/plan created|updated" in reply
  // text without a successful create_experiment call or a confirmed
  // update_experiment (proposal-only turns read as applied plans). The ONLY
  // trusted plan signals are a non-error create_experiment toolEvent THIS
  // turn, or an update_experiment confirm-success row persisted since
  // conversation start — confirm executes on a LATER /tools turn, never in
  // same-turn toolEvents; a bare PROPOSED_ACTION proposal NEVER counts. If
  // the reply claims a plan outcome but neither signal holds, rewrite to an
  // honest retry message + trace. Genuine successes keep the original reply.
  // Regex note: the English arm widens the spec's `Experiment` pair with
  // `plan` — the spec's own acceptance trio requires "plan updated" to count
  // as a PLAN claim (proposal-only rewrites, post-confirm passes); with /i
  // the two `Experiment`/`experiment` arms already coincide.
  const PLAN_CLAIM_RE =
    /(experiment|plan) (created|updated)|تم (إنشاء|تحديث) (التجربة|الخطة|تجربة|خطة)|أنشأ(ت)? (تجربة|خطة)/i;
  const hasSuccessfulPlanThisTurn = toolEvents.some(
    (e) =>
      typeof e === "object" &&
      e !== null &&
      (e as { type?: unknown; tool?: unknown; error?: unknown }).type === "tool" &&
      (e as { tool?: unknown }).tool === "create_experiment" &&
      !(e as { error?: unknown }).error
  );
  let hasSuccessfulPlan = hasSuccessfulPlanThisTurn;
  if (PLAN_CLAIM_RE.test(reply) && !hasSuccessfulPlan) {
    const { data: planRows } = (await ctx.db
      .from("assistant_messages")
      .select("content")
      .eq("conversation_id", conversation.id)
      .eq("role", "tool")
      .eq("tool_name", "update_experiment")) as unknown as {
      data: Array<{ content: string }> | null;
    };
    // Confirm resolves the proposal row in place (content becomes
    // "Experiment updated (<uuid>)"); proposals ("PROPOSED_ACTION: …") and
    // confirm-failures ("Action failed: …") never satisfy the guard.
    hasSuccessfulPlan = (planRows ?? []).some(
      (r) => typeof r.content === "string" && r.content.startsWith("Experiment updated (")
    );
  }
  if (PLAN_CLAIM_RE.test(reply) && !hasSuccessfulPlan) {
    reply =
      effectiveLocale === "ar"
        ? "لم يتم تطبيق تحديث الخطة فعلاً — لم يتم إنشاء تجربة أو تأكيد أي تحديث. اطلب إنشاء التجربة وسأنفذها، أو أكّد الاقتراح من البطاقة."
        : "That plan update wasn't actually applied — no experiment was created and no update was confirmed. Ask me to create the experiment and I'll run it, or confirm the pending proposal from its card.";
    await traceTool(ctx.admin, "tool_result", {
      hallucinated_plan_blocked: true,
      original_reply_excerpt: turn.reply.slice(0, 200),
    });
  }

  // 9. verifier-as-critic rescan; flagged draft → refusal + trace row.
  // URL support covers evidence rows; startup/memory claims ride the
  // owned-row path in criticScan (token overlap + number containment), so
  // the startup claim carries stage + position ordinal text too — otherwise
  // a grounded "(1/4)" is unmatchable (live regression 2026-10-09).
  const adapted = adaptCitedRows([
    ...(await ownedStartupRows(ctx)).map((claim) => ({ claim })),
    ...(await ownedEvidenceRows(ctx)),
    ...(await ownedMemoryRows(ctx)),
    ...surveyContext.claims.map((claim) => ({ claim, grounding_status: "grounded" })),
    { claim: message, grounding_status: "grounded" },
    ...history.filter((h) => h.role === "user").map((h) => ({ claim: h.content, grounding_status: "grounded" })),
  ]);
  const verdict = criticScan(reply, adapted);
  if (verdict.blocked) {
    reply = refusalFor(effectiveLocale);
    await traceTool(ctx.admin, "tool_result", {
      critic: "blocked",
      unsupported: verdict.unsupported.slice(0, 10),
    });
  }
  const turnOutcome: "success" | "failure" | "partial" = verdict.blocked
    ? "failure"
    : toolEvents.some(
        (event) =>
          typeof event === "object" &&
          event !== null &&
          (event as { error?: unknown }).error === true
      )
      ? "partial"
      : "success";
  const citations = (Array.isArray(turn.citations) ? turn.citations : [])
    .filter(
      (c) =>
        c &&
        CITATION_KINDS.has(c.kind) &&
        UUID.safeParse(c.id).success &&
        typeof c.label === "string"
    )
    .map((c) => ({ kind: c.kind, id: c.id, label: c.label.slice(0, 200) }));
  await persistAssistantTurn(ctx.db, conversation.id, reply, citations);

  // Spend ledger (success AND partial — best-effort, never breaks the stream).
  const totalTokens = (turn.usage ?? []).reduce(
    (sum, u) => sum + (u.totalTokenCount ?? (u.promptTokenCount ?? 0) + (u.candidatesTokenCount ?? 0)),
    0
  );
  const turnCostUsd = extractUsageCost(
    totalTokens > 0 ? { totalTokenCount: totalTokens } : undefined,
    "gemini_call"
  );
  try {
    await spend(`assistant:${ctx.userId}`, turnCostUsd);
  } catch {
    // best-effort only
  }
  if (workspaceId) {
    try {
      const { error } = await ctx.admin.from("trace_events").insert({
        startup_id: null,
        workspace_id: workspaceId,
        actor: "executor",
        event_type: "skill_end",
        payload: { kind: "assistant_turn_usage", total_tokens: totalTokens, cost_estimated: true },
        cost_usd: turnCostUsd,
      });
      if (error) console.warn("[assistant] usage trace failed", error);
    } catch (error) {
      console.warn("[assistant] usage trace failed", error);
    }
  }

  // Cross-session enterprise decision persistence (best-effort async)
  void autoSaveDecisionMemory(ctx.admin, ctx.userId, reply);

  // The connected decisions of the session (Req 5.7) and the outcome of the
  // turn in the Self-Improvement Pipeline (Req 6.1).
  const sessionSummary = buildAssistantSessionSummary(
    conversation.id,
    (historyRows ?? []).map((row) => ({
      role: row.role,
      content: row.content,
      createdAt: row.created_at,
    })),
    reply
  );

  await recordTurnOutcome(ctx, {
    workspaceId,
    conversationId: conversation.id,
    outcome: turnOutcome,
    latencyMs: Date.now() - nowMs,
    costUsd: turnCostUsd,
  });

  return sse([
    ...chunk(reply).map((text) => ({ type: "token", text })),
    ...toolEvents,
    {
      type: "done",
      conversation_id: conversation.id,
      citations,
      deduped: false,
      context_points: contextPoints,
      session_summary: sessionSummary,
    },
  ]);
}

const pageSchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

// Quota snapshot for the list endpoint (F17: visible on load). Reads the
// service-role table directly — assistant_quota has zero public policies,
// so the user-scoped client (RLS) can never see it. Fail-open with used=0:
// worst case the bar under-reports until the first answer lands.
async function readQuotaToday(
  ctx: AssistantHttpContext
): Promise<{ used: number; quota: number }> {
  const quota = ctx.quotaMax || getDailyQuota();
  try {
    const { data } = (await ctx.admin
      .from("assistant_quota")
      .select("day,used_count")
      .eq("user_id", ctx.userId)
      .order("day", { ascending: false })
      .limit(1)
      .maybeSingle()) as unknown as {
      data: { day: string; used_count: number } | null;
    };
    const today = new Date().toISOString().slice(0, 10);
    const used =
      data && data.day === today && Number.isFinite(data.used_count)
        ? data.used_count
        : 0;
    return { used, quota };
  } catch {
    return { used: 0, quota };
  }
}

export async function handleListConversations(
  ctx: AssistantHttpContext,
  query: unknown
): Promise<Response> {
  const parsed = pageSchema.safeParse(query ?? {});
  if (!parsed.success) return json({ error: "Invalid query", code: "INVALID" }, 400);
  const { page, limit } = parsed.data;
  const { data } = (await ctx.db
    .from("assistant_conversations")
    .select("id,title,updated_at")
    .eq("user_id", ctx.userId)
    .order("updated_at", { ascending: false })) as unknown as {
    data: Array<{ id: string; title: string; updated_at: string }> | null;
  };
  const rows = data ?? [];
  const total = rows.length;
  const pageRows = rows.slice((page - 1) * limit, page * limit);
  const ids = pageRows.map((r) => r.id);
  let counts = new Map<string, number>();
  if (ids.length > 0) {
    const { data: msgs } = (await ctx.db
      .from("assistant_messages")
      .select("conversation_id")
      .in("conversation_id", ids)) as unknown as {
      data: Array<{ conversation_id: string }> | null;
    };
    counts = new Map<string, number>();
    for (const m of msgs ?? []) {
      counts.set(m.conversation_id, (counts.get(m.conversation_id) ?? 0) + 1);
    }
  }
  return json(
    {
      conversations: pageRows.map((r) => ({
        id: r.id,
        title: r.title,
        updated_at: r.updated_at,
        message_count: counts.get(r.id) ?? 0,
      })),
      meta: { page, limit, pages: Math.max(1, Math.ceil(total / limit)) },
      quota: await readQuotaToday(ctx),
    },
    200
  );
}

const messagesQuerySchema = z.object({
  before: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});

const toolActionSchema = z.object({
  action: z.enum(["retry", "confirm", "undo"]),
  message_id: UUID,
});

interface ToolMessageRow {
  id: string;
  conversation_id: string;
  role: string;
  content: string;
  tool_name: string | null;
  tool_args: Record<string, unknown> | null;
}

const FAILED_PREFIX = "Action failed:";
const SAVE_RE = /^Saved to memory \(([0-9a-fA-F-]{36})\)$/;
const CREATED_RE = /^Experiment created \(([0-9a-fA-F-]{36})\)$/;

async function releaseProposalClaim(
  db: SupabaseClient,
  row: ToolMessageRow,
  executingContent: string
): Promise<boolean> {
  const { data, error } = await db.from("assistant_messages")
    .update({ content: row.content })
    .eq("id", row.id)
    .eq("content", executingContent)
    .select("id")
    .maybeSingle();
  return !error && !!data;
}

/** Interactive action cards (Project C): retry failed tools, confirm
 * destructive proposals, undo additive tools. Operates on persisted tool
 * rows only; every branch re-validates ownership + args server-side (the
 * client never authorizes an execution). Gateway order (Task 6a) on retry
 * and confirm: ownership → secrets sweep → tool rate → strict re-parse →
 * advisory (retry, 0 units) or consume(1) (confirm, the first execution).
 * Retries NEVER consume; the direct-run consume(1) already charged the turn. */
export async function handleToolAction(
  ctx: AssistantHttpContext,
  rawBody: unknown
): Promise<Response> {
  const parsed = toolActionSchema.safeParse(rawBody);
  if (!parsed.success) return json({ error: "Invalid request", code: "INVALID" }, 400);
  const { action, message_id } = parsed.data;
  const { data: rowData } = await ctx.db
    .from("assistant_messages")
    .select("id,conversation_id,role,content,tool_name,tool_args")
    .eq("id", message_id)
    .maybeSingle();
  const row = rowData as unknown as ToolMessageRow | null;
  if (!row) return json({ error: "Not found", code: "NOT_FOUND" }, 404);
  const conversation = await getOwnedConversation(ctx.db, ctx.userId, row.conversation_id);
  if (!conversation) return json({ error: "Forbidden", code: "FORBIDDEN" }, 403);
  if (ctx.workspaceId && (
    conversation.workspace_id !== ctx.workspaceId ||
    (conversation.startup_id ?? null) !== (ctx.startupId ?? null)
  )) {
    return json({ error: "Assistant workspace changed", code: "CONTEXT_CHANGED" }, 409);
  }
  if (row.role !== "tool" || typeof row.tool_name !== "string") {
    return json({ error: "Not a tool row", code: "NOT_TOOL_ROW" }, 422);
  }
  const tools = ctx.tools ?? defaultTools(
    ctx.db,
    ctx.admin,
    resolveLocale(undefined, ctx.cookieLocale),
    ctx.workspaceId ?? conversation.workspace_id,
    ctx.startupId ?? conversation.startup_id ?? null,
    ctx.delegateAgent
  );
  if (action === "retry") {
    // Split-brain serialization (Task 6b): a concurrent retry of the same
    // row awaits the leader's execution and returns a clone of its card.
    // The get+set below is synchronous (no await between), so exactly one
    // leader can win per message_id per process.
    const inFlight = retryInflight.get(message_id);
    if (inFlight) {
      const shared = await inFlight;
      return shared.clone();
    }
    const task = retryToolRow(ctx, tools, row);
    retryInflight.set(message_id, task);
    try {
      return await task;
    } finally {
      if (retryInflight.get(message_id) === task) retryInflight.delete(message_id);
    }
  }
  if (action === "confirm") return confirmToolRow(ctx, tools, row);
  return undoToolRow(ctx, row);
}

async function persistToolResult(
  ctx: AssistantHttpContext,
  conversationId: string,
  tool: string,
  summary: string,
  args: unknown
): Promise<string> {
  const rowId = crypto.randomUUID();
  await ctx.db.from("assistant_messages").insert({
    id: rowId,
    conversation_id: conversationId,
    client_message_id: crypto.randomUUID(),
    role: "tool",
    content: summary,
    tool_name: tool,
    tool_args: args,
  });
  return rowId;
}

/** Persist a pre-execution denial (chat loop) as a failed card row and build
 * its SSE event. Denials consume NOTHING — the row exists so the user sees
 * (and can retry) the card, not so the turn can charge for it. */
async function persistDeniedToolCall(
  db: SupabaseClient,
  conversationId: string,
  tool: string,
  summary: string,
  toolArgs: unknown
): Promise<{ rowId: string; event: unknown }> {
  const rowId = crypto.randomUUID();
  await db.from("assistant_messages").insert({
    id: rowId,
    conversation_id: conversationId,
    client_message_id: crypto.randomUUID(),
    role: "tool",
    content: summary,
    tool_name: tool,
    tool_args: toolArgs,
  });
  return {
    rowId,
    event: {
      type: "tool",
      tool,
      // GW3: raw wire copy (React auto-escape owns rendering);
      // `content` above stays raw. Shape unchanged (same keys) per the
      // denial-JSON constraint.
      result_summary: summary,
      error: true,
      message_id: rowId,
    },
  };
}

function cardBody(
  tool: string,
  summary: string,
  messageId: string,
  extra?: { url?: string; error?: boolean; needs_confirm?: boolean; deterministic?: DeterministicPayload }
): Response {
  // Route through the shared shape so server cards and client-shaped cards
  // can never drift: proposal/undone markers derive here, not by hand.
  // (Retry/confirm summaries never carry the proposal prefix, so no
  // needs_confirm appears on these responses — same output as before.)
  const shaped = shapeToolCard(tool, summary, {
    ...(extra?.url ? { url: extra.url } : {}),
    ...(extra?.error ? { error: true } : {}),
    messageId,
    ...(extra?.deterministic ? { deterministic: extra.deterministic } : {}),
  });
  return json(
    {
      card: {
        tool: shaped.tool,
        result_summary: shaped.result_summary,
        ...(shaped.url ? { url: shaped.url } : {}),
        ...(shaped.error ? { error: true } : {}),
        ...(shaped.needsConfirm ? { needs_confirm: true } : {}),
        ...(shaped.deterministic ? { deterministic: shaped.deterministic } : {}),
        message_id: messageId,
      },
    },
    200
  );
}

async function retryToolRow(
  ctx: AssistantHttpContext,
  tools: AssistantTools,
  row: ToolMessageRow
): Promise<Response> {
  const toolName = row.tool_name as string;
  // Task 6b L2 closure (spec §5): destructive tools execute ONLY via the
  // confirm path (confirmToolRow REQUIRES destructive, 422 NOT_DESTRUCTIVE
  // otherwise) — the retry path refusing them is the symmetric half. Direct
  // re-execution of a destructive tool via retry would bypass confirmation,
  // so this refusal sits FIRST, before the FAILED_PREFIX check: even a
  // proposal row retried by id names the destructive reason (NOT_DESTRUCTIVE),
  // not NOT_FAILED. Final check order: destructive-refusal → FAILED_PREFIX
  // (NOT_FAILED 409) → executability (UNADVERTISED 422) → secrets (422) →
  // rate (429) → strict re-parse (INVALID_ARGS 422) → family advisory (429)
  // → execute (zero consume).
  if (isDestructiveAssistantTool(toolName)) {
    return json(
      { error: "Destructive tools run only after confirmation — retry is not available", code: "NOT_DESTRUCTIVE" },
      422
    );
  }
  if (!row.content.startsWith(FAILED_PREFIX)) {
    return json({ error: "Only failed actions can be retried", code: "NOT_FAILED" }, 409);
  }
  // [t0] ownership/executability: delegate-wired but gated-denied tools
  // (compare_projects until Task 7/8) never run from the endpoint either —
  // deterministic denial, zero consume. Unknown names land here too, never
  // in an executor fallthrough (trailing-else guard is the second net).
  // Every advertised tool has an executor (advertised === wired), so the
  // executability gate and the advertisement gate agree here.
  if (!hasToolExecutor(toolName)) {
    // Unknown names land here too — and familyOfTool(unknown) is undefined,
    // so the family limb is OMITTED (never family:undefined in the trace).
    // Mirrors the chat-loop unadvertised denial, which carries no family.
    await traceTool(
      ctx.admin,
      "tool_result",
      { tool: toolName, ok: false, error: "unadvertised", retry: true },
      { guard_decision: false, guard_blocked: true }
    );
    return json(
      {
        error: `Tool '${toolName}' is not available yet (owner: ${ownerOfTool(toolName)})`,
        code: "UNADVERTISED",
        owner: ownerOfTool(toolName),
      },
      422
    );
  }
  // Gateway limbs (Task 6a — retries NEVER consume): secrets sweep on the
  // stored args, then the shared tool-call rate bucket, then strict re-parse,
  // then a read-only family advisory. Order mirrors the chat loop; every
  // pre-execution denial returns the pinned denial JSON and runs nothing.
  if (containsBlockedSecretInArgs(argsTextForSweep(row.tool_args))) {
    return denialJson("SECRET_IN_ARGS", 0, 422);
  }
  const toolRate = await checkToolRate(ctx);
  if (toolRate.limited) {
    return denialJson("RATE_LIMITED", toolRate.retryAfter, 429);
  }
  // [t2] unpack the I1 carrier, then strict re-parse (stored args are
  // untrusted; zod strips the reserved key anyway, but the documented
  // contract is unpack-first so future non-stripping schemas stay safe).
  const { args: storedArgs } = unpackPersistedToolArgs(row.tool_args);
  let tc: AssistantToolCall;
  try {
    tc = parseAssistantToolCall(row.tool_name as string, storedArgs);
  } catch {
    return json({ error: "Stored args no longer valid", code: "INVALID_ARGS" }, 422);
  }
  // Advisory only: a retry re-runs an already-spent turn, so it must never
  // consume a second family unit. Deny when exhausted NOW, else execute.
  // Fail-closed on RPC error (deny, never bypass — mirrors the chat quota
  // QUOTA_UNAVAILABLE precedent above).
  try {
    const advisory = await checkFamilyAdvisory(ctx.admin, ctx.userId, familyOfTool(tc.name));
    if (!advisory.allowed) {
      return denialJson(
        "FAMILY_QUOTA",
        Math.max(1, Math.ceil(advisory.retryAfterMs / 1000)),
        429
      );
    }
  } catch {
    return json(
      { error: "Quota check unavailable. Try again shortly.", code: "QUOTA_UNAVAILABLE", retryAfter: 60 },
      429,
      60
    );
  }
  const safeArgs = JSON.parse(redactPii(JSON.stringify(tc.args)));
  await traceTool(
    ctx.admin,
    "tool_call",
    { tool: tc.name, args: safeArgs, retry: true },
    { family: familyOfTool(tc.name) }
  );
  try {
    const { summary, url, deterministic } = await executeAssistantToolCall(tools, ctx.userId, tc);
    await traceTool(
      ctx.admin,
      "tool_result",
      { tool: tc.name, ok: true, retry: true },
      { family: familyOfTool(tc.name), consumed: 0, guard_decision: true }
    );
    const safeSummary = redactPii(summary).slice(0, 2000);
    // I1 carrier: fresh deterministic payload rides the new row's tool_args
    // (no migration); stale carrier content dies with the old row.
    const rowId = await persistToolResult(
      ctx,
      row.conversation_id,
      tc.name,
      safeSummary,
      packToolArgsForPersist(safeArgs, deterministic, url)
    );
    return cardBody(tc.name, safeSummary, rowId, {
      ...(url ? { url } : {}),
      ...(deterministic ? { deterministic } : {}),
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    await traceTool(
      ctx.admin,
      "tool_result",
      { tool: tc.name, ok: false, retry: true, error: msg },
      { family: familyOfTool(tc.name), consumed: 0, guard_decision: true }
    );
    const summary = `Action failed: ${msg.slice(0, 500)} — you can retry this action.`;
    const errDet = thrownDeterministic(err);
    // I1 carrier: a thrown deterministic payload is packed with the failed
    // row (no migration) so reload + the card response carry it alike.
    const rowId = await persistToolResult(
      ctx,
      row.conversation_id,
      tc.name,
      summary,
      packToolArgsForPersist(safeArgs, errDet)
    );
    return cardBody(tc.name, summary, rowId, { error: true, ...(errDet ? { deterministic: errDet } : {}) });
  }
}

async function confirmToolRow(
  ctx: AssistantHttpContext,
  tools: AssistantTools,
  row: ToolMessageRow
): Promise<Response> {
  if (!row.content.startsWith(PROPOSED_ACTION_PREFIX)) {
    return json({ error: "Proposal already resolved", code: "ALREADY_RESOLVED" }, 409);
  }
  if (!isDestructiveAssistantTool(row.tool_name as string)) {
    return json({ error: "Only destructive tools need confirmation", code: "NOT_DESTRUCTIVE" }, 422);
  }
  // [t0] ownership/executability (defense in depth: a stored row naming a
  // gated-denied tool never runs). Every advertised tool has an executor
  // (advertised === wired), so this gate agrees with the chat ownership
  // gate — no advertised-but-denied window.
  if (!hasToolExecutor(row.tool_name as string)) {
    await traceTool(
      ctx.admin,
      "tool_result",
      { tool: row.tool_name, ok: false, error: "unadvertised", confirmed: true },
      { family: familyOfTool(row.tool_name as string), guard_decision: false, guard_blocked: true }
    );
    return json(
      {
        error: `Tool '${row.tool_name}' is not available yet (owner: ${ownerOfTool(row.tool_name as string)})`,
        code: "UNADVERTISED",
        owner: ownerOfTool(row.tool_name as string),
      },
      422
    );
  }
  // Gateway limbs (Task 6a — confirm IS the first execution: consumes 1
  // family unit; retries never do). Secrets sweep, then rate, then strict
  // re-parse, then family-consume(1), then execute.
  if (containsBlockedSecretInArgs(argsTextForSweep(row.tool_args))) {
    return denialJson("SECRET_IN_ARGS", 0, 422);
  }
  const toolRate = await checkToolRate(ctx);
  if (toolRate.limited) {
    return denialJson("RATE_LIMITED", toolRate.retryAfter, 429);
  }
  // [t2] unpack the I1 carrier, then strict re-parse (proposal rows persist
  // clean args today, but the contract is unpack-first for packed rows).
  const { args: storedArgs } = unpackPersistedToolArgs(row.tool_args);
  let tc: AssistantToolCall;
  try {
    tc = parseAssistantToolCall(row.tool_name as string, storedArgs);
  } catch {
    return json({ error: "Stored args no longer valid", code: "INVALID_ARGS" }, 422);
  }
  // Claim the pending proposal atomically before consuming quota or executing
  // any external side effect. Concurrent browser clicks and Telegram retries
  // can only let one request transition the row from its exact pending value.
  const executingContent = `${EXECUTING_ACTION_PREFIX}${row.content.slice(PROPOSED_ACTION_PREFIX.length)}`;
  const { data: claimed, error: claimError } = await ctx.db.from("assistant_messages")
    .update({ content: executingContent })
    .eq("id", row.id)
    .eq("content", row.content)
    .select("id")
    .maybeSingle();
  if (claimError) return json({ error: "Could not claim this action", code: "CLAIM_FAILED" }, 500);
  if (!claimed) return json({ error: "Action is already being processed", code: "ALREADY_RESOLVED" }, 409);

  // First-execution consume (quota semantics: the direct run and the confirm
  // each consume exactly 1). Fail-closed on RPC error (deny, never bypass).
  try {
    const decision = await consumeFamily(ctx.admin, ctx.userId, familyOfTool(tc.name), 1);
    if (!decision.allowed) {
      if (!(await releaseProposalClaim(ctx.db, row, executingContent))) {
        return json({ error: "Could not restore the unconfirmed action", code: "CLAIM_RELEASE_FAILED" }, 500);
      }
      return denialJson(
        "FAMILY_QUOTA",
        Math.max(1, Math.ceil(decision.retryAfterMs / 1000)),
        429
      );
    }
  } catch {
    if (!(await releaseProposalClaim(ctx.db, row, executingContent))) {
      return json({ error: "Could not restore the unconfirmed action", code: "CLAIM_RELEASE_FAILED" }, 500);
    }
    return json(
      { error: "Quota check unavailable. Try again shortly.", code: "QUOTA_UNAVAILABLE", retryAfter: 60 },
      429,
      60
    );
  }
  const safeArgs = JSON.parse(redactPii(JSON.stringify(tc.args)));
  await traceTool(
    ctx.admin,
    "tool_call",
    { tool: tc.name, args: safeArgs, confirmed: true },
    { family: familyOfTool(tc.name) }
  );
  try {
    const { summary, url, deterministic } = await executeAssistantToolCall(tools, ctx.userId, tc);
    await traceTool(
      ctx.admin,
      "tool_result",
      { tool: tc.name, ok: true, confirmed: true },
      { family: familyOfTool(tc.name), consumed: 1, guard_decision: true }
    );
    const safeSummary = redactPii(summary).slice(0, 2000);
    // Resolve in place: the proposal row becomes the result row, so a
    // double-click confirm finds no proposal marker (409, no re-execution).
    const { data: resolved, error: resolveError } = await ctx.db.from("assistant_messages").update({
      content: safeSummary,
      tool_args: packToolArgsForPersist(tc.args, deterministic, url),
    }).eq("id", row.id).eq("content", executingContent).select("id").maybeSingle();
    if (resolveError || !resolved) {
      // Leave the execution claim in place. The external side effect already
      // succeeded, so a retry must not replay it if result persistence failed.
      return json({
        error: "Action completed but its result could not be saved. Check the target before retrying.",
        code: "ACTION_RESULT_UNSAVED",
      }, 500);
    }
    return cardBody(tc.name, safeSummary, row.id, {
      ...(deterministic ? { deterministic } : {}),
    });
  } catch (err) {
    // Task 6b scoping: a cross-user experiment_id throws NOT_OWNED from the
    // DAL (assertOwnsStartup). That is an ownership denial, not a failed
    // execution — surface 403 FORBIDDEN (same code as the undo path's
    // NOT_OWNED mapping) instead of a retryable failed card. The family unit
    // is already consumed (consume-on-attempt, 6a semantics — exactly 1, no
    // double-charge); the row is untouched so no failed card is persisted.
    if (isExperimentOwnershipError(err)) {
      return json({ error: "Forbidden", code: "FORBIDDEN" }, 403);
    }
    const msg = err instanceof Error ? err.message : String(err);
    await traceTool(
      ctx.admin,
      "tool_result",
      { tool: tc.name, ok: false, confirmed: true, error: msg },
      { family: familyOfTool(tc.name), consumed: 1, guard_decision: true }
    );
    const summary = tc.name === "delegate_platform_agent"
      ? `Action outcome could not be confirmed: ${msg.slice(0, 350)}. Verify the specialist's result before sending it again.`
      : `Action failed: ${msg.slice(0, 500)} — submit a new request if needed.`;
    if (tc.name !== "delegate_platform_agent") {
      await ctx.db.from("assistant_messages").update({ content: summary })
        .eq("id", row.id).eq("content", executingContent);
    }
    const errDet = thrownDeterministic(err);
    return cardBody(tc.name, summary, row.id, { error: true, ...(errDet ? { deterministic: errDet } : {}) });
  }
}

async function undoToolRow(
  ctx: AssistantHttpContext,
  row: ToolMessageRow
): Promise<Response> {
  const tool = row.tool_name as string;
  if (tool !== "save_memory" && tool !== "create_experiment") {
    return json({ error: "This action cannot be undone", code: "NOT_UNDOABLE" }, 422);
  }
  if (row.content.startsWith(FAILED_PREFIX) || row.content.endsWith(UNDONE_SUFFIX)) {
    return json({ error: "Nothing to revert", code: "NOTHING_TO_REVERT" }, 409);
  }
  const m = tool === "save_memory" ? SAVE_RE.exec(row.content) : CREATED_RE.exec(row.content);
  if (!m) return json({ error: "No created row to revert", code: "NO_RESULT_ID" }, 422);
  const createdId = m[1];
  if (tool === "save_memory") {
    const { data: memData } = await ctx.db
      .from("companion_memory")
      .select("id")
      .eq("id", createdId)
      .eq("user_id", ctx.userId)
      .maybeSingle();
    if (!memData) return json({ error: "Memory not found", code: "NOT_FOUND" }, 404);
    const { error: deleteError } = (await ctx.db
      .from("companion_memory")
      .delete()
      .eq("id", createdId)
      .eq("user_id", ctx.userId)) as unknown as { error: { message: string } | null };
    if (deleteError) return json({ error: "Undo failed", code: "UNDO_FAILED" }, 500);
  } else {
    try {
      await deleteExperiment(ctx.db, ctx.userId, createdId);
    } catch (e) {
      const code = e instanceof Error ? e.message : String(e);
      if (code === "NOT_FOUND") return json({ error: "Experiment not found", code: "NOT_FOUND" }, 404);
      if (code === "NOT_OWNED") return json({ error: "Forbidden", code: "FORBIDDEN" }, 403);
      if (code === "NOT_DRAFT") {
        return json({ error: "Only draft experiments can be reverted", code: "NOT_DRAFT" }, 409);
      }
      return json({ error: "Undo failed", code: "UNDO_FAILED" }, 500);
    }
  }
  await ctx.db
    .from("assistant_messages")
    .update({ content: `${row.content}${UNDONE_SUFFIX}` })
    .eq("id", row.id);
  return json({ undone: true, tool }, 200);
}

export async function handleGetMessages(  ctx: AssistantHttpContext,
  id: string,
  query: unknown
): Promise<Response> {
  if (!UUID.safeParse(id).success) return json({ error: "Invalid id", code: "INVALID" }, 400);
  const conversation = await getOwnedConversation(ctx.db, ctx.userId, id);
  if (!conversation) return json({ error: "Forbidden", code: "FORBIDDEN" }, 403);
  const parsed = messagesQuerySchema.safeParse(query ?? {});
  if (!parsed.success) return json({ error: "Invalid query", code: "INVALID" }, 400);
  const { before, limit } = parsed.data;
  let q = ctx.db
    .from("assistant_messages")
    .select("id,role,content,tool_name,tool_args,citations,created_at")
    .eq("conversation_id", id)
    .order("seq", { ascending: true });
  if (before) q = q.lt("created_at", before);
  const { data } = (await q.limit(limit + 1)) as unknown as {
    data: Row[] | null;
  };
  const rows = data ?? [];
  const has_more = rows.length > limit;
  return json({ messages: rows.slice(0, limit), has_more }, 200);
}

const titleSchema = z.object({ title: z.string().min(1).max(200) });

export async function handleRenameConversation(
  ctx: AssistantHttpContext,
  id: string,
  rawBody: unknown
): Promise<Response> {
  if (!UUID.safeParse(id).success) return json({ error: "Invalid id", code: "INVALID" }, 400);
  const conversation = await getOwnedConversation(ctx.db, ctx.userId, id);
  if (!conversation) return json({ error: "Forbidden", code: "FORBIDDEN" }, 403);
  const parsed = titleSchema.safeParse(rawBody);
  if (!parsed.success) return json({ error: "Invalid title", code: "INVALID" }, 400);
  await ctx.db
    .from("assistant_conversations")
    .update({ title: parsed.data.title, updated_at: new Date((ctx.nowMs ?? Date.now)()).toISOString() })
    .eq("id", id);
  return json({ id, title: parsed.data.title }, 200);
}

export async function handleDeleteConversation(
  ctx: AssistantHttpContext,
  id: string
): Promise<Response> {
  if (!UUID.safeParse(id).success) return json({ error: "Invalid id", code: "INVALID" }, 400);
  const conversation = await getOwnedConversation(ctx.db, ctx.userId, id);
  if (!conversation) return json({ error: "Forbidden", code: "FORBIDDEN" }, 403);
  await ctx.db.from("assistant_conversations").delete().eq("id", id);
  return json({ id, deleted: true }, 200);
}

export async function handleGetPrefs(ctx: AssistantHttpContext): Promise<Response> {  const { data } = await ctx.db
    .from("assistant_prefs")
    .select("float_enabled,active_conversation_id")
    .eq("user_id", ctx.userId)
    .maybeSingle();
  const row = (data as unknown as {
    float_enabled: boolean;
    active_conversation_id: string | null;
  } | null) ?? { float_enabled: false, active_conversation_id: null };
  return json(
    { float_enabled: row.float_enabled, active_conversation_id: row.active_conversation_id },
    200
  );
}

const prefsSchema = z.object({
  float_enabled: z.boolean(),
  active_conversation_id: UUID.nullable().optional(),
});

export async function handlePutPrefs(
  ctx: AssistantHttpContext,
  rawBody: unknown
): Promise<Response> {
  const parsed = prefsSchema.safeParse(rawBody);
  if (!parsed.success) return json({ error: "Invalid prefs", code: "INVALID" }, 400);
  const { float_enabled, active_conversation_id } = parsed.data;
  // An omitted active_conversation_id preserves the stored value — a plain
  // upsert would otherwise null out the pinned thread on float-only writes.
  let activeId: string | null = active_conversation_id ?? null;
  if (active_conversation_id === undefined) {
    const { data: current } = await ctx.db
      .from("assistant_prefs")
      .select("active_conversation_id")
      .eq("user_id", ctx.userId)
      .maybeSingle();
    activeId =
      (current as unknown as { active_conversation_id: string | null } | null)
        ?.active_conversation_id ?? null;
  } else if (active_conversation_id) {
    const owned = await getOwnedConversation(ctx.db, ctx.userId, active_conversation_id);
    if (!owned) return json({ error: "Forbidden", code: "FORBIDDEN" }, 403);
  }
  await ctx.db.from("assistant_prefs").upsert({
    user_id: ctx.userId,
    float_enabled,
    active_conversation_id: activeId,
    updated_at: new Date((ctx.nowMs ?? Date.now)()).toISOString(),
  });
  // Select-after-write: prove the row landed and echo stored state.
  const { data: stored } = await ctx.db
    .from("assistant_prefs")
    .select("float_enabled,active_conversation_id")
    .eq("user_id", ctx.userId)
    .maybeSingle();
  const row = (stored as unknown as {
    float_enabled: boolean;
    active_conversation_id: string | null;
  } | null) ?? { float_enabled, active_conversation_id: activeId };
  return json(
    { float_enabled: row.float_enabled, active_conversation_id: row.active_conversation_id },
    200
  );
}

// Route-layer helper: read the caller's entitlement via the service-role
// client (user_entitlements has no RLS read policies � agent/route.ts:1904).
// Fail-closed: unreadable entitlement throws (routes map to 429).
export async function resolveEntitlementFor(
  admin: SupabaseClient,
  userId: string
): Promise<EntitlementStatus | null> {
  const { data, error } = await admin
    .from("user_entitlements")
    .select("status")
    .eq("user_id", userId)
    .maybeSingle();
  if (error) throw error;
  const status = (data as unknown as { status?: unknown } | null)?.status;
  return typeof status === "string" ? (status as EntitlementStatus) : "legacy";
}

