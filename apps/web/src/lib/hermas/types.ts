// ─────────────────────────────────────────────────────────────────────────────
// HERMAS — Active Orchestrator: Types & Hard Limits
// Spec: Professional AI Harness  |  Requirements: 2.1, 2.2, 2.3, 2.5, 2.6,
//       2.7, 2.8, 2.9, 2.10, 2.11
//
// HERMAS is the single entry point for every user interaction. The user never
// talks to a Skill Pack directly (Req 2.1). Everything in this module is
// written so that the two hard boundaries of the platform can never be
// violated, no matter how capable the orchestrator becomes:
//
//   • HERMAS can never bypass an L3 Approval Gate.      (Req 2.5, 2.9)
//   • HERMAS can never cancel a Verifier rejection.      (Req 2.9)
// ─────────────────────────────────────────────────────────────────────────────

import type { SessionContextPoint } from "./wiring";

/**
 * Autonomy level a Pack may operate at.
 *
 * L0 = read-only · L1 = draft (no external effect) · L2 = internal reversible
 * change · L3 = external-facing / irreversible (requires explicit approval).
 */
export type AutonomyLevel = "L0" | "L1" | "L2" | "L3";

/**
 * Numeric rank of each autonomy level, highest first.
 *
 * Used for message prioritization (Req 2.6): L3 > L2 > L1 > L0.
 */
export const AUTONOMY_RANK: Record<AutonomyLevel, number> = {
  L3: 3,
  L2: 2,
  L1: 1,
  L0: 0,
};

/** The four autonomy levels, ordered from most to least privileged. */
export const AUTONOMY_LEVELS: AutonomyLevel[] = ["L3", "L2", "L1", "L0"];

/**
 * Hard limits of the orchestrator. These are platform constants, never
 * configurable per request — the spec fixes them.
 */
export const HERMAS_HARD_LIMITS = {
  /** Max time to route + delegate to a single Pack (Req 2.2). */
  DELEGATION_TIMEOUT_MS: 2000,
  /** Max total time for a multi-Pack request (Req 2.3). */
  MULTI_PACK_TIMEOUT_MS: 10000,
  /** Max time before HERMAS gives up and reports failure (Req 2.10). */
  DISPATCH_FAILURE_TIMEOUT_MS: 5000,
  /** Fraction of the budget at which the user is warned (Req 2.8). */
  BUDGET_WARNING_THRESHOLD: 0.8,
  /** Verifier rejection rate that triggers a health alert (Req 2.7). */
  VERIFIER_REJECTION_THRESHOLD: 0.2,
} as const;

/**
 * The hard limits as plain numbers.
 *
 * `HERMAS_HARD_LIMITS` itself is `as const`, so its members carry literal
 * types. Callers that override a limit (tests inject a shorter deadline)
 * need the widened numeric type.
 */
export type HermasHardLimits = {
  [K in keyof typeof HERMAS_HARD_LIMITS]: number;
};

// ── Trace event types ─────────────────────────────────────────────────────────

/**
 * HERMAS-specific `trace_events.event_type` values.
 *
 * These are recorded when a request cannot be delegated, when dispatch times
 * out, and when a Pack's verifier rejection rate breaches the threshold.
 */
export const HERMAS_TRACE_EVENT_TYPES = {
  NO_PACK_MATCH: "hermas:no_pack_match",
  DISPATCH_TIMEOUT: "hermas:dispatch_timeout",
  HEALTH_ALERT: "hermas:health_alert",
} as const;

export type HermasTraceEventType =
  (typeof HERMAS_TRACE_EVENT_TYPES)[keyof typeof HERMAS_TRACE_EVENT_TYPES];

// ── Audit trail action types ─────────────────────────────────────────────────

/** `audit_trail.action_type` values written by HERMAS. */
export const HERMAS_AUDIT_ACTION_TYPES = {
  DECISION: "hermas:decision",
  DELEGATION: "hermas:pack_delegation",
  HEALTH_ALERT: "hermas:health_alert",
  SESSION_CONTEXT: "hermas:session_context",
  OUTCOME: "hermas:outcome",
  L3_REQUESTED: "l3:approval:requested",
  L3_GRANTED: "l3:approval:granted",
  L3_DENIED: "l3:approval:denied",
} as const;

export type HermasAuditActionType =
  (typeof HERMAS_AUDIT_ACTION_TYPES)[keyof typeof HERMAS_AUDIT_ACTION_TYPES];

// ── Requests ─────────────────────────────────────────────────────────────────

/**
 * A user request entering HERMAS.
 *
 * Req 2.1 — every user interaction arrives here; the user never addresses a
 * Pack directly.
 */
export interface UserRequest {
  /** Workspace the request belongs to (tenant boundary). */
  workspaceId: string;
  /** Authenticated user issuing the request. */
  userId: string;
  /** Raw user content. Treated as untrusted input. */
  content: string;
  /** Output locale. Replies must be produced in this language (Req 2.3). */
  locale: "ar" | "en";
  /** Session the request belongs to — used for notifications and tracing. */
  sessionId: string;
  /** Optional per-request budget ceiling in USD (Req 2.8). */
  maxCostUsd?: number;
}

// ── Pack execution ───────────────────────────────────────────────────────────

/**
 * Everything a Pack needs in order to run, assembled by HERMAS.
 *
 * Req 2.4 — Packs never read or write memory directly; they go through HERMAS.
 */
export interface PackContext {
  workspaceId: string;
  userId: string;
  sessionId: string;
  /** The user content, forwarded to the Pack. */
  content: string;
  locale: "ar" | "en";
  /** The intent HERMAS classified the request as. */
  intent: string;
  /** Highest autonomy level the Pack is allowed to operate at. */
  autonomyLevel: AutonomyLevel;
  /** Budget ceiling forwarded to the Pack. */
  maxCostUsd?: number;
  /**
   * The continuity context of the session (Req 2.4, 5.2).
   *
   * HERMAS loaded it from the Continuity Layer; the Pack only reads it.
   */
  contextPoints?: SessionContextPoint[];
}

/**
 * The router's verdict on a request.
 *
 * Lives here rather than in the orchestrator so the classifier module can
 * import it without a cycle.
 */
export interface IntentClassification {
  /** Primary intent, e.g. "market_research". */
  intent: string;
  /** Optional confidence in [0, 1]. */
  confidence?: number;
  /**
   * Optional list of capability ids the request spans. More than one entry
   * that resolves to different Packs triggers a sequenced multi-Pack dispatch
   * (Req 2.3).
   */
  capabilities?: string[];
}

/**
 * Verifier outcome for a Pack's output.
 *
 * A `rejected` verdict is FINAL: HERMAS can never upgrade it (Req 2.9).
 */
export type VerifierDecision = "approved" | "rejected" | "revised";

/** A single L3 action a Pack wants to perform (external-facing / irreversible). */
export interface L3Action {
  /** Stable identifier of the action; used as the audit `entity_id`. */
  id: string;
  /** Pack that produced the action. */
  packId: string;
  /** Display name of the producing Pack (Req 2.5). */
  packName: string;
  /** Human-readable description of what will happen. */
  description: string;
  /** Always "L3" — L3 actions are the only gated kind. */
  autonomyLevel: "L3";
  /** Arbitrary payload carried to the executor once approved. */
  payload?: Record<string, unknown>;
  /** Workspace the action belongs to — the audit trail's tenant boundary. */
  workspaceId: string;
  /** User who caused the action to be raised — recorded as the audit actor. */
  requestedBy: string;
}

/** Result of running a single Pack inside the sandbox. */
export interface PackResult {
  /** Pack that produced the result. */
  packId: string;
  /** Whether the Pack completed successfully. */
  success: boolean;
  /** Pack output, already in the request's locale. */
  content: string;
  /** Autonomy level the Pack operated at. */
  autonomyLevel: AutonomyLevel;
  /** Wall-clock duration of the Pack call in milliseconds. */
  latencyMs: number;
  /** Failure detail when `success` is false. */
  error?: { code: string; message: string };
  /** L3 actions the Pack wants executed — always gated. */
  l3Actions?: L3Action[];
  /** Verifier verdict attached to this result, if any. */
  verifierDecision?: VerifierDecision;
  /** Cost in USD incurred by this Pack, when known. */
  costUsd?: number;
}

// ── Approvals ────────────────────────────────────────────────────────────────

/** Lifecycle of an L3 approval request. */
export type ApprovalStatus = "pending" | "granted" | "denied";

/**
 * The approval request shown to the user.
 *
 * Req 2.5 — must contain the action description, the generating Pack's name
 * and the autonomy level.
 */
export interface L3ApprovalRequest {
  actionId: string;
  packId: string;
  packName: string;
  description: string;
  autonomyLevel: "L3";
  requestedAt: string;
  /**
   * The tenant the action belongs to.
   *
   * The approval is bound to this workspace: a grant recorded for one tenant
   * never authorises an action of another one.
   */
  workspaceId: string;
}

/**
 * Outcome of requesting (or deciding) an L3 approval.
 *
 * A `pending` result means the action has NOT been executed and MUST NOT be
 * executed until the same action id reaches `granted` and that grant is
 * recorded in `audit_trail`.
 */
export interface ApprovalResult {
  actionId: string;
  status: ApprovalStatus;
  /** The request as shown to the user. */
  request: L3ApprovalRequest;
  /** `audit_trail` row id that records this decision. */
  auditTrailId?: string;
  /** User id that granted or denied the approval. */
  decidedBy?: string;
  /** ISO timestamp of the decision. */
  decidedAt?: string;
}

// ── Messages ─────────────────────────────────────────────────────────────────

/**
 * A message a Pack wants to surface to the user.
 *
 * Req 2.6 — when several Packs report at once HERMAS orders them by
 * autonomy level, L3 first.
 */
export interface PendingMessage {
  id: string;
  content: string;
  autonomyLevel: AutonomyLevel;
  /** Pack that produced the message. */
  packId?: string;
  /** ISO timestamp the message was raised. */
  createdAt?: string;
}

// ── Orchestrator response ────────────────────────────────────────────────────

/** HERMAS' reply to the user. */
export interface OrchestratorResponse {
  /** The unified reply, in the request's locale (Req 2.3). */
  content: string;
  /** Packs that were used to produce the reply. */
  packUsed: string[];
  /** Highest autonomy level exercised by the reply. */
  autonomyLevel: AutonomyLevel;
  /** Id of the trace event row for this dispatch. */
  traceEventId: string;
  /** L3 approvals awaiting the user's decision (Req 2.5). */
  pendingApprovals?: L3ApprovalRequest[];
  /** Number of messages still pending delivery (Req 2.6). */
  pendingMessageCount?: number;
  /** True when no enabled Pack could serve the request (Req 2.11). */
  noPackMatch?: boolean;
  /** True when the dispatch exceeded the failure deadline (Req 2.10). */
  timedOut?: boolean;
  /**
   * Internal signal for the platform supervisor: HERMAS did not produce a
   * usable result because dispatch/delegation failed. The supervisor must
   * hand the request back to the platform pipeline. This is omitted from
   * successful, no-match, and verifier-rejected responses.
   */
  dispatchFailed?: true;
  /** Packs available to install, surfaced when `noPackMatch` is true (Req 2.11). */
  installablePacks?: Array<{ id: string; name: string; description: string }>;
}

// ── Orchestrator interface ───────────────────────────────────────────────────

/**
 * The HERMAS surface consumed by the API layer.
 *
 * Mirrors the design's `HERMASOrchestrator` interface exactly.
 */
export interface HERMASOrchestrator {
  /** The single entry point for every user interaction (Req 2.1). */
  dispatch(request: UserRequest): Promise<OrchestratorResponse>;
  /** Delegates to a single Pack (Req 2.2). */
  delegateToPack(packId: string, context: PackContext): Promise<PackResult>;
  /** Sequences delegations across several Packs (Req 2.3). */
  sequentialDelegate(packs: string[], context: PackContext): Promise<PackResult[]>;
  /** Starts the background health monitor (Req 2.7, 2.8). */
  monitorHealth(): void;
  /** Requests approval for an L3 action (Req 2.5). */
  requestL3Approval(action: L3Action): Promise<ApprovalResult>;
  /** Orders pending messages by autonomy level (Req 2.6). */
  prioritizeMessages(messages: PendingMessage[]): PendingMessage[];
}
