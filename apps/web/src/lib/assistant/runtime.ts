/**
 * Phase 11 — the production wiring of the assistant ports.
 *
 * Spec: Professional AI Harness  |  Requirements: 5.2, 6.1, 6.3
 *
 * `lib/assistant/http.ts` reaches the Continuity Layer and the
 * Self-Improvement Pipeline through the ports of `AssistantHttpContext`, so
 * the route stays free of database clients. This module binds those ports to
 * their production implementations.
 *
 * HERMAS is an optional supervisory layer: the assistant asks the supervisor
 * for the context of a session and for the outcome of a turn, and the
 * supervisor answers through HERMAS when it can and through the platform's
 * own APIs when it cannot. The assistant never waits for HERMAS to be
 * healthy.
 *
 * Server only: it opens service-role connections.
 */

import "server-only";

import { getHermasSupervisor } from "@/lib/hermas/supervisor";
import type { ImprovementRecorder, SessionContextLoader } from "@/lib/hermas/wiring";

let contextLoader: SessionContextLoader | null = null;
let recorder: ImprovementRecorder | null = null;

/**
 * The Continuity Layer port (Req 5.2).
 *
 * The loader only reads, so it is built once per process and reused.
 */
export function getAssistantSessionContextLoader(): SessionContextLoader {
  if (!contextLoader) {
    const supervisor = getHermasSupervisor();
    contextLoader = (workspaceId, intent) =>
      supervisor.loadSessionContext(workspaceId, intent);
  }
  return contextLoader;
}

/**
 * The Self-Improvement Pipeline port (Req 6.1, 6.3).
 *
 * The recorder carries metadata only — the conversation text never reaches
 * the signal store.
 */
export function getAssistantImprovementRecorder(): ImprovementRecorder {
  if (!recorder) {
    const supervisor = getHermasSupervisor();
    recorder = (signal) => supervisor.recordOutcome(signal);
  }
  return recorder;
}
