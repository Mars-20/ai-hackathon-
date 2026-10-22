/**
 * Phase 11 — wiring ports.
 *
 * Spec: Professional AI Harness  |  Requirements: 2.4, 3.3, 4.1, 4.5, 5.2,
 *       6.1, 6.3
 *
 * HERMAS is the only component that talks to the Continuity Layer, the
 * Self-Improvement Pipeline and the Integration Harness. Those three
 * subsystems are reached exclusively through the ports declared here, so the
 * orchestrator never imports a database client, a webhook engine or an
 * improvement store.
 *
 * Pure module: no `server-only` guard, no Supabase import — every side effect
 * is injected, so the wiring is unit testable without a database.
 */

// ── Continuity (Req 2.4, 5.2) ─────────────────────────────────────────────────

/** The kinds of memory a context point may hold. */
export type SessionContextType =
  | "decision"
  | "assumption"
  | "experiment"
  | "context"
  | "summary";

/** How urgent a context point is. */
export type SessionContextPriority = "low" | "medium" | "high";

/**
 * One memory point handed to a Pack.
 *
 * The embedding never leaves the Continuity Layer: a Pack receives the readable
 * content and its metadata, nothing else.
 */
export interface SessionContextPoint {
  id: string;
  type: SessionContextType;
  content: string;
  priority: SessionContextPriority;
  /** ISO timestamp of the moment the point was written. */
  createdAt: string;
}

/**
 * Loads the context a session resumes with.
 *
 * At most `min(10, available)` points are returned (Req 5.2); the loader
 * enforces the cap, HERMAS only passes the result on.
 */
export type SessionContextLoader = (
  workspaceId: string,
  intent: string
) => Promise<SessionContextPoint[]>;

/** The structural shape of a continuity memory point (no import required). */
export interface MemoryPointLike {
  id: string;
  content: string;
  createdAt: Date;
  metadata: { type: string; priority: string };
}

const CONTEXT_TYPES: SessionContextType[] = [
  "decision",
  "assumption",
  "experiment",
  "context",
  "summary",
];

const CONTEXT_PRIORITIES: SessionContextPriority[] = ["low", "medium", "high"];

function asContextType(value: string): SessionContextType {
  return CONTEXT_TYPES.includes(value as SessionContextType)
    ? (value as SessionContextType)
    : "context";
}

function asContextPriority(value: string): SessionContextPriority {
  return CONTEXT_PRIORITIES.includes(value as SessionContextPriority)
    ? (value as SessionContextPriority)
    : "medium";
}

/**
 * Projects continuity memory points onto the pack-facing shape.
 *
 * Unknown types and priorities fall back to safe defaults rather than being
 * dropped: losing a decision because of a new memory type would be worse than
 * mislabelling it.
 */
export function toSessionContextPoints(
  points: MemoryPointLike[]
): SessionContextPoint[] {
  return points.map((point) => ({
    id: point.id,
    type: asContextType(point.metadata.type),
    content: point.content,
    priority: asContextPriority(point.metadata.priority),
    createdAt:
      point.createdAt instanceof Date
        ? point.createdAt.toISOString()
        : new Date(point.createdAt).toISOString(),
  }));
}

/**
 * Adapts a continuity loader into the port HERMAS consumes.
 */
export function createSessionContextLoader(
  load: (
    workspaceId: string,
    intent: string
  ) => Promise<MemoryPointLike[]>
): SessionContextLoader {
  return async (workspaceId, intent) =>
    toSessionContextPoints(await load(workspaceId, intent));
}

// ── Self-improvement (Req 6.1, 6.3) ───────────────────────────────────────────

/** How a recorded interaction ended. */
export type SignalOutcome = "success" | "failure" | "partial";

/** The user's own rating of an answer. */
export type UserRating = "positive" | "negative";

/**
 * The metadata of one interaction.
 *
 * There is deliberately no field for conversation text: a signal carries the
 * outcome and the context, never the content (Req 6.3).
 */
export interface ImprovementSignalInput {
  workspaceId: string;
  packId: string;
  toolName: string;
  sessionId: string;
  /** The message the signal belongs to, when it belongs to one. */
  messageId?: string;
  outcome: SignalOutcome;
  userRating?: UserRating;
  verifierAccepted: boolean;
  latencyMs: number;
  costUsd: number;
  createdAt: Date;
}

/**
 * The options a port may be called with.
 *
 * `signal` is aborted when the caller gave the operation up — a HERMAS call
 * that overran its deadline, for example. A port that writes anything
 * side-effecting has to check it before it writes: a write that lands after
 * the caller moved on is a duplicate, not a recovery.
 */
export interface HermasPortOptions {
  /** Aborted when the caller gave the operation up. */
  signal?: AbortSignal;
}

/** True when the operation was already given up. */
export function isAborted(options?: HermasPortOptions): boolean {
  return options?.signal?.aborted === true;
}

/** Records one interaction in the Self-Improvement Pipeline. */
export type ImprovementRecorder = (
  signal: ImprovementSignalInput,
  options?: HermasPortOptions
) => Promise<unknown>;

// ── Integration harness (Req 4.1, 4.5) ───────────────────────────────────────

/**
 * The event names HERMAS publishes.
 *
 * The Integration Harness owns the delivery of these names to the workspace
 * subscribers; HERMAS only announces them.
 */
export const HERMAS_EVENT_TYPES = {
  DECISION_CREATED: "decision:created",
  HEALTH_ALERT: "health:alert",
  EXPERIMENT_COMPLETED: "experiment:completed",
  L3_APPROVAL_REQUIRED: "l3:approval:required",
  PACK_ERROR: "pack:error",
  BUDGET_THRESHOLD_REACHED: "budget:threshold:reached",
  WEEKLY_SUMMARY_READY: "weekly:summary:ready",
} as const;

export type HermasEventType =
  (typeof HERMAS_EVENT_TYPES)[keyof typeof HERMAS_EVENT_TYPES];

/** One event HERMAS announces to the Integration Harness. */
export interface HarnessEventInput {
  eventType: HermasEventType | string;
  workspaceId: string;
  sessionId?: string;
  payload?: Record<string, unknown>;
}

/** Publishes an event to the subscribers of the workspace. */
export type HarnessEventPublisher = (
  event: HarnessEventInput,
  options?: HermasPortOptions
) => Promise<void> | void;

// ── Session summary (Req 5.7) ────────────────────────────────────────────────

/** One decision of the current session, as shown in the session summary. */
export interface SessionDecision {
  id: string;
  content: string;
  /** ISO timestamp of the decision. */
  createdAt: string;
}

/**
 * The connected decisions of a session.
 *
 * Req 5.7 — while a session is live, every answer is built on what came
 * before it, so the decisions of the session are kept in one place.
 */
export interface SessionSummary {
  sessionId: string;
  decisions: SessionDecision[];
  /** Number of decisions kept in the summary. */
  count: number;
}

/** The maximum number of decisions a session summary keeps. */
export const MAX_SESSION_SUMMARY_DECISIONS = 20;

/**
 * Builds the session summary from the decisions recorded so far.
 *
 * The newest decision comes first: it is the one the next answer builds on.
 */
export function buildSessionSummary(
  sessionId: string,
  decisions: SessionDecision[]
): SessionSummary {
  const ordered = [...decisions]
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .slice(0, MAX_SESSION_SUMMARY_DECISIONS);
  return {
    sessionId,
    decisions: ordered,
    count: ordered.length,
  };
}
