/**
 * HERMAS — the supervisor the platform calls when it wants the supervisory
 * layer, and the platform's own API when it cannot have it.
 *
 * The rule of this module is simple: **the platform is never blocked by
 * HERMAS.** Every method here is a HERMAS path with a platform fallback:
 *
 *   - HERMAS is switched off, unavailable, slow or broken → the platform's
 *     own Continuity Layer, Self-Improvement Pipeline and Integration
 *     Harness are used;
 *   - HERMAS answers → its answer is used, and the audit trail knows about
 *     it.
 *
 * A broken HERMAS is not called again until the circuit of `resilience.ts`
 * opens, so a failing layer costs one timeout, not one per request.
 *
 * Server only: it opens service-role connections.
 */

import "server-only";

import {
  getHermasOrchestrator,
  getHermasResilience,
  getPlatformHarnessEventPublisher,
  getPlatformImprovementRecorder,
  getPlatformSessionContextLoader,
  resetHermasRuntime,
} from "./runtime";
import {
  withHermasFallback,
  type HermasResilienceState,
} from "./resilience";
import type {
  HarnessEventInput,
  ImprovementSignalInput,
  SessionContextPoint,
} from "./wiring";
import type { OrchestratorResponse, UserRequest } from "./types";

/** The deadlines of the supervised calls. */
export const HERMAS_SUPERVISOR_LIMITS = {
  /** How long HERMAS may take to load the context of a session. */
  CONTEXT_TIMEOUT_MS: 5_000,
  /** How long HERMAS may take to record the outcome of a turn. */
  OUTCOME_TIMEOUT_MS: 5_000,
  /** How long HERMAS may take to announce an event. */
  EVENT_TIMEOUT_MS: 5_000,
  /**
   * How long HERMAS may take to answer a request.
   *
   * The deadline is above the orchestrator's own budget (5s of preparation +
   * 10s of delegation), so the supervisor only intervenes when the
   * orchestrator itself is stuck.
   */
  DISPATCH_TIMEOUT_MS: 20_000,
} as const;

/**
 * The answer of a supervised dispatch.
 *
 * The platform path of a dispatch is not a second orchestrator — it is the
 * platform's own pipeline. The supervisor therefore reports whether HERMAS
 * answered and lets the caller decide what to do when it did not.
 *
 * A dispatch never throws: a request must not fail because the optional layer
 * did.
 */
export type HermasDispatchOutcome =
  | { answered: true; response: OrchestratorResponse }
  | { answered: false; reason: "hermas_unavailable" | "hermas_failed" };

/** The optional supervisory layer, seen from the platform. */
export interface HermasSupervisor {
  /**
   * True when HERMAS is switched on *and* could be built.
   *
   * `false` means the platform path is used for every call.
   */
  readonly available: boolean;
  /** The state of the resilience gate. */
  state(): HermasResilienceState;
  /** The continuity context of a session (Req 5.2). */
  loadSessionContext(
    workspaceId: string,
    intent: string,
    options?: { userId?: string; sessionId?: string }
  ): Promise<SessionContextPoint[]>;
  /** The outcome of a turn (Req 6.1, 6.3). */
  recordOutcome(signal: ImprovementSignalInput): Promise<void>;
  /** An event for the subscribers of the workspace (Req 4.1, 4.5). */
  publishEvent(event: HarnessEventInput): Promise<void>;
  /**
   * A user request, answered by HERMAS when it can (Req 2.1).
   *
   * The outcome says whether HERMAS answered; the call never throws. A caller
   * that gets `answered: false` runs its own path.
   */
  dispatch(request: UserRequest): Promise<HermasDispatchOutcome>;
}

let supervisor: HermasSupervisor | null = null;

/**
 * The log of a HERMAS call that did not answer.
 *
 * A silent fallback is a blind spot: the platform works, but nobody knows
 * that the supervisory layer is broken. Every fallback is therefore logged
 * with the operation that caused it.
 */
function logFallback(operation: string): (error: unknown) => void {
  return (error: unknown) => {
    console.error(
      `[hermas] ${operation} did not answer; the platform path is used`,
      error
    );
  };
}

/**
 * The supervisor of this process.
 *
 * One instance: it owns the memoised platform fallbacks, so the Continuity
 * Layer, the Self-Improvement Pipeline and the webhook engine are built once.
 */
export function getHermasSupervisor(): HermasSupervisor {
  if (supervisor) return supervisor;

  const resilience = getHermasResilience();
  let platformLoader: ReturnType<
    typeof getPlatformSessionContextLoader
  > | null = null;
  let platformRecorder: ReturnType<typeof getPlatformImprovementRecorder> | null =
    null;
  let platformPublisher: ReturnType<
    typeof getPlatformHarnessEventPublisher
  > | null = null;

  // The platform fallbacks are built on first use: a deployment that only
  // ever uses HERMAS must not be forced to open a service-role connection
  // twice.
  const fallbackLoader = () => {
    if (!platformLoader) {
      platformLoader = getPlatformSessionContextLoader();
    }
    return platformLoader;
  };
  const fallbackRecorder = () => {
    if (!platformRecorder) {
      platformRecorder = getPlatformImprovementRecorder();
    }
    return platformRecorder;
  };
  const fallbackPublisher = () => {
    if (!platformPublisher) {
      platformPublisher = getPlatformHarnessEventPublisher();
    }
    return platformPublisher;
  };

  supervisor = {
    get available() {
      return getHermasOrchestrator() !== null;
    },
    state: () => resilience.state(),

    async loadSessionContext(workspaceId, intent, options) {
      const orchestrator = getHermasOrchestrator();
      if (!orchestrator) {
        return fallbackLoader()(workspaceId, intent);
      }
      return withHermasFallback({
        hermas: () =>
          orchestrator.loadSessionContext(workspaceId, intent, options),
        fallback: () => fallbackLoader()(workspaceId, intent),
        resilience,
        timeoutMs: HERMAS_SUPERVISOR_LIMITS.CONTEXT_TIMEOUT_MS,
        onFallback: logFallback("loadSessionContext"),
      });
    },

    async recordOutcome(signal) {
      const orchestrator = getHermasOrchestrator();
      if (!orchestrator) {
        await fallbackRecorder()(signal);
        return;
      }
      await withHermasFallback({
        hermas: (abortSignal) =>
          orchestrator.recordOutcome(signal, { signal: abortSignal }),
        fallback: () => fallbackRecorder()(signal),
        resilience,
        timeoutMs: HERMAS_SUPERVISOR_LIMITS.OUTCOME_TIMEOUT_MS,
        onFallback: logFallback("recordOutcome"),
      });
    },

    async publishEvent(event) {
      const orchestrator = getHermasOrchestrator();
      if (!orchestrator) {
        await fallbackPublisher()(event);
        return;
      }
      await withHermasFallback({
        hermas: (abortSignal) =>
          orchestrator.publishEvent(event, { signal: abortSignal }),
        fallback: () => fallbackPublisher()(event),
        resilience,
        timeoutMs: HERMAS_SUPERVISOR_LIMITS.EVENT_TIMEOUT_MS,
        onFallback: logFallback("publishEvent"),
      });
    },

    async dispatch(request) {
      const orchestrator = getHermasOrchestrator();
      if (!orchestrator) {
        return { answered: false, reason: "hermas_unavailable" } as const;
      }
      return withHermasFallback<HermasDispatchOutcome>({
        hermas: async () => {
          const response = await orchestrator.dispatch(request);
          if (response.dispatchFailed) {
            // Throw inside the resilience boundary so an unusable dispatch
            // counts toward the circuit breaker, then let its fallback return
            // control to the platform pipeline.
            throw new Error("HERMAS dispatch did not produce a usable result");
          }
          return { answered: true, response } as const;
        },
        fallback: () =>
          ({ answered: false, reason: "hermas_failed" }) as const,
        resilience,
        timeoutMs: HERMAS_SUPERVISOR_LIMITS.DISPATCH_TIMEOUT_MS,
        onFallback: logFallback("dispatch"),
      });
    },
  };

  return supervisor;
}

/**
 * Forgets the memoised supervisor and the HERMAS state behind it.
 *
 * The circuit breaker and the orchestrator live in the module state of
 * `runtime.ts`, so resetting only the supervisor would keep an open circuit
 * and a stale orchestrator: a recovery attempt could not re-enable HERMAS.
 */
export function resetHermasSupervisor(): void {
  supervisor = null;
  resetHermasRuntime();
}
