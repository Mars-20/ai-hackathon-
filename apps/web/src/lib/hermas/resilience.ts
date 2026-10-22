/**
 * HERMAS — the resilience of the optional supervisory layer.
 *
 * HERMAS is a *layer on top of* the platform, never a prerequisite for it.
 * The platform already owns the Continuity Layer, the Self-Improvement
 * Pipeline and the Integration Harness, and it must keep working when HERMAS
 * is switched off, misconfigured, slow or broken.
 *
 * This module holds the two primitives that make that true:
 *
 *   1. a circuit breaker that stops calling a broken HERMAS, and
 *   2. {@link withHermasFallback}, which runs HERMAS under a deadline and
 *      falls back to the platform's own API when HERMAS does not answer.
 *
 * Pure module: no database, no clock of its own — the clock is injected so
 * the behaviour can be tested without waiting.
 */

/** The limits of the resilience layer. */
export const HERMAS_RESILIENCE_LIMITS = {
  /**
   * How many consecutive failures are tolerated before the circuit opens.
   * Three keeps a single transient database hiccup from switching HERMAS off.
   */
  FAILURE_THRESHOLD: 3,
  /** How long the circuit stays open before a single probe is allowed. */
  COOLDOWN_MS: 60_000,
  /** The deadline of a single HERMAS call before the platform takes over. */
  DEFAULT_TIMEOUT_MS: 5_000,
} as const;

/**
 * The state of the HERMAS gate.
 *
 * - `disabled` — HERMAS is switched off; the platform path is always used.
 * - `enabled`  — HERMAS is healthy and is called first.
 * - `open`     — HERMAS failed too often; the platform path is used until
 *                the cooldown has passed.
 * - `half-open`— the cooldown has passed; one probe decides whether HERMAS
 *                goes back to `enabled` or the circuit opens again.
 */
export type HermasResilienceState =
  | "disabled"
  | "enabled"
  | "open"
  | "half-open";

/** The gate that decides whether HERMAS may be called. */
export interface HermasResilience {
  /** The current state of the gate. */
  state(): HermasResilienceState;
  /** True when HERMAS may be called. */
  allow(): boolean;
  /** Records a successful HERMAS call. */
  success(): void;
  /** Records a failed HERMAS call. */
  failure(): void;
  /** Forgets every recorded failure. */
  reset(): void;
}

/** Raised when HERMAS does not answer within the deadline. */
export class HermasTimeoutError extends Error {
  constructor(readonly timeoutMs: number) {
    super(`HERMAS did not answer within ${timeoutMs}ms`);
    this.name = "HermasTimeoutError";
  }
}

/**
 * Builds the gate that decides whether HERMAS may be called.
 *
 * @param options.enabled      — `false` switches HERMAS off entirely.
 * @param options.failureThreshold — consecutive failures before the circuit opens.
 * @param options.cooldownMs   — how long the circuit stays open.
 * @param options.now          — the clock, injected for the tests.
 */
export function createHermasResilience(options: {
  enabled?: boolean;
  failureThreshold?: number;
  cooldownMs?: number;
  now?: () => number;
} = {}): HermasResilience {
  const enabled = options.enabled ?? true;
  const failureThreshold = Math.max(
    1,
    options.failureThreshold ?? HERMAS_RESILIENCE_LIMITS.FAILURE_THRESHOLD
  );
  const cooldownMs = Math.max(
    0,
    options.cooldownMs ?? HERMAS_RESILIENCE_LIMITS.COOLDOWN_MS
  );
  const now = options.now ?? (() => Date.now());

  let failures = 0;
  let openedAt: number | null = null;

  const state = (): HermasResilienceState => {
    if (!enabled) return "disabled";
    if (failures < failureThreshold) return "enabled";
    if (openedAt === null) return "enabled";
    return now() - openedAt >= cooldownMs ? "half-open" : "open";
  };

  return {
    state,
    allow() {
      const current = state();
      if (current === "enabled") return true;
      if (current !== "half-open") return false;
      // The half-open state admits exactly one probe: the claim moves the gate
      // back to "open", so the callers that arrive during the probe fall
      // through to the platform instead of all probing a broken HERMAS.
      openedAt = now();
      return true;
    },
    success() {
      failures = 0;
      openedAt = null;
    },
    failure() {
      failures += 1;
      if (failures >= failureThreshold) {
        // Every failure past the threshold restarts the cooldown, so a broken
        // HERMAS is probed at most once per cooldown window.
        openedAt = now();
      }
    },
    reset() {
      failures = 0;
      openedAt = null;
    },
  };
}

/**
 * Runs a promise under a deadline.
 *
 * The timer is always cleared, so a resolved promise never keeps the process
 * alive. When a `controller` is supplied it is aborted with the timeout error
 * the moment the deadline passes: an operation that is still running in the
 * background has to learn that nobody is waiting for it any more.
 */
export async function withTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number,
  controller?: AbortController
): Promise<T> {
  // `0` is the explicit "no deadline" sentinel. Every other invalid value
  // (NaN, Infinity, negative) is a misconfiguration: it falls back to the
  // standard deadline instead of silently removing the limit altogether.
  if (timeoutMs === 0) return promise;
  const deadline =
    Number.isFinite(timeoutMs) && timeoutMs > 0
      ? timeoutMs
      : HERMAS_RESILIENCE_LIMITS.DEFAULT_TIMEOUT_MS;

  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => {
          const error = new HermasTimeoutError(deadline);
          controller?.abort(error);
          reject(error);
        }, deadline);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/** The two paths of a call the platform makes through HERMAS. */
export interface HermasFallbackParams<T> {
  /** The HERMAS path. May throw or hang; the signal is aborted on timeout. */
  hermas: (signal: AbortSignal) => Promise<T> | T;
  /** The platform's own path — always available. */
  fallback: () => Promise<T> | T;
  /** The gate that decides whether HERMAS is called at all. */
  resilience: HermasResilience;
  /** The deadline of the HERMAS call. */
  timeoutMs?: number;
  /** Called with the reason HERMAS did not answer. */
  onFallback?: (error: unknown) => void;
}

/**
 * Calls HERMAS, and falls back to the platform when it does not answer.
 *
 * The rules:
 *
 *   - the circuit is open (or HERMAS is switched off) → the platform path
 *     runs directly, without touching HERMAS;
 *   - HERMAS answers in time → its result is used;
 *   - HERMAS throws or overruns the deadline → the failure is recorded, the
 *     platform path runs, and the platform's result is returned.
 *
 * The platform's own error is never masked by HERMAS' error: when the
 * fallback fails, that failure is the one the caller sees.
 */
export async function withHermasFallback<T>(
  params: HermasFallbackParams<T>
): Promise<T> {
  const {
    hermas,
    fallback,
    resilience,
    timeoutMs = HERMAS_RESILIENCE_LIMITS.DEFAULT_TIMEOUT_MS,
    onFallback,
  } = params;

  if (!resilience.allow()) {
    return await fallback();
  }

  try {
    // `Promise.resolve().then` turns a synchronous throw into a rejection, so
    // one code path handles both kinds of failure.
    const controller = new AbortController();
    const value = await withTimeout(
      Promise.resolve().then(() => hermas(controller.signal)),
      timeoutMs,
      controller
    );
    resilience.success();
    return value;
  } catch (error) {
    resilience.failure();
    onFallback?.(error);
    return await fallback();
  }
}
