// ─────────────────────────────────────────────────────────────────────────────
// Agent family-ledger helpers (tools-gateway Task 8) — moved byte-identical
// out of `src/app/api/agent/route.ts` (Task-8 build fix): Next.js route
// modules may only export the HTTP surface, so these helpers live here and
// the route imports them. No logic changes.
// ─────────────────────────────────────────────────────────────────────────────
import { extractUsageCost } from "@/lib/cost";
import type { CostKind } from "@/lib/cost";
import {
  AGENT_FAMILY_BUDGET_USD,
  agentFamilyBudgetMessage,
  checkAgentToolBudget,
  projectFamilyTotal,
} from "../../../../../packages/tools/tool-guard.ts";
import type { AgentFamilyLedger } from "../../../../../packages/tools/tool-guard.ts";
import {
  createExperiment as gatewayCreateExperiment,
  runValidation as gatewayRunValidation,
} from "../../../../../packages/tools/plans.ts";

// ── Task 8 (tools-gateway): agent-side gateway bindings ──────────────────────
// Stage-scoped explicit gateway calls only (spec §4.1): intake MAY call
// run_validation, market/memo MAY call get_portfolio_status/compare_projects,
// experiment MAY call create_experiment/update_experiment. All other stages →
// NO gateway tools. The helpers below are the pipeline's clamp + idempotency
// surface (tested via reporting.test.ts); skill DEFS above are untouched.

// Intake `create_experiment` maps to the gateway `createExperiment` fn and
// intake `run_validation` to gateway `runValidation` (spec wins, Ruling R3).
// Re-exported references (never wrappers) so identity holds across modules.
export const AGENT_STAGE_GATEWAY_TOOLS = {
  create_experiment: gatewayCreateExperiment,
  run_validation: gatewayRunValidation,
} as const;

// Per-family unmetered fallback costs (spec §2): reports≈DB read→search,
// analysis/plans_write/general→gemini_call — all BELOW the family caps, so
// fallback accounting never false-breaches. Uses the extractUsageCost single
// source with a variable kind (never a direct table literal and never a
// hardcoded gemini fallback call — both pinned by rate-limit/budget-metering
// static tests).
const AGENT_FAMILY_FALLBACK_KIND: Record<string, CostKind> = {
  reports: "search",
  analysis: "gemini_call",
  plans_write: "gemini_call",
  general: "gemini_call",
};

export function agentFamilyFallbackCost(family: string): number {
  const kind = AGENT_FAMILY_FALLBACK_KIND[family];
  if (!kind) {
    throw new Error(`unknown tool family: ${family}`);
  }
  return extractUsageCost(undefined, kind);
}

// BEFORE-call executive budget gate over the per-family ledger (spec §2):
// projected spend above the family cap throws the pinned message so the run
// aborts whole (chat never calls this — chat keeps per-tool partial success).
// Pure check — records nothing by itself. Unknown family throws fail-closed.
export function assertAgentFamilyBudget(
  ledger: AgentFamilyLedger,
  family: string,
  additionalUsd: number
): void {
  checkAgentToolBudget(family, projectFamilyTotal(ledger, family, additionalUsd));
}

export interface AgentFamilyBreach {
  message: string;
  code: "TOOL_FAMILY_BUDGET_EXCEEDED";
  deterministic: boolean;
  consumed: boolean;
  retryAfter: number;
  family: string;
  projected: number;
  cap: number;
}

// Deterministic metered-breach card: breach consumes NOTHING (consumed:false)
// and carries retryAfter 60. Callers trace it as `verification` with
// `guard_blocked:true` (TraceEventType has no guard_blocked variant and the
// trace CHECK gains it only via the Task-5 migration — NO migration here),
// then rethrow with retryAfter so the SSE error propagates it.
export function agentFamilyBreach(family: string, projected: number): AgentFamilyBreach {
  const cap = (AGENT_FAMILY_BUDGET_USD as Record<string, number>)[family];
  if (cap === undefined) {
    throw new Error(`unknown tool family: ${family}`);
  }
  return {
    message: agentFamilyBudgetMessage(family),
    code: "TOOL_FAMILY_BUDGET_EXCEEDED",
    deterministic: true,
    consumed: false,
    retryAfter: 60,
    family,
    projected,
    cap,
  };
}

// Intake idempotency (Review Focus 4): FNV-1a 32-bit hex of the validation
// input. `run_validation` re-executes when the underlying data changed —
// compare against the last run's hash stored in the trace payload (NO new
// column, NO migration).
export function hashValidationInput(input: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}

export function findLastValidationHash(
  trace: Array<{ payload: Record<string, unknown> }>
): string | null {
  for (let i = trace.length - 1; i >= 0; i--) {
    const candidate = trace[i]?.payload?.validation_input_hash;
    if (typeof candidate === "string" && candidate.length > 0) return candidate;
  }
  return null;
}

export function shouldRevalidateIntake(
  trace: Array<{ payload: Record<string, unknown> }>,
  validationInputHash: string
): boolean {
  return findLastValidationHash(trace) !== validationInputHash;
}

// Forced-draft clamp (spec §5, gateway contract mirror): the model-proposed
// status is IGNORED — the server forces draft before persist (approved-at-
// birth rows could never be undone per deleteExperiment NOT_DRAFT).
export function clampExperimentStatusToDraft(experiment: { status?: string | null }): {
  status: "draft";
  requested: string | null;
  clamped: boolean;
} {
  const requested = typeof experiment.status === "string" ? experiment.status : null;
  if (requested === "draft") {
    return { status: "draft", requested, clamped: false };
  }
  return { status: "draft", requested, clamped: true };
}
