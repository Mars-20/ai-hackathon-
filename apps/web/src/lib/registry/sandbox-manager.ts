// ─────────────────────────────────────────────────────────────────────────────
// Sandbox Manager
// Spec: Professional AI Harness  |  Requirement 1.5
//
// "The Harness SHALL provide every Skill Pack with an isolated sandbox
//  interface such that an error in one Pack does not affect the operation of
//  the other Packs."
//
// Isolation is in-process: every Pack invocation is wrapped in try/catch with a
// timeout guard, and failures are returned as data ({success: false, error})
// instead of being thrown. A failing Pack therefore never interrupts a sibling
// Pack's execution.
//
// The onError hook is the seam the platform uses to record sandbox failures in
// `trace_events` (see the Professional AI Harness error-handling table).
// ─────────────────────────────────────────────────────────────────────────────

/** Reason a sandboxed Pack execution failed. */
export type SandboxErrorCode = "PACK_ERROR" | "TIMEOUT" | "INVALID_PACK_ID";

/** Structured description of a sandboxed failure. */
export interface SandboxError {
  code: SandboxErrorCode;
  message: string;
  packId: string;
  details?: unknown;
}

/** Outcome of a sandboxed Pack execution. */
export interface SandboxResult<T = unknown> {
  success: boolean;
  data?: T;
  error?: SandboxError;
}

/** Payload handed to the {@link SandboxManagerOptions.onError} hook. */
export interface SandboxErrorEvent {
  packId: string;
  code: SandboxErrorCode;
  message: string;
  details?: unknown;
}

/** Construction options for {@link SandboxManager}. */
export interface SandboxManagerOptions {
  /** Per-Pack execution timeout in milliseconds. Defaults to 30s. */
  timeoutMs?: number;
  /** Called whenever a Pack fails inside the sandbox. */
  onError?: (event: SandboxErrorEvent) => void;
}

/** Default per-Pack execution timeout in milliseconds. */
export const DEFAULT_SANDBOX_TIMEOUT_MS = 30_000;

/** Pack IDs are kebab-case identifiers, same contract as the registry. */
const PACK_ID_PATTERN = /^[a-z0-9]+(-[a-z0-9]+)*$/;

export class SandboxManager {
  private readonly _timeoutMs: number;
  private readonly _onError: ((event: SandboxErrorEvent) => void) | undefined;

  constructor(options: SandboxManagerOptions = {}) {
    this._timeoutMs = options.timeoutMs ?? DEFAULT_SANDBOX_TIMEOUT_MS;
    this._onError = options.onError;
  }

  /**
   * Executes `fn` inside the sandbox for `packId`.
   *
   * Never rejects: a thrown error, a timeout, or an invalid Pack ID all resolve
   * to `{ success: false, error }`.
   */
  async executePack<T>(
    packId: string,
    fn: () => T | Promise<T>
  ): Promise<SandboxResult<T>> {
    if (!packId || !PACK_ID_PATTERN.test(packId)) {
      const error: SandboxError = {
        code: "INVALID_PACK_ID",
        message: `Invalid Pack ID "${packId}". Must be kebab-case (e.g. "validation-copilot").`,
        packId,
      };
      this._report(error);
      return { success: false, error };
    }

    try {
      const data = await this._withTimeout(packId, fn);
      return { success: true, data };
    } catch (err) {
      const error = this._toSandboxError(packId, err);
      this._report(error);
      return { success: false, error };
    }
  }

  /**
   * Executes `fn` once per Pack, isolating each invocation.
   *
   * A Pack that throws or times out does not prevent the remaining Packs from
   * running; each result is reported independently.
   */
  async executeAll<T>(
    packIds: string[],
    fn: (packId: string) => T | Promise<T>
  ): Promise<SandboxResult<T>[]> {
    const results: SandboxResult<T>[] = [];
    for (const packId of packIds) {
      results.push(await this.executePack(packId, () => fn(packId)));
    }
    return results;
  }

  // ── Private ────────────────────────────────────────────────────────────────

  /**
   * Races the Pack function against the timeout guard.
   *
   * The timer is always cleared, so a completed Pack leaves no dangling
   * handle that would keep a Node process alive.
   */
  private async _withTimeout<T>(
    packId: string,
    fn: () => T | Promise<T>
  ): Promise<T> {
    let timer: ReturnType<typeof setTimeout> | undefined;

    const timeout = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => {
        reject(
          Object.assign(new Error(`Pack "${packId}" timed out after ${this._timeoutMs}ms.`), {
            code: "TIMEOUT" as const,
            packId,
          })
        );
      }, this._timeoutMs);
    });

    try {
      return await Promise.race([Promise.resolve().then(fn), timeout]);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  /** Normalises anything thrown into a {@link SandboxError}. */
  private _toSandboxError(packId: string, err: unknown): SandboxError {
    if (err instanceof Error) {
      const code = (err as { code?: unknown }).code;
      if (code === "TIMEOUT") {
        return { code: "TIMEOUT", message: err.message, packId };
      }
      return {
        code: "PACK_ERROR",
        message: err.message || String(err),
        packId,
        details: err.stack,
      };
    }
    return {
      code: "PACK_ERROR",
      message: typeof err === "string" ? err : String(err),
      packId,
      details: err,
    };
  }

  /** Notifies the platform hook, swallowing hook failures so the sandbox stays isolated. */
  private _report(error: SandboxError): void {
    if (!this._onError) return;
    try {
      this._onError({
        packId: error.packId,
        code: error.code,
        message: error.message,
        details: error.details,
      });
    } catch (hookError) {
      console.error(
        `[SandboxManager] onError hook failed for pack "${error.packId}": ${hookError}`
      );
    }
  }
}

/** Module-level singleton sandbox manager. */
export const sandboxManager = new SandboxManager();
