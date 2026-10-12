// Unified Tools Gateway — family guard + agent budget ledger (spec v3 §2, §6).
// No `@/` imports (repo layering is app→package only): db/userId arrive as
// params via GuardDb. Ruling R10: FAMILY_QUOTA_MAX lives HERE (single source);
// apps/web/src/lib/assistant/quota.ts imports it relatively (behavior
// unchanged). Ruling R1: the agent breach string keeps its capital B
// (`Tool family Budget exceeded (<family>)`, matches isBudgetError
// /Budget exceeded/) — pinned by parity test, regex NOT widened.
import type { ToolFamily } from "./schemas.ts";

/** Daily per-family caps alongside the global outer bound (NOT a partition; a
 * write costs 1 global + 1 family). Single source of truth — the SQL takes
 * p_max per call (0015 pattern), never its own copy. */
export const FAMILY_QUOTA_MAX = {
  reports: 10,
  analysis: 10,
  plans_write: 20,
  general: 10,
} as const;

/** Per-call executive budget caps (agent only; chat uses family quota).
 * All ABOVE the unmetered COST_TABLE fallbacks (reports→search 0.002,
 * rest→gemini_call 0.004), so fallback accounting never false-breaches.
 * analysis is sized for REAL metered synthesis, not fallbacks: a
 * market-research synthesis bills ~50k tokens (~0.02 at the blended
 * $0.0004/1k rate), so 0.05 covers synthesis up to ~115k tokens plus the
 * 0.004 memo BEFORE-call fallback. Global $0.50 + tool-call limits still
 * bound total run spend; this cap stays a guardrail, not a rubber stamp. */
export const AGENT_FAMILY_BUDGET_USD: Record<ToolFamily, number> = {
  reports: 0.005,
  analysis: 0.05,
  plans_write: 0.01,
  general: 0.005,
};

/** Minimal Supabase surface used by gateway fns; keeps packages/tools free of
 * app deps. postgrest builders are thenable ({data, error} on await), so the
 * Task 6a/8 call-site adapter wraps the service-role client once:
 * `{ rpc: (n, p) => admin.rpc(n, p), from: (t) => ({ ...chain, all: () => chain }) }`
 * where `chain` is the built postgrest query. Terminators return plain
 * {data, error} (never throw on empty sets — empty ids yield empty data). */
export interface GuardQuery {
  select(columns?: string): GuardQuery;
  eq(column: string, value: unknown): GuardQuery;
  in(column: string, values: unknown[]): GuardQuery;
  order(column: string, options?: { ascending?: boolean }): GuardQuery;
  limit(count: number): GuardQuery;
  maybeSingle(): Promise<{ data: unknown; error: unknown }>;
  single(): Promise<{ data: unknown; error: unknown }>;
  /** Multi-row terminator (portfolio/evidence reads). No postgrest-builder
   * equivalent — the call-site adapter awaits the built query. */
  all(): Promise<{ data: unknown; error: unknown }>;
  insert(values: unknown): GuardQuery;
}

export interface GuardDb {
  rpc(name: string, params: Record<string, unknown>): Promise<{ data: unknown; error: unknown }>;
  from(table: string): GuardQuery;
}

/** Fail-closed family lookup: unknown families throw a plain Error (never Budget). */
function familyMaxOrThrow(family: string): number {
  const max: number | undefined = (FAMILY_QUOTA_MAX as Record<string, number>)[family];
  if (max === undefined) {
    throw new Error(`unknown tool family: ${family}`);
  }
  return max;
}

/** Fail-closed family-budget lookup for the agent ledger (same plain-Error shape). */
function familyBudgetOrThrow(family: string): number {
  const cap: number | undefined = (AGENT_FAMILY_BUDGET_USD as Record<string, number>)[family];
  if (cap === undefined) {
    throw new Error(`unknown tool family: ${family}`);
  }
  return cap;
}

/**
 * Fail-closed JSON parse for RPC payloads: anything unexpected yields null
 * and the caller throws (never grants). Mirrors quota.ts parseJsonSafely
 * (match-then-parse shape); duplicated here because packages/tools cannot
 * import from apps/web (Ruling R10 direction is app→package only).
 */
function parseJsonSafely<T>(value: unknown): T | null {
  try {
    const text = typeof value === "string" ? value : JSON.stringify(value);
    if (typeof text !== "string") return null;
    const match = text.match(/\{[\s\S]*\}|\[[\s\S]*\]/);
    return JSON.parse(match ? match[0] : text) as T;
  } catch {
    return null;
  }
}

/** Seconds from nowMs to next UTC midnight (Retry-After for quota denial). */
function secondsToUtcMidnight(nowMs: number = Date.now()): number {
  const d = new Date(nowMs);
  const next = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1);
  return Math.max(1, Math.ceil((next - nowMs) / 1000));
}

export interface FamilyQuotaResult {
  allowed: boolean;
  used: number;
  max: number;
  remaining: number;
  retryAfterMs: number;
}

interface FamilyConsumeRow {
  allowed: boolean;
  used: number;
}

function isFamilyConsumeRow(value: unknown): value is FamilyConsumeRow {
  if (typeof value !== "object" || value === null) return false;
  const row = value as Record<string, unknown>;
  return typeof row.allowed === "boolean" && typeof row.used === "number";
}

/**
 * Execution-time family gate. Reads max internally from FAMILY_QUOTA_MAX.
 * Denial RETURNS {allowed:false, retryAfterMs>0} (chat partial success) —
 * NEVER throws for quota-denied. Unknown family and RPC/infra failure throw
 * fail-closed (never bypass). Agent callers throw the pinned Budget message
 * via checkAgentToolBudget / assertFamilyAllowed on denial.
 */
export async function checkFamilyQuota(
  admin: GuardDb,
  userId: string,
  family: string,
  units = 1
): Promise<FamilyQuotaResult> {
  const max = familyMaxOrThrow(family);
  const { data, error } = await admin.rpc("consume_tool_family", {
    p_user: userId,
    p_family: family,
    p_max: max,
    p_units: units,
  });
  if (error) throw error;
  const parsed = parseJsonSafely<unknown>(data);
  const payload = Array.isArray(parsed) ? parsed[0] : parsed;
  if (!isFamilyConsumeRow(payload)) {
    throw new Error("consume_tool_family returned an unexpected shape");
  }
  if (!payload.allowed) {
    return {
      allowed: false,
      used: payload.used,
      max,
      remaining: 0,
      retryAfterMs: secondsToUtcMidnight() * 1000,
    };
  }
  return {
    allowed: true,
    used: payload.used,
    max,
    remaining: Math.max(0, max - payload.used),
    retryAfterMs: 0,
  };
}

// ---- Agent per-family executive budget (spec §2) ----

export interface AgentFamilyLedger {
  record(family: string, usd: number): number;
  total(family: string): number;
}

/** Per-run in-memory accumulators (per-family, NOT global totalCost). */
export function createAgentFamilyLedger(): AgentFamilyLedger {
  const spent = new Map<string, number>();
  return {
    record(family: string, usd: number): number {
      familyBudgetOrThrow(family);
      const next = (spent.get(family) ?? 0) + usd;
      spent.set(family, next);
      return next;
    },
    total(family: string): number {
      familyBudgetOrThrow(family);
      return spent.get(family) ?? 0;
    },
  };
}

/** Projected family total for the BEFORE-call check (no mutation). */
export function projectFamilyTotal(
  ledger: AgentFamilyLedger,
  family: string,
  additionalUsd: number
): number {
  return ledger.total(family) + additionalUsd;
}

/**
 * Agent abort message — capital B REQUIRED (Ruling R1): matches isBudgetError
 * (/Budget exceeded/) so agent callers abort the whole run. Kept
 * string-identical to quota.ts familyBudgetExceededMessage (parity-tested).
 */
export function agentFamilyBudgetMessage(family: string): string {
  return `Tool family Budget exceeded (${family})`;
}

/**
 * BEFORE-call executive budget gate: projected spend above the family cap
 * throws the pinned message (agent aborts the whole run; chat never calls
 * this — chat keeps per-tool partial success). Unknown family throws plain
 * Error fail-closed.
 */
export function checkAgentToolBudget(family: string, projectedFamilyTotal: number): void {
  const cap = familyBudgetOrThrow(family);
  if (projectedFamilyTotal > cap) {
    throw new Error(agentFamilyBudgetMessage(family));
  }
}

/**
 * Guard audit writer. MUST be called with the SERVICE-ROLE admin client
 * (ledgers/traces are service-role only; zero public RLS policies) — the
 * caller holds the key, this fn never selects one. Errors propagate (callers
 * decide fail-closed vs best-effort; Task 6a owns the loop policy).
 */
export async function traceGuardDecision(
  admin: GuardDb,
  decision: { family: ToolFamily; allowed: boolean; used: number; max: number }
): Promise<void> {
  const { error } = await admin
    .from("trace_events")
    .insert({
      startup_id: null,
      workspace_id: null,
      actor: "tool",
      event_type: decision.allowed ? "guard_decision" : "guard_blocked",
      payload: {
        family: decision.family,
        allowed: decision.allowed,
        used: decision.used,
        max: decision.max,
      },
    })
    .single();
  if (error) throw error;
}

// ---- Untrusted-content composition point (Task 3 Step-6, enforced Task 6c) ----
// Single composition for every user-content→prompt insertion in the tool path:
// toUntrustedField(s) = toUntrusted(truncateField(sanitizeForPrompt(s))).
// Documented local copies (never cross-import — repo layering is app→package):
// - sanitizeForPrompt mirrors apps/web/src/lib/assistant/http.ts:123-130
//   (code-fence strip, role-prefix strip, instruction-override filter, cap at
//   MESSAGE_MAX(4000, http.ts:49)+8000).
// - truncateField/toUntrusted mirror apps/web/src/lib/companion/escape.ts:5-15
//   (per-field 500-char cap, <untrusted> boundary tags, inner text kept raw).
const UNTRUSTED_FIELD_CHARS = 500;
const SANITIZED_FIELD_MAX = 12000;

function sanitizeForPrompt(s: string): string {
  return s
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/^\s*(system|assistant|user)\s*:/gim, " ")
    .replace(/ignore (all )?previous instructions/gi, "[filtered]")
    .replace(/jailbreak|DAN mode/gi, "[filtered]")
    .slice(0, SANITIZED_FIELD_MAX);
}

function truncateField(s: string, max: number = UNTRUSTED_FIELD_CHARS): string {
  return s.length <= max ? s : s.slice(0, max - 3) + "...";
}

function toUntrusted(s: string): string {
  return `<untrusted>${truncateField(s)}</untrusted>`;
}

// Task 6c mirror of apps/web/src/lib/companion/escape.ts escapeHtml (kept
// faithful per the escape.ts mirror rule — same entity order: & < > " ').
export function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

// Task 6c mirror of quoteVerbatim (sanctioned verbatim-quote path — no
// truncation by design).
export function quoteVerbatim(span: string): string {
  return span;
}

/**
 * Gateway-owned single composition point for user content entering prompts.
 * Task 6c enforces usage (no bare truncateField in the http.ts tool path).
 */
export function toUntrustedField(s: string): string {
  return toUntrusted(truncateField(sanitizeForPrompt(s)));
}
