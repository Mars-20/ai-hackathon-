// ─────────────────────────────────────────────────────────────────────────────
// HERMAS — Active Orchestrator
// Spec: Professional AI Harness  |  Requirements: 2.1–2.11
//
// HERMAS is the single entry point for every user interaction (Req 2.1). It
// classifies the request, selects the Skill Pack whose declared capabilities
// match the intent, delegates, and aggregates the result into one reply.
//
// The two boundaries that may never move live in `approval-gate.ts`; this file
// routes around them, never through them:
//   • no L3 action runs without an audited approval (Req 2.5, 2.9);
//   • a Verifier rejection is final (Req 2.9).
//
// ── Budget model ─────────────────────────────────────────────────────────────
// The spec states three overlapping deadlines. They are reconciled as:
//   • DELEGATION_TIMEOUT_MS (2s)  — the WHOLE single-Pack dispatch: classify,
//     select, delegate, and collect the result.
//   • MULTI_PACK_TIMEOUT_MS (10s) — the WHOLE multi-Pack dispatch.
//   • DISPATCH_FAILURE_TIMEOUT_MS (5s) — the deadline for HERMAS to have
//     delegated to at least one Pack. It bounds the "classify + select + send"
//     phase. It is NOT a cap on a multi-Pack run, which the spec allows to
//     take up to 10s (Req 2.3) — a 5s cap there would contradict Req 2.3.
// ─────────────────────────────────────────────────────────────────────────────

import { randomUUID } from "node:crypto";

import {
  type PackSummary,
} from "@/lib/registry/types";
import { skillPackRegistry } from "@/lib/registry/skill-pack-registry";
import { SandboxManager, type SandboxResult } from "@/lib/registry/sandbox-manager";

import {
  ApprovalGate,
  prioritizeMessages as prioritizeMessagesPure,
  supabaseAuditRecorder,
  type AuditRecorder,
} from "./approval-gate";
import {
  HERMAS_HARD_LIMITS,
  HERMAS_TRACE_EVENT_TYPES,
  HERMAS_AUDIT_ACTION_TYPES,
  type AutonomyLevel,
  type HermasHardLimits,
  type HERMASOrchestrator,
  type L3Action,
  type ApprovalResult,
  type IntentClassification,
  type L3ApprovalRequest,
  type OrchestratorResponse,
  type PackContext,
  type PackResult,
  type PendingMessage,
  type UserRequest,
} from "./types";
import {
  HERMAS_EVENT_TYPES,
  isAborted,
  type HarnessEventInput,
  type HarnessEventPublisher,
  type HermasPortOptions,
  type ImprovementRecorder,
  type ImprovementSignalInput,
  type SessionContextLoader,
  type SessionContextPoint,
} from "./wiring";

// ── Ports ────────────────────────────────────────────────────────────────────

/** A trace event HERMAS wants recorded in `trace_events`. */
export interface HermasTraceEvent {
  eventType: string;
  workspaceId: string;
  sessionId: string;
  packId?: string;
  payload: Record<string, unknown>;
}

/** A message HERMAS pushes to the user (or to the session owner). */
export interface HermasNotification {
  kind:
    | "no_pack_match"
    | "dispatch_timeout"
    | "health_alert"
    | "budget_warning"
    | "l3_approval_required";
  workspaceId: string;
  sessionId?: string;
  userId?: string;
  message: string;
  payload?: Record<string, unknown>;
}

/** The router's verdict on a request. */
export type { IntentClassification } from "./types";

/** A Pack's verifier rejection rate over a rolling window. */
export interface PackRejectionRate {
  packId: string;
  /** Number of rejections in the window. */
  rejections: number;
  /** Number of verification events in the window. */
  total: number;
  /** rejections / total (0 when total is 0). */
  rate: number;
}

/** Options for the background health monitor. */
export interface HermasHealthOptions {
  /** Workspace whose Packs are watched. */
  workspaceId?: string;
  /** Session whose cost is watched for the budget alert. */
  sessionId?: string;
  /** Budget ceiling in USD; the alert fires at 80% of it (Req 2.8). */
  maxCostUsd?: number;
  /** Length of the verifier-rejection window in minutes (Req 2.7). */
  windowMinutes?: number;
  /** How often the monitor runs. Defaults to 60 seconds. */
  intervalMs?: number;
}

/** Construction options for {@link HermasOrchestrator}. */
export interface HermasOrchestratorOptions {
  /** Router/classifier. Defaults to the Groq classifier. */
  classifyIntent?: (request: UserRequest) => Promise<IntentClassification>;
  /** Packs enabled for a workspace. Defaults to the registry. */
  listWorkspacePacks?: (workspaceId: string) => Promise<PackSummary[]>;
  /** Every Pack in the Registry, used for the "installable packs" list. */
  listInstalledPacks?: () => Promise<PackSummary[]>;
  /** Runs a Pack. Injected by the runtime wiring (design §Q7: in-process calls). */
  runPack?: (packId: string, context: PackContext) => Promise<PackResult>;
  /** Persists a trace event. Returns the row id when it has one. */
  recordTrace?: (
    event: HermasTraceEvent
  ) => Promise<string | void> | string | void;
  /** Pushes a notification to the user. */
  notify?: (notification: HermasNotification) => void | Promise<void>;
  /** Reads the verifier rejection rate per Pack over a window. */
  readRejectionRates?: (
    workspaceId: string,
    windowMinutes: number
  ) => Promise<PackRejectionRate[]>;
  /** Reads the accumulated cost of a session in USD. */
  readSessionCost?: (sessionId: string) => Promise<number>;
  /** The approval gate. */
  approvalGate?: ApprovalGate;
  /** The audit recorder the gate uses. */
  audit?: AuditRecorder;
  /**
   * Loads the continuity context of a session (Req 2.4, 5.2).
   *
   * HERMAS is the only component that reaches the Continuity Layer; a Pack
   * receives the points through {@link PackContext.contextPoints} and never
   * touches the memory store itself.
   */
  loadSessionContext?: SessionContextLoader;
  /** Records the outcome of every task execution (Req 6.1, 6.3). */
  improvement?: ImprovementRecorder;
  /** Announces events to the Integration Harness (Req 4.1, 4.5). */
  publishEvent?: HarnessEventPublisher;
  /** Clock, injectable for deterministic tests. */
  now?: () => number;
  /** Overrides for the hard limits — used by tests only. */
  limits?: Partial<HermasHardLimits>;
}

/** Thrown when no pack runtime is wired for the delegated Pack. */
export class PackRuntimeUnavailableError extends Error {
  readonly code = "PACK_RUNTIME_UNAVAILABLE";
  constructor(packId: string) {
    super(
      `No pack runtime is wired for "${packId}". ` +
        `HERMAS needs a runPack implementation to execute a Skill Pack.`
    );
    this.name = "PackRuntimeUnavailableError";
  }
}

// ── Capability matching ─────────────────────────────────────────────────────

/**
 * Intent → capability synonyms.
 *
 * The router speaks in user intents; Packs declare capabilities. This table
 * bridges the two vocabularies so a request is not lost merely because the
 * classifier words it differently from the manifest.
 */
export const CAPABILITY_ALIASES: Record<string, string[]> = {
  lead_finder: ["icp_targeting"],
  icp: ["icp_targeting"],
  icp_sizing: ["icp_targeting"],
  brand: ["brand_naming", "positioning_strategy", "competitor_differentiation"],
  brand_identity: [
    "brand_naming",
    "positioning_strategy",
    "competitor_differentiation",
  ],
  customer_comms: ["reply_drafting", "style_matching"],
  customer_communication: ["reply_drafting", "style_matching", "fact_grounding"],
  reply: ["reply_drafting"],
  health: ["business_health_analysis", "health_report"],
  business_health: ["business_health_analysis", "health_report", "attention_ranking"],
  assumptions: ["assumption_mapping"],
  survey: ["survey_design"],
  survey_designer: ["survey_design"],
  experiment: ["experiment_design"],
  memo: ["decision_memo"],
  responses: ["response_analysis"],
};

/** Normalises an intent or capability id for comparison. */
export function normalizeCapability(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[\s\-/]+/g, "_")
    .replace(/[^a-z0-9_]/g, "");
}

/**
 * True when `capability` satisfies `intent`.
 *
 * Matching is exact, prefix, or substring — plus the alias table. Substring
 * matching is what lets "validate my idea" reach the "startup_validation"
 * capability, and "brand" reach "brand_naming".
 */
export function capabilityMatchesIntent(capability: string, intent: string): boolean {
  const cap = normalizeCapability(capability);
  const want = normalizeCapability(intent);
  if (!cap || !want) return false;
  if (cap === want) return true;
  if (cap.startsWith(want) || want.startsWith(cap)) return true;
  if (cap.includes(want) || want.includes(cap)) return true;

  for (const alias of CAPABILITY_ALIASES[want] ?? []) {
    const normalizedAlias = normalizeCapability(alias);
    if (cap === normalizedAlias) return true;
    if (cap.startsWith(normalizedAlias) || normalizedAlias.startsWith(cap)) {
      return true;
    }
  }
  return false;
}

/**
 * Selects the Packs whose declared capabilities satisfy the given intents.
 *
 * The returned order follows the order of the workspace's Pack list, so the
 * sequence is stable across runs.
 */
export function selectPacksByCapability(
  packs: PackSummary[],
  intents: string[]
): PackSummary[] {
  if (intents.length === 0) return [];
  return packs.filter((pack) => {
    const capabilities = Array.isArray(pack.capabilities) ? pack.capabilities : [];
    return intents.some((intent) =>
      capabilities.some((capability) => capabilityMatchesIntent(capability, intent))
    );
  });
}

// ── Pure predicates (used by the property tests) ─────────────────────────────

/**
 * True when the budget alert must fire.
 *
 * The alert fires at 80% of the configured limit (Req 2.8).
 */
export function shouldFireBudgetAlert(
  currentCostUsd: number,
  limitUsd: number,
  threshold: number = HERMAS_HARD_LIMITS.BUDGET_WARNING_THRESHOLD
): boolean {
  if (!Number.isFinite(currentCostUsd) || !Number.isFinite(limitUsd)) return false;
  if (limitUsd <= 0) return false;
  return currentCostUsd >= limitUsd * threshold;
}

/** The verifier rejection rate of a Pack, as a fraction in [0, 1]. */
export function computeRejectionRate(rejections: number, total: number): number {
  if (!Number.isFinite(rejections) || !Number.isFinite(total)) return 0;
  if (total <= 0) return 0;
  const rate = rejections / total;
  if (rate < 0) return 0;
  return rate > 1 ? 1 : rate;
}

/** True when a Pack's rejection rate breaches the health threshold (Req 2.7). */
export function isUnhealthyRate(
  rate: number,
  threshold: number = HERMAS_HARD_LIMITS.VERIFIER_REJECTION_THRESHOLD
): boolean {
  if (!Number.isFinite(rate)) return false;
  return rate > threshold;
}

// ── Orchestrator ─────────────────────────────────────────────────────────────

/**
 * The HERMAS Active Orchestrator.
 *
 * Req 2.1 — the user never talks to a Pack directly; everything arrives here.
 */
export class HermasOrchestrator implements HERMASOrchestrator {
  private readonly _limits: HermasHardLimits;
  private readonly _now: () => number;
  private readonly _classifyIntent: (request: UserRequest) => Promise<IntentClassification>;
  private readonly _listWorkspacePacks: (workspaceId: string) => Promise<PackSummary[]>;
  private readonly _listInstalledPacks: () => Promise<PackSummary[]>;
  private readonly _runPack: (packId: string, context: PackContext) => Promise<PackResult>;
  private readonly _recordTrace: (
    event: HermasTraceEvent
  ) => Promise<string | void> | string | void;
  private readonly _notify: (notification: HermasNotification) => void | Promise<void>;
  private readonly _readRejectionRates: (
    workspaceId: string,
    windowMinutes: number
  ) => Promise<PackRejectionRate[]>;
  private readonly _readSessionCost: (sessionId: string) => Promise<number>;
  private readonly _approvalGate: ApprovalGate;
  private readonly _sandbox: SandboxManager;
  private readonly _audit: AuditRecorder;
  private readonly _loadSessionContext?: SessionContextLoader;
  private readonly _improvement?: ImprovementRecorder;
  private readonly _publishEvent?: HarnessEventPublisher;

  private _healthTimer: ReturnType<typeof setInterval> | undefined;
  private _healthOptions: HermasHealthOptions = {};

  constructor(options: HermasOrchestratorOptions = {}) {
    this._limits = { ...HERMAS_HARD_LIMITS, ...(options.limits ?? {}) };
    this._now = options.now ?? (() => Date.now());
    this._classifyIntent = options.classifyIntent ?? defaultClassifier;
    this._listWorkspacePacks =
      options.listWorkspacePacks ?? ((workspaceId) => skillPackRegistry.listForWorkspace(workspaceId));
    this._listInstalledPacks =
      options.listInstalledPacks ?? (() => skillPackRegistry.listInstalledPacks());
    this._runPack = options.runPack ?? defaultRunPack;
    this._recordTrace = options.recordTrace ?? defaultTraceRecorder;
    this._notify = options.notify ?? (() => undefined);
    this._readRejectionRates =
      options.readRejectionRates ?? defaultRejectionRateReader;
    this._readSessionCost = options.readSessionCost ?? defaultSessionCostReader;
    this._audit = options.audit ?? supabaseAuditRecorder;
    this._approvalGate = new ApprovalGate({ audit: options.audit });
    this._loadSessionContext = options.loadSessionContext;
    this._improvement = options.improvement;
    this._publishEvent = options.publishEvent;
    this._sandbox = new SandboxManager({
      timeoutMs: this._limits.DELEGATION_TIMEOUT_MS,
    });
  }

  // ── dispatch ───────────────────────────────────────────────────────────────

  /**
   * Entry point for a user interaction explicitly delegated to HERMAS.
   *
   * Req 2.1, 2.2, 2.3, 2.10, 2.11.
   *
   * Pack execution is optional and may be unavailable. The supervisor marks
   * failed or timed-out dispatches as unanswered so the caller can continue
   * through the platform pipeline. A no-Pack match and a verifier rejection
   * are valid HERMAS outcomes and are not replaced by that fallback.
   */
  async dispatch(request: UserRequest): Promise<OrchestratorResponse> {
    const startedAt = this._now();
    const traceEventId = randomUUID();

    // Phase 1 — classify + select. Bounded by the dispatch-failure deadline:
    // if HERMAS cannot even delegate to a Pack within 5 seconds it must say
    // so (Req 2.10).
    const preparation = await this._raceWithTimeout(
      this._prepareDispatch(request),
      this._limits.DISPATCH_FAILURE_TIMEOUT_MS
    );

    if (preparation.timedOut) {
      await this._recordTimeout(request, traceEventId, "dispatch_preparation");
      return this._timeoutResponse(request, traceEventId, startedAt);
    }

    if (preparation.error) {
      await this._recordTimeout(request, traceEventId, "dispatch_error");
      return this._timeoutResponse(request, traceEventId, startedAt);
    }

    const { classification, packs, matched } = preparation.value;

    if (matched.length === 0) {
      // Req 2.11 — tell the user the request is outside the enabled Packs'
      // scope and show what is available to install.
      const installable = await this._listInstalledPacks().catch(() => [] as PackSummary[]);
      const enabledNames = packs.map((p) => p.name);
      const message = noPackMatchMessage(request.locale, enabledNames);

      await this._recordTrace({
        eventType: HERMAS_TRACE_EVENT_TYPES.NO_PACK_MATCH,
        workspaceId: request.workspaceId,
        sessionId: request.sessionId,
        payload: {
          intent: classification.intent,
          requested_capabilities: classification.capabilities ?? [classification.intent],
          enabled_packs: enabledNames,
        },
      });
      await this._notify({
        kind: "no_pack_match",
        workspaceId: request.workspaceId,
        sessionId: request.sessionId,
        userId: request.userId,
        message,
        payload: { intent: classification.intent },
      });

      return {
        content: message,
        packUsed: [],
        autonomyLevel: "L0",
        traceEventId,
        noPackMatch: true,
        installablePacks: installable.map((pack) => ({
          id: pack.id,
          name: pack.name,
          description: "",
        })),
      };
    }

    // Phase 2 — delegate.
    // The continuity context of the session is loaded before any Pack runs
    // (Req 2.4, 5.2): HERMAS owns the memory, the Pack only reads the points
    // it is handed.
    const contextPoints = await this._loadContext(request, classification.intent);
    const context = this._buildContext(request, classification, matched, contextPoints);
    const budgetMs =
      matched.length === 1
        ? this._limits.DELEGATION_TIMEOUT_MS
        : this._limits.MULTI_PACK_TIMEOUT_MS;

    await this._auditDelegation(request, matched, contextPoints.length);

    // Collected as each Pack finishes, so a multi-Pack run that overruns its
    // deadline can still return the Packs that did complete (design case 2).
    const completed: PackResult[] = [];

    const delegation = await this._raceWithTimeout(
      matched.length === 1
        ? this._delegateSingle(matched[0], context)
        : this._delegateMulti(matched, context, budgetMs, (result) =>
            completed.push(result)
          ),
      budgetMs
    );

    if (delegation.timedOut) {
      // Design case 2 — a multi-Pack run that overruns returns what it has,
      // with a warning, and records a timeout event.
      const partial = [...completed];
      await this._recordTimeout(request, traceEventId, "delegation");
      const approvals = await this._requestApprovals(request, partial);
      await this._recordOutcomes(request, partial);
      await this._announceOutcome(request, partial, approvals);
      return this._buildResponse(
        request,
        traceEventId,
        startedAt,
        partial,
        true,
        approvals
      );
    }

    if (delegation.error) {
      // The delegation failed as a whole, so the result set is unknown. The
      // request is answered as partial instead of reading an undefined list.
      await this._recordTimeout(request, traceEventId, "delegation_error");
      const approvals = await this._requestApprovals(request, []);
      await this._announceOutcome(request, [], approvals);
      return this._buildResponse(
        request,
        traceEventId,
        startedAt,
        [],
        true,
        approvals
      );
    }

    const results = delegation.value;
    const approvals = await this._requestApprovals(request, results);
    await this._recordOutcomes(request, results);
    await this._announceOutcome(request, results, approvals);
    return this._buildResponse(
      request,
      traceEventId,
      startedAt,
      results,
      false,
      approvals
    );
  }

  // ── delegation ─────────────────────────────────────────────────────────────

  /**
   * Delegates to a single Pack.
   *
   * The Pack runs inside the sandbox, so a failing Pack returns a failed
   * result instead of interrupting the dispatch (Req 1.5).
   *
   * Req 2.2
   */
  async delegateToPack(packId: string, context: PackContext): Promise<PackResult> {
    const startedAt = this._now();
    const outcome: SandboxResult<PackResult> = await this._sandbox.executePack(
      packId,
      () => this._runPack(packId, context)
    );

    if (!outcome.success || !outcome.data) {
      return {
        packId,
        success: false,
        content: "",
        autonomyLevel: context.autonomyLevel,
        latencyMs: this._now() - startedAt,
        error: {
          code: outcome.error?.code ?? "PACK_ERROR",
          message: outcome.error?.message ?? "Pack execution failed.",
        },
      };
    }

    return {
      ...outcome.data,
      latencyMs: outcome.data.latencyMs ?? this._now() - startedAt,
    };
  }

  /**
   * Sequences delegations across several Packs.
   *
   * Each Pack is delegated to in turn; a Pack that fails or times out does not
   * stop the others (Req 1.5). The whole sequence is bounded by
   * `deadlineMs`, and whatever completed before the deadline is returned.
   *
   * Req 2.3
   */
  async sequentialDelegate(
    packs: string[],
    context: PackContext,
    deadlineMs: number = this._limits.MULTI_PACK_TIMEOUT_MS,
    onResult?: (result: PackResult) => void
  ): Promise<PackResult[]> {
    const results: PackResult[] = [];
    const deadline = this._now() + deadlineMs;

    for (const packId of packs) {
      const remaining = deadline - this._now();
      if (remaining <= 0) break;

      const timed = await this._raceWithTimeout(
        this.delegateToPack(packId, context),
        Math.min(remaining, this._limits.DELEGATION_TIMEOUT_MS)
      );

      if (timed.timedOut) {
        const failure: PackResult = {
          packId,
          success: false,
          content: "",
          autonomyLevel: context.autonomyLevel,
          latencyMs: Math.max(0, deadline - this._now()),
          error: {
            code: "DELEGATION_TIMEOUT",
            message: `Pack "${packId}" did not finish within the delegation limit.`,
          },
        };
        results.push(failure);
        onResult?.(failure);
        continue;
      }

      if (timed.error) {
        // The delegation rejected: the Pack result is unknown, so the failure
        // is reported as a Pack failure instead of an undefined entry.
        const failure: PackResult = {
          packId,
          success: false,
          content: "",
          autonomyLevel: context.autonomyLevel,
          latencyMs: Math.max(0, deadline - this._now()),
          error: {
            code: "DELEGATION_ERROR",
            message: `Pack "${packId}" could not be delegated.`,
          },
        };
        results.push(failure);
        onResult?.(failure);
        continue;
      }

      results.push(timed.value);
      onResult?.(timed.value);
    }

    return results;
  }

  // ── approval gate (delegated) ──────────────────────────────────────────────

  /** Requests approval for an L3 action (Req 2.5). */
  async requestL3Approval(action: L3Action): Promise<ApprovalResult> {
    return this._approvalGate.requestL3Approval(action);
  }

  /** Orders pending messages by autonomy level, L3 first (Req 2.6). */
  prioritizeMessages(messages: PendingMessage[]): PendingMessage[] {
    return prioritizeMessagesPure(messages);
  }

  // ── health monitor ─────────────────────────────────────────────────────────

  /**
   * Starts the background health monitor.
   *
   * Every `intervalMs` (default 60s) it checks the verifier rejection rate of
   * each active Pack over a 10-minute window and fires a health alert above
   * 20% (Req 2.7), and checks the session budget and fires a budget alert at
   * 80% of the limit (Req 2.8).
   *
   * Idempotent — calling it twice does not start a second interval.
   */
  monitorHealth(options: HermasHealthOptions = {}): void {
    this._healthOptions = { ...this._healthOptions, ...options };
    if (this._healthTimer) return;

    const intervalMs = this._healthOptions.intervalMs ?? 60_000;
    this._healthTimer = setInterval(() => {
      void this.runHealthCheck(this._healthOptions);
    }, intervalMs);

    // Never hold the process open for a health poll.
    if (typeof this._healthTimer === "object" && "unref" in this._healthTimer) {
      (this._healthTimer as { unref: () => void }).unref();
    }
  }

  /** Stops the background health monitor. */
  stopHealthMonitor(): void {
    if (!this._healthTimer) return;
    clearInterval(this._healthTimer);
    this._healthTimer = undefined;
  }

  /**
   * Runs one health check pass.
   *
   * Exposed separately from the interval so the behaviour can be tested
   * without waiting for a timer.
   */
  async runHealthCheck(
    options: HermasHealthOptions = {}
  ): Promise<HermasNotification[]> {
    const merged = { ...this._healthOptions, ...options };
    const workspaceId = merged.workspaceId ?? "";
    const windowMinutes = merged.windowMinutes ?? 10;
    const notifications: HermasNotification[] = [];

    // Req 2.7 — verifier rejection rate above 20% in a 10-minute window.
    if (workspaceId) {
      const rates = await this._readRejectionRates(workspaceId, windowMinutes).catch(
        () => [] as PackRejectionRate[]
      );

      for (const entry of rates) {
        if (!isUnhealthyRate(entry.rate, this._limits.VERIFIER_REJECTION_THRESHOLD)) continue;

        await this._recordTrace({
          eventType: HERMAS_TRACE_EVENT_TYPES.HEALTH_ALERT,
          workspaceId,
          sessionId: merged.sessionId ?? "",
          packId: entry.packId,
          payload: {
            rejection_rate: entry.rate,
            rejections: entry.rejections,
            total: entry.total,
            window_minutes: windowMinutes,
            threshold: this._limits.VERIFIER_REJECTION_THRESHOLD,
          },
        });

        const notification: HermasNotification = {
          kind: "health_alert",
          workspaceId,
          sessionId: merged.sessionId,
          message: healthAlertMessage(entry.packId, entry.rate, windowMinutes),
          payload: { packId: entry.packId, rejectionRate: entry.rate },
        };
        notifications.push(notification);
        await this._notify(notification);

        await this._writeAudit({
          workspaceId,
          actorId: "hermas",
          actionType: HERMAS_AUDIT_ACTION_TYPES.HEALTH_ALERT,
          entityType: "skill_pack",
          entityId: entry.packId,
          packId: entry.packId,
          payload: {
            rejection_rate: entry.rate,
            rejections: entry.rejections,
            total: entry.total,
            window_minutes: windowMinutes,
          },
        });

        await this._publish(HERMAS_EVENT_TYPES.HEALTH_ALERT, { workspaceId, sessionId: merged.sessionId }, {
          pack_id: entry.packId,
          rejection_rate: entry.rate,
          rejections: entry.rejections,
          total: entry.total,
          window_minutes: windowMinutes,
        });
      }
    }

    // Req 2.8 — budget alert at 80% of the configured limit.
    if (merged.sessionId && typeof merged.maxCostUsd === "number") {
      const cost = await this._readSessionCost(merged.sessionId).catch(() => 0);
      if (shouldFireBudgetAlert(cost, merged.maxCostUsd, this._limits.BUDGET_WARNING_THRESHOLD)) {
        const notification: HermasNotification = {
          kind: "budget_warning",
          workspaceId,
          sessionId: merged.sessionId,
          message: budgetWarningMessage(cost, merged.maxCostUsd),
          payload: {
            currentCostUsd: cost,
            maxCostUsd: merged.maxCostUsd,
            threshold: this._limits.BUDGET_WARNING_THRESHOLD,
          },
        };
        notifications.push(notification);
        await this._notify(notification);

        await this._publish(
          HERMAS_EVENT_TYPES.BUDGET_THRESHOLD_REACHED,
          { workspaceId, sessionId: merged.sessionId },
          {
            session_id: merged.sessionId,
            current_cost_usd: cost,
            max_cost_usd: merged.maxCostUsd,
            threshold: this._limits.BUDGET_WARNING_THRESHOLD,
          }
        );
      }
    }

    return notifications;
  }

  // ── private ────────────────────────────────────────────────────────────────

  /** Classifies the request and selects the matching Packs. */
  private async _prepareDispatch(request: UserRequest): Promise<{
    classification: IntentClassification;
    packs: PackSummary[];
    matched: PackSummary[];
  }> {
    const classification = await this._classifyIntent(request);
    const packs = await this._listWorkspacePacks(request.workspaceId);
    const intents =
      classification.capabilities && classification.capabilities.length > 0
        ? classification.capabilities
        : [classification.intent];
    const matched = selectPacksByCapability(packs, intents);
    return { classification, packs, matched };
  }

  /** Delegates to exactly one Pack. */
  private async _delegateSingle(
    pack: PackSummary,
    context: PackContext
  ): Promise<PackResult[]> {
    return [await this.delegateToPack(pack.id, context)];
  }

  /** Delegates across several Packs, keeping whatever completes in time. */
  private async _delegateMulti(
    packs: PackSummary[],
    context: PackContext,
    budgetMs: number,
    onResult?: (result: PackResult) => void
  ): Promise<PackResult[]> {
    return this.sequentialDelegate(
      packs.map((p) => p.id),
      context,
      budgetMs,
      onResult
    );
  }

  /** Builds the context handed to a Pack. */
  private _buildContext(
    request: UserRequest,
    classification: IntentClassification,
    matched: PackSummary[],
    contextPoints: SessionContextPoint[] = []
  ): PackContext {
    return {
      workspaceId: request.workspaceId,
      userId: request.userId,
      sessionId: request.sessionId,
      content: request.content,
      locale: request.locale,
      intent: classification.intent,
      autonomyLevel: highestAutonomyLevel(matched),
      maxCostUsd: request.maxCostUsd,
      contextPoints,
    };
  }

  // ── Phase 11 wiring (Req 2.4, 3.3, 4.1, 5.2, 6.1, 6.3) ───────────────────

  // ── Supervisory seams ──────────────────────────────────────────────────────
  //
  // HERMAS is an optional layer on top of the platform: the platform owns the
  // Continuity Layer, the Self-Improvement Pipeline and the Integration
  // Harness, and it keeps working when HERMAS is off or broken. The three
  // methods below are the seams the platform calls HERMAS through — each one
  // either answers or throws, and the caller falls back to its own API.

  /**
   * Loads the continuity context of a session through HERMAS (Req 2.4, 5.2).
   *
   * The context is read from the Continuity Layer the way a Pack's context is
   * read — through HERMAS — and the load is written to the audit trail. A
   * caller that cannot rely on HERMAS asks the Continuity Layer directly.
   */
  async loadSessionContext(
    workspaceId: string,
    intent: string,
    options: { userId?: string; sessionId?: string } = {}
  ): Promise<SessionContextPoint[]> {
    return this._loadContext(
      {
        workspaceId,
        userId: options.userId ?? "",
        sessionId: options.sessionId ?? "",
      },
      intent
    );
  }

  /**
   * Records the outcome of a task in the Self-Improvement Pipeline through
   * HERMAS (Req 6.1, 6.3).
   *
   * Only metadata is recorded — the reply itself never reaches the signal
   * store. A failing signal store throws, so the caller can fall back to its
   * own recorder; the audit row is best effort.
   */
  async recordOutcome(
    signal: ImprovementSignalInput,
    options?: HermasPortOptions
  ): Promise<void> {
    if (!this._improvement) {
      throw new Error("HERMAS has no Self-Improvement port");
    }
    // The caller gave up on this operation: the platform path is already
    // writing the same signal. Writing it here as well would duplicate it.
    if (isAborted(options)) return;
    await this._improvement(signal, options);
    await this._writeAudit({
      workspaceId: signal.workspaceId,
      actorId: signal.sessionId,
      actionType: HERMAS_AUDIT_ACTION_TYPES.OUTCOME,
      entityType: "session",
      entityId: signal.sessionId,
      packId: signal.packId,
      payload: {
        outcome: signal.outcome,
        tool_name: signal.toolName,
        verifier_accepted: signal.verifierAccepted,
        latency_ms: signal.latencyMs,
        cost_usd: signal.costUsd,
      },
    });
  }

  /**
   * Announces one event to the Integration Harness through HERMAS
   * (Req 4.1, 4.5).
   *
   * A missing publisher throws, so the caller can publish the event itself.
   */
  async publishEvent(
    event: HarnessEventInput,
    options?: HermasPortOptions
  ): Promise<void> {
    if (!this._publishEvent) {
      throw new Error("HERMAS has no Integration Harness port");
    }
    // The caller gave up on this operation: the platform path is already
    // delivering the same event. Delivering it here as well would duplicate
    // the webhook.
    if (isAborted(options)) return;
    await this._publishEvent(event, options);
  }

  /**
   * Loads the continuity context of a session.
   *
   * A failing Continuity Layer must not fail the request: the dispatch
   * continues without context rather than without an answer.
   */
  private async _loadContext(
    request: { workspaceId: string; userId: string; sessionId: string },
    intent: string
  ): Promise<SessionContextPoint[]> {
    if (!this._loadSessionContext) return [];
    // The loader error has to reach the caller: the supervisor turns it into
    // the platform fallback. A swallowed error would let the breaker record a
    // success while every request silently loses its context.
    const points = await this._loadSessionContext(
      request.workspaceId,
      intent
    );
    if (!Array.isArray(points)) return [];
    try {
      await this._writeAudit({
        workspaceId: request.workspaceId,
        actorId: request.userId,
        actionType: HERMAS_AUDIT_ACTION_TYPES.SESSION_CONTEXT,
        entityType: "session",
        entityId: request.sessionId,
        payload: {
          intent,
          context_points: points.length,
        },
      });
    } catch {
      // The audit is best effort: a failing audit must not fail the request.
    }
    return points;
  }

  /**
   * Records the delegation of a request in the audit trail (Req 3.3).
   */
  private async _auditDelegation(
    request: UserRequest,
    matched: PackSummary[],
    contextPointCount: number
  ): Promise<void> {
    for (const pack of matched) {
      await this._writeAudit({
        workspaceId: request.workspaceId,
        actorId: request.userId,
        actionType: HERMAS_AUDIT_ACTION_TYPES.DELEGATION,
        entityType: "skill_pack",
        entityId: pack.id,
        packId: pack.id,
        payload: {
          session_id: request.sessionId,
          context_points: contextPointCount,
        },
      });
    }
  }

  /**
   * Records the outcome of every task execution in the Self-Improvement
   * Pipeline (Req 6.1, 6.3).
   *
   * A rejected output counts as a failure: the verifier's verdict is the
   * outcome of the task, not the presence of a reply.
   */
  private async _recordOutcomes(
    request: UserRequest,
    results: PackResult[]
  ): Promise<void> {
    if (!this._improvement) return;
    for (const result of results) {
      const verifierAccepted =
        result.success && result.verifierDecision !== "rejected";
      const outcome = verifierAccepted ? "success" : "failure";
      try {
        await this._improvement({
          workspaceId: request.workspaceId,
          packId: result.packId,
          toolName: result.packId,
          sessionId: request.sessionId,
          outcome,
          verifierAccepted,
          latencyMs: result.latencyMs,
          costUsd: result.costUsd ?? 0,
          createdAt: new Date(this._now()),
        });
      } catch {
        // A failing signal store must never break the reply.
      }
    }
  }

  /**
   * Announces the outcome of a dispatch to the Integration Harness
   * (Req 4.1, 4.5).
   */
  private async _announceOutcome(
    request: UserRequest,
    results: PackResult[],
    approvals: L3ApprovalRequest[]
  ): Promise<void> {
    for (const result of results) {
      if (result.success && result.verifierDecision !== "rejected") continue;
      await this._publish(HERMAS_EVENT_TYPES.PACK_ERROR, request, {
        pack_id: result.packId,
        error_code: result.error?.code ?? "VERIFIER_REJECTED",
        error_message: result.error?.message ?? "",
      });
    }

    for (const approval of approvals) {
      await this._publish(HERMAS_EVENT_TYPES.L3_APPROVAL_REQUIRED, request, {
        action_id: approval.actionId,
        pack_id: approval.packId,
        pack_name: approval.packName,
        autonomy_level: approval.autonomyLevel,
        description: approval.description,
      });
    }

    const accepted = results.filter(
      (result) => result.success && result.verifierDecision !== "rejected"
    );
    if (accepted.length === 0) return;

    await this._writeAudit({
      workspaceId: request.workspaceId,
      actorId: request.userId,
      actionType: HERMAS_AUDIT_ACTION_TYPES.DECISION,
      entityType: "dispatch",
      entityId: request.sessionId,
      payload: {
        packs: accepted.map((result) => result.packId),
        autonomy_level: highestAutonomyLevelOfResults(accepted),
        latency_ms: accepted.reduce(
          (total, result) => total + result.latencyMs,
          0
        ),
      },
    });

    await this._publish(HERMAS_EVENT_TYPES.DECISION_CREATED, request, {
      packs: accepted.map((result) => result.packId),
      autonomy_level: highestAutonomyLevelOfResults(accepted),
      content: accepted.map((result) => result.content).filter(Boolean).join("\n\n"),
    });
  }

  /** Announces one event to the Integration Harness. Never throws. */
  private async _publish(
    eventType: string,
    request: { workspaceId: string; sessionId?: string },
    payload: Record<string, unknown>
  ): Promise<void> {
    if (!this._publishEvent) return;
    try {
      await this._publishEvent({
        eventType,
        workspaceId: request.workspaceId,
        sessionId: request.sessionId,
        payload,
      });
    } catch {
      // A failing subscriber must never break the reply.
    }
  }

  /** Appends one row to the audit trail. Never throws. */
  private async _writeAudit(entry: {
    workspaceId: string;
    actorId: string;
    actionType: string;
    entityType?: string;
    entityId?: string;
    packId?: string;
    payload?: Record<string, unknown>;
  }): Promise<void> {
    try {
      await this._audit.record(entry);
    } catch {
      // The audit trail is best effort here: a failing write must not turn a
      // successful dispatch into a failed request.
    }
  }

  /** Records a `hermas:dispatch_timeout` event. */
  private async _recordTimeout(
    request: UserRequest,
    traceEventId: string,
    phase: string
  ): Promise<void> {
    await this._recordTrace({
      eventType: HERMAS_TRACE_EVENT_TYPES.DISPATCH_TIMEOUT,
      workspaceId: request.workspaceId,
      sessionId: request.sessionId,
      payload: {
        phase,
        trace_event_id: traceEventId,
        dispatch_failure_timeout_ms: this._limits.DISPATCH_FAILURE_TIMEOUT_MS,
        delegation_timeout_ms: this._limits.DELEGATION_TIMEOUT_MS,
        multi_pack_timeout_ms: this._limits.MULTI_PACK_TIMEOUT_MS,
      },
    });

    await this._notify({
      kind: "dispatch_timeout",
      workspaceId: request.workspaceId,
      sessionId: request.sessionId,
      userId: request.userId,
      message: dispatchTimeoutMessage(request.locale, phase),
      payload: { phase },
    });
  }

  /**
   * Raises an approval request for every L3 action a Pack produced.
   *
   * The gate writes `l3:approval:requested` to `audit_trail` BEFORE the
   * request is shown to the user, so an approval request that the user can see
   * is always one that the trail already knows about (Req 2.5, 2.9).
   *
   * Actions belonging to a verifier-rejected result are never raised: a
   * rejected output may not reach the user, and it may not trigger an external
   * action either (Req 2.9).
   */
  private async _requestApprovals(
    request: UserRequest,
    results: PackResult[]
  ): Promise<L3ApprovalRequest[]> {
    const actions = results
      .filter((r) => r.success && r.verifierDecision !== "rejected")
      .flatMap((r) => r.l3Actions ?? []);

    const requests: L3ApprovalRequest[] = [];
    for (const action of actions) {
      // An action of another tenant is never shown to the user and never
      // reaches the gate: the Pack does not decide who owns the action.
      if (action.workspaceId !== request.workspaceId) {
        await this._notify({
          kind: "l3_approval_required",
          workspaceId: request.workspaceId,
          userId: request.userId,
          message: `An action of another workspace was discarded.`,
          payload: {
            actionId: action.id,
            packId: action.packId,
            error: "workspace_mismatch",
          },
        });
        continue;
      }
      try {
        // The tenant and the actor come from the request, never from the Pack.
        const approval = await this._approvalGate.requestL3Approval({
          ...action,
          workspaceId: request.workspaceId,
          requestedBy: request.userId,
        });
        requests.push(approval.request);
      } catch (error) {
        // A failed audit write must not let the action through: the request is
        // simply never raised, so the user is never asked to approve an
        // action the platform has no record of.
        await this._notify({
          kind: "l3_approval_required",
          workspaceId: action.workspaceId,
          userId: action.requestedBy,
          message: `Could not record the L3 approval request for "${action.id}".`,
          payload: {
            actionId: action.id,
            packId: action.packId,
            error: error instanceof Error ? error.message : String(error),
          },
        });
      }
    }
    return requests;
  }

  /** Assembles the final reply from the Pack results. */
  private _buildResponse(
    request: UserRequest,
    traceEventId: string,
    startedAt: number,
    results: PackResult[],
    timedOut: boolean,
    approvals: L3ApprovalRequest[] = []
  ): OrchestratorResponse {
    // A verifier rejection is final (Req 2.9): a rejected result contributes
    // nothing to the reply, is not listed as a used Pack, and its L3 actions
    // are not raised for approval.
    const accepted = results.filter(
      (r) => r.success && r.verifierDecision !== "rejected"
    );
    const content = accepted
      .map((r) => (typeof r.content === "string" ? r.content.trim() : ""))
      .filter(Boolean)
      .join("\n\n");

    const autonomyLevel: AutonomyLevel = accepted.length
      ? highestAutonomyLevelOfResults(accepted)
      : "L0";

    // A dispatch that produced nothing must still say something: a Pack error
    // and a verifier rejection are different outcomes, and neither may be
    // reported to the user as an empty reply.
    const failed = results.filter((r) => !r.success);
    const rejected = results.filter(
      (r) => r.success && r.verifierDecision === "rejected"
    );
    // A failed delegation is not an answer from the optional supervisory
    // layer. Let the platform supervisor use its own pipeline. A verifier
    // rejection remains final and must never be bypassed by that fallback.
    const dispatchFailed =
      content.trim().length === 0 &&
      approvals.length === 0 &&
      rejected.length === 0;
    const reply = content
      ? timedOut || failed.length > 0
        ? // Design case 2 — the user is told that what they are reading is
          // only part of the answer, whether the missing part ran out of
          // time or the Pack itself failed.
          `${content}\n\n${partialResultWarning(request.locale)}`
        : content
      : timedOut
        ? dispatchTimeoutMessage(request.locale, "delegation")
        : failed.length > 0
          ? packErrorMessage(
              request.locale,
              failed.map((r) => r.packId)
            )
          : rejected.length > 0
            ? verifierRejectionMessage(request.locale)
            : approvals.length > 0
              ? request.locale === "ar"
                ? "يوجد إجراء ينتظر موافقتك."
                : "An action is waiting for your approval."
              : packErrorMessage(
                  request.locale,
                  results.map((result) => result.packId)
                );

    return {
      content: reply,
      packUsed: accepted.map((r) => r.packId),
      autonomyLevel,
      traceEventId,
      pendingApprovals: approvals.length > 0 ? approvals : undefined,
      timedOut: timedOut || undefined,
      dispatchFailed: dispatchFailed || undefined,
    };
  }

  /** The reply used when the dispatch deadline is exceeded (Req 2.10). */
  private _timeoutResponse(
    request: UserRequest,
    traceEventId: string,
    startedAt: number
  ): OrchestratorResponse {
    void startedAt;
    return {
      content: dispatchTimeoutMessage(request.locale, "dispatch"),
      packUsed: [],
      autonomyLevel: "L0",
      traceEventId,
      timedOut: true,
      dispatchFailed: true,
    };
  }

  /**
   * Races a promise against a timeout.
   *
   * The timer is always cleared, and a timed-out promise never rejects into
   * an unhandled rejection.
   */
  private async _raceWithTimeout<T>(
    promise: Promise<T>,
    timeoutMs: number
  ): Promise<
    | { timedOut: false; value: T; partial?: T[]; error?: unknown }
    | { timedOut: true; value?: undefined; error?: unknown; partial?: T[] }
  > {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let settled = false;

    const guard = new Promise<{ timedOut: true }>((resolve) => {
      timer = setTimeout(() => {
        settled = true;
        resolve({ timedOut: true });
      }, timeoutMs);
    });

    try {
      const outcome = await Promise.race([
        promise.then((value) => {
          if (settled) return { timedOut: true as const };
          return { timedOut: false as const, value };
        }),
        guard,
      ]);
      return outcome;
    } catch (error) {
      if (settled) return { timedOut: true, error };
      return { timedOut: false, value: undefined as unknown as T, error };
    } finally {
      if (timer) clearTimeout(timer);
    }
  }
}

// ── Helpers ──────────────────────────────────────────────────────────────────

/** The highest autonomy level among a set of Packs. */
export function highestAutonomyLevel(packs: PackSummary[]): AutonomyLevel {
  const order: AutonomyLevel[] = ["L0", "L1", "L2", "L3"];
  let highest: AutonomyLevel = "L0";
  for (const pack of packs) {
    if (order.indexOf(pack.autonomyLevel) > order.indexOf(highest)) {
      highest = pack.autonomyLevel;
    }
  }
  return highest;
}

/** The highest autonomy level among a set of results. */
export function highestAutonomyLevelOfResults(results: PackResult[]): AutonomyLevel {
  const order: AutonomyLevel[] = ["L0", "L1", "L2", "L3"];
  let highest: AutonomyLevel = "L0";
  for (const result of results) {
    if (order.indexOf(result.autonomyLevel) > order.indexOf(highest)) {
      highest = result.autonomyLevel;
    }
  }
  return highest;
}

/** The reply used when no enabled Pack can serve the request (Req 2.11). */
export function noPackMatchMessage(locale: "ar" | "en", enabledPacks: string[]): string {
  if (locale === "ar") {
    const enabled = enabledPacks.length
      ? `الحزم المفعّلة حالياً: ${enabledPacks.join("، ")}.`
      : "لا توجد حزم مفعّلة في مساحة العمل هذه.";
    return (
      `طلبك خارج نطاق الحزم المفعّلة حالياً. ${enabled} ` +
      `يمكنك تثبيت إحدى الحزم المتاحة من السجل لتوسيع النطاق.`
    );
  }
  const enabled = enabledPacks.length
    ? `Currently enabled Packs: ${enabledPacks.join(", ")}.`
    : "This workspace has no enabled Packs.";
  return (
    `Your request is outside the scope of the currently enabled Packs. ${enabled} ` +
    `Install one of the Packs available in the Registry to widen the scope.`
  );
}

/** The reply used when the dispatch deadline is exceeded (Req 2.10). */
export function dispatchTimeoutMessage(locale: "ar" | "en", phase: string): string {
  if (locale === "ar") {
    return `لم أتمكن من معالجة الطلب ضمن الحد الزمني المسموح (${phase}). يرجى المحاولة مرة أخرى.`;
  }
  return `I could not process the request within the allowed time limit (${phase}). Please try again.`;
}

/**
 * The warning shown when only part of a request completed (design case 2).
 *
 * It is used both when a Pack ran out of time and when a Pack failed, because
 * from the user's side the two are the same thing: the reply is partial.
 */
export function partialResultWarning(locale: "ar" | "en"): string {
  if (locale === "ar") {
    return "ملاحظة: لم تكتمل جميع أجزاء الطلب، وهذه هي النتائج الجزئية فقط.";
  }
  return (
    "Note: not every part of the request completed — these are the " +
    "partial results only."
  );
}

/** The reply used when every delegated Pack failed (Req 1.5, Req 2.10). */
export function packErrorMessage(locale: "ar" | "en", packIds: string[]): string {
  const names = packIds.length ? packIds.join(", ") : "the selected Pack";
  if (locale === "ar") {
    return `تعذّر إكمال الطلب بواسطة ${names}. يرجى المحاولة مرة أخرى.`;
  }
  return `The request could not be completed by ${names}. Please try again.`;
}

/** The reply used when every delegated Pack's output was verifier-rejected. */
export function verifierRejectionMessage(locale: "ar" | "en"): string {
  if (locale === "ar") {
    return "لم يجتز مخرج الحزمة التحقق، لذلك لم يتم عرض أي نتيجة. يرجى إعادة صياغة الطلب أو المحاولة مرة أخرى.";
  }
  return (
    "The Pack's output did not pass verification, so no result is shown. " +
    "Please rephrase the request or try again."
  );
}

/** The message shown when a Pack's verifier rejection rate breaches the threshold. */
export function healthAlertMessage(
  packId: string,
  rate: number,
  windowMinutes: number
): string {
  const percent = Math.round(rate * 100);
  return `Pack "${packId}" has a ${percent}% verifier rejection rate over the last ${windowMinutes} minutes.`;
}

/** The message shown when the session budget reaches 80% of its limit. */
export function budgetWarningMessage(currentCostUsd: number, limitUsd: number): string {
  return (
    `Session cost $${currentCostUsd.toFixed(4)} has reached ` +
    `${Math.round(HERMAS_HARD_LIMITS.BUDGET_WARNING_THRESHOLD * 100)}% of the ` +
    `$${limitUsd.toFixed(4)} budget. Approval is required before continuing.`
  );
}

// ── Default ports ────────────────────────────────────────────────────────────

/**
 * The default classifier.
 *
 * Uses the Groq router through the existing agent route's helper when it is
 * available; otherwise it degrades to the default intent rather than
 * blocking the request.
 */
const defaultClassifier = async (
  request: UserRequest
): Promise<IntentClassification> => {
  const { classifyWithGroq } = await import("./groq-classifier");
  return classifyWithGroq(request);
};

/**
 * The default Pack runner — the pack runtime is wired in a later phase.
 *
 * The sandbox turns the throw into a failed Pack result, so a request whose
 * Pack matched degrades instead of failing.
 */
const defaultRunPack = async (
  packId: string
): Promise<PackResult> => {
  throw new PackRuntimeUnavailableError(packId);
};

/** The default trace recorder — writes to `trace_events`. */
const defaultTraceRecorder = async (
  event: HermasTraceEvent
): Promise<void> => {
  const { createServiceRoleClient } = await import("@/lib/supabase/server");
  const client = createServiceRoleClient();

  const { error } = await client.from("trace_events").insert({
    workspace_id: event.workspaceId || null,
    actor: "skill:hermas",
    event_type: event.eventType,
    // The session id lives in the payload — `trace_events` has no session_id
    // column, and the budget reader aggregates on `payload->>session_id`.
    payload: { session_id: event.sessionId, ...event.payload },
  });

  if (error) {
    console.error(
      `[HERMAS] Failed to record trace event "${event.eventType}": ${error.message}`
    );
  }
};

/** The default rejection-rate reader — counts verification traces per Pack. */
const defaultRejectionRateReader = async (
  workspaceId: string,
  windowMinutes: number
): Promise<PackRejectionRate[]> => {
  const { createServiceRoleClient } = await import("@/lib/supabase/server");
  const client = createServiceRoleClient();

  const since = new Date(Date.now() - windowMinutes * 60_000).toISOString();

  const { data, error } = await client
    .from("trace_events")
    .select("event_type, payload")
    .eq("workspace_id", workspaceId)
    .eq("event_type", "verification")
    .gte("created_at", since);

  if (error) {
    throw new Error(
      `Failed to read verification events: ${error.message}`
    );
  }

  const totals = new Map<string, { rejections: number; total: number }>();
  for (const row of (data ?? []) as Array<{ event_type: string; payload: unknown }>) {
    const payload = (row.payload ?? {}) as {
      pack_id?: string;
      packId?: string;
      decision?: string;
      verdict?: string;
      rejected?: boolean;
    };
    const packId = payload.pack_id ?? payload.packId ?? "unknown";
    const entry = totals.get(packId) ?? { rejections: 0, total: 0 };
    entry.total += 1;
    const decision = payload.decision ?? payload.verdict;
    if (payload.rejected === true || decision === "rejected") {
      entry.rejections += 1;
    }
    totals.set(packId, entry);
  }

  return [...totals.entries()].map(([packId, entry]) => ({
    packId,
    rejections: entry.rejections,
    total: entry.total,
    rate: computeRejectionRate(entry.rejections, entry.total),
  }));
};

/** The default session-cost reader — sums `cost_usd` over the session's traces. */
const defaultSessionCostReader = async (sessionId: string): Promise<number> => {
  const { createServiceRoleClient } = await import("@/lib/supabase/server");
  const client = createServiceRoleClient();

  // `trace_events` has no `session_id` column — the session lives in the
  // jsonb payload, so the filter is a JSON path lookup. The in-code check
  // below re-verifies the match so a proxy that ignores the JSON filter
  // cannot inflate another session's cost.
  const { data, error } = await client
    .from("trace_events")
    .select("cost_usd, payload")
    .eq("payload->>session_id", sessionId);

  if (error) {
    throw new Error(`Failed to read session cost: ${error.message}`);
  }

  return (data ?? []).reduce((sum, row) => {
    const typed = row as { cost_usd?: number | string | null; payload?: unknown };
    const payload = (typed.payload ?? {}) as { session_id?: unknown };
    if (payload.session_id !== undefined && payload.session_id !== sessionId) {
      return sum;
    }
    const cost = typed.cost_usd;
    const value = typeof cost === "string" ? Number(cost) : cost ?? 0;
    return sum + (Number.isFinite(value) ? value : 0);
  }, 0);
};

