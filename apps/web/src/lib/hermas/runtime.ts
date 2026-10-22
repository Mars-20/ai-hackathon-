/**
 * Phase 11 — the production wiring of HERMAS.
 *
 * Spec: Professional AI Harness  |  Requirements: 2.4, 3.3, 4.1, 4.5, 5.2,
 *       6.1, 6.3
 *
 * The orchestrator itself is a pure module: it reaches the Continuity Layer,
 * the Self-Improvement Pipeline and the Integration Harness through the ports
 * of `wiring.ts`. This module is where those ports are bound to their
 * production implementations, so the orchestrator stays free of database
 * clients, webhook engines and improvement stores.
 *
 * HERMAS is an *optional* layer: the platform keeps working when it is
 * switched off, misconfigured or broken. Everything here therefore fails
 * soft — a missing environment variable, an unreachable database or a
 * half-configured deployment yields `null` (no HERMAS) instead of an
 * exception that would take the platform down with it.
 *
 * Server only: it opens service-role connections and reads the environment.
 */

import "server-only";

import { createSupabaseSessionContextLoader } from "@/lib/continuity/continuity-server";
import { createServerHarnessEventPublisher } from "@/lib/integration/integration-server";
import {
  createImprovementRecorder,
  createServerSelfImprovementPipeline,
} from "@/lib/improvement/improvement-server";
import { createServiceRoleClient } from "@/lib/supabase/server";
import type { SupabaseClient } from "@supabase/supabase-js";

import { HermasOrchestrator } from "./orchestrator";
import {
  createHermasResilience,
  HERMAS_RESILIENCE_LIMITS,
  type HermasResilience,
} from "./resilience";
import type {
  HarnessEventPublisher,
  ImprovementRecorder,
  SessionContextLoader,
} from "./wiring";

let instance: HermasOrchestrator | null = null;
let resilience: HermasResilience | null = null;
let client: SupabaseClient | null = null;

/** The last failure of the build, so it is not swallowed and not rebuilt on every read. */
let buildError: unknown | null = null;
/** The message of the build failure that was logged last, so it is logged once. */
let loggedBuildError: string | null = null;
/** When the next build attempt is allowed after a failure. */
let nextBuildAttemptAt = 0;

/**
 * Whether HERMAS may be used at all.
 *
 * `HERMAS_ENABLED` switches the supervisory layer off. It defaults to on,
 * because a deployment that has no HERMAS configuration must still work —
 * the gate in `resilience.ts` and the fallbacks in `supervisor.ts` take care
 * of that.
 */
export function isHermasEnabled(): boolean {
  const raw = process.env.HERMAS_ENABLED?.trim().toLowerCase();
  if (!raw) return true;
  return !["false", "0", "off", "no", "disabled"].includes(raw);
}

/**
 * The gate that decides whether HERMAS is called.
 *
 * One gate per process: it counts the failures of HERMAS as a whole, so a
 * broken orchestrator is not called again until the cooldown has passed.
 */
export function getHermasResilience(): HermasResilience {
  if (!resilience) {
    resilience = createHermasResilience({ enabled: isHermasEnabled() });
  }
  return resilience;
}

/**
 * Forgets the memoised HERMAS state.
 *
 * The gate and the orchestrator live in the module state, so a reset has to
 * clear both: otherwise a supervisor that is rebuilt after a reset keeps the
 * open circuit and the stale orchestrator, and HERMAS can never come back.
 */
export function resetHermasRuntime(): void {
  instance = null;
  resilience?.reset();
  resilience = null;
  buildError = null;
  loggedBuildError = null;
  nextBuildAttemptAt = 0;
}

/**
 * The service-role connection HERMAS and the platform share.
 *
 * Throws when the deployment has no service-role credentials — that is the
 * platform's own problem, and it is raised by the platform path, not hidden
 * here.
 */
export function getHermasServiceClient(): SupabaseClient {
  if (!client) client = createServiceRoleClient();
  return client;
}

/**
 * The platform's own Continuity Layer port — the fallback for HERMAS.
 *
 * This is the API the platform already had before HERMAS existed; it stays
 * available whatever HERMAS does.
 */
export function getPlatformSessionContextLoader(): SessionContextLoader {
  return createSupabaseSessionContextLoader(getHermasServiceClient());
}

/**
 * The platform's own Self-Improvement Pipeline port — the fallback for
 * HERMAS.
 */
export function getPlatformImprovementRecorder(): ImprovementRecorder {
  const pipeline = createServerSelfImprovementPipeline(getHermasServiceClient());
  return createImprovementRecorder(pipeline);
}

/**
 * The platform's own Integration Harness port — the fallback for HERMAS.
 */
export function getPlatformHarnessEventPublisher(): HarnessEventPublisher {
  return createServerHarnessEventPublisher(getHermasServiceClient());
}

/**
 * The orchestrator with every port bound to its production implementation.
 *
 * The instance is created once per process and reused: the orchestrator holds
 * the health monitor, so a second instance would double the monitoring.
 *
 * Returns `null` when HERMAS is switched off or when it cannot be built (a
 * deployment without the credentials HERMAS needs). A `null` orchestrator
 * means the platform path is used — it is never an error.
 */
export function getHermasOrchestrator(): HermasOrchestrator | null {
  if (!isHermasEnabled()) return null;
  if (instance) return instance;

  // A broken deployment must not rebuild (and log) the orchestrator on every
  // read: the next attempt waits for the cooldown of the resilience layer.
  const now = Date.now();
  if (buildError && now < nextBuildAttemptAt) return null;

  try {
    const client = getHermasServiceClient();
    const pipeline = createServerSelfImprovementPipeline(client);

    instance = new HermasOrchestrator({
      // Req 2.4, 5.2 — the continuity context of a session.
      loadSessionContext: createSupabaseSessionContextLoader(client),
      // Req 6.1, 6.3 — the outcome of every task execution.
      improvement: createImprovementRecorder(pipeline),
      // Req 4.1, 4.5 — the events the subscribers receive.
      publishEvent: createServerHarnessEventPublisher(client),
    });
    buildError = null;
    loggedBuildError = null;
    nextBuildAttemptAt = 0;
  } catch (error) {
    // A deployment that cannot build HERMAS must still serve the platform —
    // but the failure is logged, so a silent fallback is not a blind spot.
    instance = null;
    buildError = error;
    nextBuildAttemptAt = now + HERMAS_RESILIENCE_LIMITS.COOLDOWN_MS;
    const message = error instanceof Error ? error.message : String(error);
    if (message !== loggedBuildError) {
      loggedBuildError = message;
      console.error(
        "[hermas] the supervisory layer could not be built; the platform path is used",
        error
      );
    }
  }

  return instance;
}
