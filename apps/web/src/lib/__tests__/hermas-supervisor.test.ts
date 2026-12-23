// ─────────────────────────────────────────────────────────────────────────────
// HERMAS — Supervisor: the supervisory layer and its platform fallback.
// Spec: Professional AI Harness  |  Requirements: 2.4, 4.5, 5.2, 6.1
//
// The rule under test: the platform is never blocked by HERMAS. Every method
// of the supervisor is a HERMAS path with a platform fallback — when HERMAS
// is switched off, missing, slow or broken, the platform's own Continuity
// Layer, Self-Improvement Pipeline and Integration Harness answer instead.
//
// The runtime (the production wiring of the ports) is replaced, so no
// service-role connection is opened by these tests.
// ─────────────────────────────────────────────────────────────────────────────

import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

vi.mock("@/lib/hermas/runtime", () => ({
  getHermasOrchestrator: vi.fn(),
  getHermasResilience: vi.fn(),
  getPlatformSessionContextLoader: vi.fn(),
  getPlatformImprovementRecorder: vi.fn(),
  getPlatformHarnessEventPublisher: vi.fn(),
  resetHermasRuntime: vi.fn(),
}));

import {
  getHermasOrchestrator,
  getHermasResilience,
  getPlatformHarnessEventPublisher,
  getPlatformImprovementRecorder,
  getPlatformSessionContextLoader,
} from "@/lib/hermas/runtime";
import { createHermasResilience } from "@/lib/hermas/resilience.ts";
import {
  getHermasSupervisor,
  HERMAS_SUPERVISOR_LIMITS,
  resetHermasSupervisor,
} from "@/lib/hermas/supervisor";
import type { HarnessEventInput, ImprovementSignalInput } from "@/lib/hermas/wiring";
import type { UserRequest } from "@/lib/hermas/types";

// ── Fixtures ─────────────────────────────────────────────────────────────────

const REQUEST: UserRequest = {
  workspaceId: "ws-1",
  userId: "user-1",
  content: "validate my idea",
  locale: "en",
  sessionId: "session-1",
};

const EVENT: HarnessEventInput = {
  eventType: "health:alert",
  workspaceId: "ws-1",
  payload: { kind: "proactive_insight" },
};

const SIGNAL: ImprovementSignalInput = {
  workspaceId: "ws-1",
  packId: "validation-copilot",
  toolName: "assistant_chat",
  sessionId: "session-1",
  outcome: "failure",
  verifierAccepted: false,
  latencyMs: 120,
  costUsd: 0.01,
  createdAt: new Date("2026-10-21T00:00:00.000Z"),
};

const mockOrchestrator = vi.fn();
const mockGate = vi.fn();
const mockLoader = vi.fn();
const mockRecorder = vi.fn();
const mockPublisher = vi.fn();

/** A HERMAS orchestrator that answers every call. */
function healthyOrchestrator() {
  return {
    loadSessionContext: vi.fn().mockResolvedValue([]),
    recordOutcome: vi.fn().mockResolvedValue(undefined),
    publishEvent: vi.fn().mockResolvedValue(undefined),
    dispatch: vi.fn().mockResolvedValue({
      content: "answered by HERMAS",
      packUsed: [],
      autonomyLevel: "L0",
      traceEventId: "trace-1",
    }),
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  resetHermasSupervisor();
  mockGate.mockReturnValue(
    createHermasResilience({ enabled: true, failureThreshold: 1 })
  );
  mockLoader.mockReturnValue(vi.fn().mockResolvedValue([]));
  mockRecorder.mockReturnValue(vi.fn().mockResolvedValue(undefined));
  mockPublisher.mockReturnValue(vi.fn().mockResolvedValue(undefined));
  vi.mocked(getHermasResilience).mockImplementation(mockGate);
  vi.mocked(getPlatformSessionContextLoader).mockImplementation(mockLoader);
  vi.mocked(getPlatformImprovementRecorder).mockImplementation(mockRecorder);
  vi.mocked(getPlatformHarnessEventPublisher).mockImplementation(mockPublisher);
  vi.mocked(getHermasOrchestrator).mockImplementation(mockOrchestrator);
});

// ── The supervisor itself ────────────────────────────────────────────────────

describe("getHermasSupervisor", () => {
  it("builds one supervisor per process", () => {
    const first = getHermasSupervisor();
    const second = getHermasSupervisor();

    expect(first).toBe(second);
  });

  it("forgets the memoised supervisor on reset", () => {
    const first = getHermasSupervisor();

    resetHermasSupervisor();

    expect(getHermasSupervisor()).not.toBe(first);
  });

  it("is available only when HERMAS could be built", () => {
    mockOrchestrator.mockReturnValue(null);
    expect(getHermasSupervisor().available).toBe(false);

    resetHermasSupervisor();
    mockOrchestrator.mockReturnValue(healthyOrchestrator());
    expect(getHermasSupervisor().available).toBe(true);
  });

  it("reports the state of the resilience gate", () => {
    const gate = createHermasResilience({ enabled: true, failureThreshold: 1 });
    mockGate.mockReturnValue(gate);

    expect(getHermasSupervisor().state()).toBe("enabled");

    gate.failure();
    expect(getHermasSupervisor().state()).toBe("open");
  });

  it("names the deadlines of the supervised calls", () => {
    expect(HERMAS_SUPERVISOR_LIMITS).toEqual({
      CONTEXT_TIMEOUT_MS: 5_000,
      OUTCOME_TIMEOUT_MS: 5_000,
      EVENT_TIMEOUT_MS: 5_000,
      DISPATCH_TIMEOUT_MS: 20_000,
    });
  });
});

// ── The platform path (HERMAS is switched off) ───────────────────────────────

describe("getHermasSupervisor — HERMAS is not available", () => {
  beforeEach(() => {
    mockOrchestrator.mockReturnValue(null);
  });

  it("publishes the event through the platform's Integration Harness", async () => {
    const publish = vi.fn().mockResolvedValue(undefined);
    mockPublisher.mockReturnValue(publish);

    await getHermasSupervisor().publishEvent(EVENT);

    expect(publish).toHaveBeenCalledTimes(1);
    expect(publish).toHaveBeenCalledWith(EVENT);
  });

  it("records the outcome through the platform's Self-Improvement Pipeline", async () => {
    const record = vi.fn().mockResolvedValue(undefined);
    mockRecorder.mockReturnValue(record);

    await getHermasSupervisor().recordOutcome(SIGNAL);

    expect(record).toHaveBeenCalledTimes(1);
    expect(record).toHaveBeenCalledWith(SIGNAL);
  });

  it("loads the session context through the platform's Continuity Layer", async () => {
    const load = vi.fn().mockResolvedValue([]);
    mockLoader.mockReturnValue(load);

    const points = await getHermasSupervisor().loadSessionContext(
      "ws-1",
      "validate"
    );

    expect(load).toHaveBeenCalledWith("ws-1", "validate");
    expect(points).toEqual([]);
  });

  it("reports that HERMAS did not answer a dispatch", async () => {
    const outcome = await getHermasSupervisor().dispatch(REQUEST);

    expect(outcome).toEqual({
      answered: false,
      reason: "hermas_unavailable",
    });
  });
});

// ── The HERMAS path ──────────────────────────────────────────────────────────

describe("getHermasSupervisor — HERMAS answers", () => {
  it("publishes the event through HERMAS", async () => {
    const orchestrator = healthyOrchestrator();
    mockOrchestrator.mockReturnValue(orchestrator);
    const publish = vi.fn().mockResolvedValue(undefined);
    mockPublisher.mockReturnValue(publish);

    await getHermasSupervisor().publishEvent(EVENT);

    // The abort signal travels with the call so a timed-out HERMAS run knows
    // nobody is waiting for its answer.
    expect(orchestrator.publishEvent).toHaveBeenCalledWith(EVENT, {
      signal: expect.any(AbortSignal),
    });
    expect(publish).not.toHaveBeenCalled();
  });

  it("records the outcome through HERMAS", async () => {
    const orchestrator = healthyOrchestrator();
    mockOrchestrator.mockReturnValue(orchestrator);
    const record = vi.fn().mockResolvedValue(undefined);
    mockRecorder.mockReturnValue(record);

    await getHermasSupervisor().recordOutcome(SIGNAL);

    expect(orchestrator.recordOutcome).toHaveBeenCalledWith(SIGNAL, {
      signal: expect.any(AbortSignal),
    });
    expect(record).not.toHaveBeenCalled();
  });

  it("loads the session context through HERMAS", async () => {
    const orchestrator = healthyOrchestrator();
    mockOrchestrator.mockReturnValue(orchestrator);
    const load = vi.fn().mockResolvedValue([]);
    mockLoader.mockReturnValue(load);

    await getHermasSupervisor().loadSessionContext("ws-1", "validate", {
      sessionId: "session-1",
    });

    expect(orchestrator.loadSessionContext).toHaveBeenCalledWith(
      "ws-1",
      "validate",
      { sessionId: "session-1" }
    );
    expect(load).not.toHaveBeenCalled();
  });
});

// ── The fallback (HERMAS is broken) ──────────────────────────────────────────

describe("getHermasSupervisor — HERMAS fails", () => {
  it("publishes the event through the platform when HERMAS throws", async () => {
    const orchestrator = healthyOrchestrator();
    orchestrator.publishEvent.mockRejectedValue(new Error("hermas is down"));
    mockOrchestrator.mockReturnValue(orchestrator);
    const publish = vi.fn().mockResolvedValue(undefined);
    mockPublisher.mockReturnValue(publish);

    await getHermasSupervisor().publishEvent(EVENT);

    expect(publish).toHaveBeenCalledWith(EVENT);
  });

  it("records the outcome through the platform when HERMAS throws", async () => {
    const orchestrator = healthyOrchestrator();
    orchestrator.recordOutcome.mockRejectedValue(new Error("hermas is down"));
    mockOrchestrator.mockReturnValue(orchestrator);
    const record = vi.fn().mockResolvedValue(undefined);
    mockRecorder.mockReturnValue(record);

    await getHermasSupervisor().recordOutcome(SIGNAL);

    expect(record).toHaveBeenCalledWith(SIGNAL);
  });

  it("loads the session context through the platform when HERMAS throws", async () => {
    const orchestrator = healthyOrchestrator();
    orchestrator.loadSessionContext.mockRejectedValue(new Error("hermas is down"));
    mockOrchestrator.mockReturnValue(orchestrator);
    const load = vi.fn().mockResolvedValue([]);
    mockLoader.mockReturnValue(load);

    await getHermasSupervisor().loadSessionContext("ws-1", "validate");

    expect(load).toHaveBeenCalledWith("ws-1", "validate");
  });

  it("opens the circuit of the resilience gate", async () => {
    const orchestrator = healthyOrchestrator();
    orchestrator.publishEvent.mockRejectedValue(new Error("hermas is down"));
    mockOrchestrator.mockReturnValue(orchestrator);

    const supervisor = getHermasSupervisor();
    await supervisor.publishEvent(EVENT);

    expect(supervisor.state()).toBe("open");
  });

  it("stops calling a broken HERMAS until the cooldown has passed", async () => {
    const orchestrator = healthyOrchestrator();
    orchestrator.publishEvent.mockRejectedValue(new Error("hermas is down"));
    mockOrchestrator.mockReturnValue(orchestrator);
    const publish = vi.fn().mockResolvedValue(undefined);
    mockPublisher.mockReturnValue(publish);

    const supervisor = getHermasSupervisor();
    await supervisor.publishEvent(EVENT);
    await supervisor.publishEvent(EVENT);

    // The first call failed, so the circuit is open: the second one never
    // touches HERMAS again.
    expect(orchestrator.publishEvent).toHaveBeenCalledTimes(1);
    expect(publish).toHaveBeenCalledTimes(2);
  });
});

// ── The dispatch seam (Req 2.1) ──────────────────────────────────────────────

describe("getHermasSupervisor — dispatch", () => {
  it("answers with the response of HERMAS", async () => {
    const orchestrator = healthyOrchestrator();
    mockOrchestrator.mockReturnValue(orchestrator);

    const outcome = await getHermasSupervisor().dispatch(REQUEST);

    expect(orchestrator.dispatch).toHaveBeenCalledWith(REQUEST);
    expect(outcome.answered).toBe(true);
    if (outcome.answered) {
      expect(outcome.response.content).toBe("answered by HERMAS");
    }
  });

  it("reports a failure instead of throwing when HERMAS breaks", async () => {
    const orchestrator = healthyOrchestrator();
    orchestrator.dispatch.mockRejectedValue(new Error("hermas is down"));
    mockOrchestrator.mockReturnValue(orchestrator);

    const outcome = await getHermasSupervisor().dispatch(REQUEST);

    expect(outcome).toEqual({ answered: false, reason: "hermas_failed" });
    expect(getHermasSupervisor().state()).toBe("open");
  });

  it("returns control to the platform when a dispatch times out", async () => {
    vi.useFakeTimers();
    try {
      const orchestrator = healthyOrchestrator();
      orchestrator.dispatch.mockReturnValue(new Promise(() => {}));
      mockOrchestrator.mockReturnValue(orchestrator);

      const pending = getHermasSupervisor().dispatch(REQUEST);
      await vi.advanceTimersByTimeAsync(HERMAS_SUPERVISOR_LIMITS.DISPATCH_TIMEOUT_MS);

      await expect(pending).resolves.toEqual({
        answered: false,
        reason: "hermas_failed",
      });
      expect(getHermasSupervisor().state()).toBe("open");
    } finally {
      vi.useRealTimers();
    }
  });

  it("hands a dispatch with no usable Pack result back to the platform", async () => {
    const orchestrator = healthyOrchestrator();
    orchestrator.dispatch.mockResolvedValue({
      content: "Pack execution failed",
      packUsed: [],
      autonomyLevel: "L0",
      traceEventId: "trace-1",
      dispatchFailed: true,
    });
    mockOrchestrator.mockReturnValue(orchestrator);

    const outcome = await getHermasSupervisor().dispatch(REQUEST);

    expect(outcome).toEqual({ answered: false, reason: "hermas_failed" });
    expect(getHermasSupervisor().state()).toBe("open");
  });

  it("keeps a no-Pack-match response as a valid HERMAS answer", async () => {
    const orchestrator = healthyOrchestrator();
    orchestrator.dispatch.mockResolvedValue({
      content: "No enabled Pack matched this request",
      packUsed: [],
      autonomyLevel: "L0",
      traceEventId: "trace-1",
      noPackMatch: true,
    });
    mockOrchestrator.mockReturnValue(orchestrator);

    const outcome = await getHermasSupervisor().dispatch(REQUEST);

    expect(outcome.answered).toBe(true);
  });

  it("keeps a verifier rejection as a valid HERMAS answer", async () => {
    const orchestrator = healthyOrchestrator();
    orchestrator.dispatch.mockResolvedValue({
      content: "The verifier rejected the Pack result",
      packUsed: [],
      autonomyLevel: "L0",
      traceEventId: "trace-1",
    });
    mockOrchestrator.mockReturnValue(orchestrator);

    const outcome = await getHermasSupervisor().dispatch(REQUEST);

    expect(outcome.answered).toBe(true);
  });
});
