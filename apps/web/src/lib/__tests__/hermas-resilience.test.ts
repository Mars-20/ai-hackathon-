// ─────────────────────────────────────────────────────────────────────────────
// HERMAS — Resilience: the circuit breaker and the platform fallback.
// Spec: Professional AI Harness  |  Requirements: 2.4
//
// The rule under test: the platform is never blocked by HERMAS. When the
// supervisory layer is switched off, slow or broken, the platform's own path
// answers instead — and a broken HERMAS is not called again until its circuit
// reopens.
//
// Pure module: no database and no clock of its own, so every test injects
// the clock it needs.
// ─────────────────────────────────────────────────────────────────────────────

import { describe, expect, it, vi, type Mock } from "vitest";

import {
  createHermasResilience,
  HERMAS_RESILIENCE_LIMITS,
  HermasTimeoutError,
  withHermasFallback,
  withTimeout,
  type HermasResilienceState,
} from "@/lib/hermas/resilience.ts";

// ── Helpers ──────────────────────────────────────────────────────────────────

/** A gate whose decisions the test controls. */
type StubGate = {
  state: Mock<() => HermasResilienceState>;
  allow: Mock<() => boolean>;
  success: Mock<() => void>;
  failure: Mock<() => void>;
  reset: Mock<() => void>;
};

function createStubGate(
  options: { allow?: boolean; state?: HermasResilienceState } = {}
): StubGate {
  return {
    state: vi.fn(() => options.state ?? "enabled"),
    allow: vi.fn(() => options.allow ?? true),
    success: vi.fn(() => {}),
    failure: vi.fn(() => {}),
    reset: vi.fn(() => {}),
  };
}

/** A promise that never answers. */
function never(): Promise<never> {
  return new Promise<never>(() => {});
}

// ── The circuit breaker ──────────────────────────────────────────────────────

describe("createHermasResilience — the gate", () => {
  it("is enabled by default", () => {
    const gate = createHermasResilience();

    expect(gate.state()).toBe("enabled");
    expect(gate.allow()).toBe(true);
  });

  it("is disabled when the platform switches HERMAS off", () => {
    const gate = createHermasResilience({ enabled: false });

    expect(gate.state()).toBe("disabled");
    expect(gate.allow()).toBe(false);
  });

  it("tolerates the failures below the threshold", () => {
    const clock = 0;
    const gate = createHermasResilience({
      failureThreshold: 3,
      cooldownMs: 1_000,
      now: () => clock,
    });

    gate.failure();
    gate.failure();

    expect(gate.state()).toBe("enabled");
    expect(gate.allow()).toBe(true);
  });

  it("opens the circuit at the threshold of consecutive failures", () => {
    const clock = 0;
    const gate = createHermasResilience({
      failureThreshold: 3,
      cooldownMs: 1_000,
      now: () => clock,
    });

    gate.failure();
    gate.failure();
    gate.failure();

    expect(gate.state()).toBe("open");
    expect(gate.allow()).toBe(false);
  });

  it("lets one probe through once the cooldown has passed", () => {
    let clock = 0;
    const gate = createHermasResilience({
      failureThreshold: 1,
      cooldownMs: 1_000,
      now: () => clock,
    });

    gate.failure();
    expect(gate.state()).toBe("open");

    clock = 1_000;

    expect(gate.state()).toBe("half-open");
    expect(gate.allow()).toBe(true);
  });

  it("restarts the cooldown on every failure past the threshold", () => {
    let clock = 0;
    const gate = createHermasResilience({
      failureThreshold: 1,
      cooldownMs: 1_000,
      now: () => clock,
    });

    gate.failure();
    clock = 500;
    gate.failure();

    clock = 1_000;
    expect(gate.state()).toBe("open");

    clock = 1_500;
    expect(gate.state()).toBe("half-open");
  });

  it("forgets the failures after a success", () => {
    const clock = 0;
    const gate = createHermasResilience({
      failureThreshold: 2,
      cooldownMs: 1_000,
      now: () => clock,
    });

    gate.failure();
    gate.failure();
    expect(gate.state()).toBe("open");

    gate.success();

    expect(gate.state()).toBe("enabled");
    expect(gate.allow()).toBe(true);
  });

  it("forgets every failure after a reset", () => {
    const clock = 0;
    const gate = createHermasResilience({
      failureThreshold: 1,
      cooldownMs: 1_000,
      now: () => clock,
    });

    gate.failure();
    expect(gate.state()).toBe("open");

    gate.reset();

    expect(gate.state()).toBe("enabled");
    expect(gate.allow()).toBe(true);
  });

  it("never lets a broken threshold or cooldown open the gate by accident", () => {
    const gate = createHermasResilience({
      failureThreshold: 0,
      cooldownMs: -1,
    });

    gate.failure();

    expect(gate.allow()).toBe(true);
  });
});

// ── The deadline ─────────────────────────────────────────────────────────────

describe("withTimeout", () => {
  it("returns the value of a promise that answers in time", async () => {
    await expect(withTimeout(Promise.resolve("ok"), 1_000)).resolves.toBe("ok");
  });

  it("rejects with a timeout error when the promise overruns", async () => {
    await expect(withTimeout(never(), 20)).rejects.toBeInstanceOf(
      HermasTimeoutError
    );
  });

  it("names the deadline it did not meet", async () => {
    await expect(withTimeout(never(), 25)).rejects.toThrow(
      /HERMAS did not answer within 25ms/
    );
  });

  it("does not apply a deadline that is not positive", async () => {
    await expect(withTimeout(Promise.resolve("ok"), 0)).resolves.toBe("ok");
    await expect(withTimeout(Promise.resolve("ok"), -1)).resolves.toBe("ok");
  });

  it("clears the timer when the promise answers", async () => {
    vi.useFakeTimers();
    try {
      await withTimeout(Promise.resolve("ok"), 60_000);

      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });
});

// ── The fallback ─────────────────────────────────────────────────────────────

describe("withHermasFallback", () => {
  it("uses the HERMAS path when it answers", async () => {
    const gate = createStubGate();
    const hermas = vi.fn().mockResolvedValue("hermas");
    const fallback = vi.fn().mockResolvedValue("platform");

    const result = await withHermasFallback({ hermas, fallback, resilience: gate });

    expect(result).toBe("hermas");
    expect(fallback).not.toHaveBeenCalled();
    expect(gate.success).toHaveBeenCalledTimes(1);
    expect(gate.failure).not.toHaveBeenCalled();
  });

  it("falls back to the platform when HERMAS throws", async () => {
    const gate = createStubGate();
    const error = new Error("hermas is down");
    const hermas = vi.fn().mockRejectedValue(error);
    const fallback = vi.fn().mockResolvedValue("platform");
    const onFallback = vi.fn();

    const result = await withHermasFallback({
      hermas,
      fallback,
      resilience: gate,
      onFallback,
    });

    expect(result).toBe("platform");
    expect(fallback).toHaveBeenCalledTimes(1);
    expect(gate.failure).toHaveBeenCalledTimes(1);
    expect(gate.success).not.toHaveBeenCalled();
    expect(onFallback).toHaveBeenCalledWith(error);
  });

  it("falls back to the platform when HERMAS overruns the deadline", async () => {
    const gate = createStubGate();
    const hermas = vi.fn(() => never());
    const fallback = vi.fn().mockResolvedValue("platform");
    const onFallback = vi.fn();

    const result = await withHermasFallback({
      hermas,
      fallback,
      resilience: gate,
      timeoutMs: 20,
      onFallback,
    });

    expect(result).toBe("platform");
    expect(gate.failure).toHaveBeenCalledTimes(1);
    expect(onFallback).toHaveBeenCalledTimes(1);
    expect(onFallback.mock.calls[0][0]).toBeInstanceOf(HermasTimeoutError);
  });

  it("uses the platform path directly when the circuit is open", async () => {
    const gate = createStubGate({ allow: false, state: "open" });
    const hermas = vi.fn().mockResolvedValue("hermas");
    const fallback = vi.fn().mockResolvedValue("platform");

    const result = await withHermasFallback({ hermas, fallback, resilience: gate });

    expect(result).toBe("platform");
    expect(hermas).not.toHaveBeenCalled();
    expect(gate.success).not.toHaveBeenCalled();
    expect(gate.failure).not.toHaveBeenCalled();
  });

  it("never masks the failure of the platform path", async () => {
    const gate = createStubGate();
    const platformError = new Error("platform is down too");
    const hermas = vi.fn().mockRejectedValue(new Error("hermas is down"));
    const fallback = vi.fn().mockRejectedValue(platformError);

    await expect(
      withHermasFallback({ hermas, fallback, resilience: gate })
    ).rejects.toBe(platformError);
  });

  it("uses the default deadline of the resilience layer", async () => {
    const gate = createStubGate();
    const hermas = vi.fn().mockResolvedValue("hermas");
    const fallback = vi.fn().mockResolvedValue("platform");

    await withHermasFallback({ hermas, fallback, resilience: gate });

    expect(HERMAS_RESILIENCE_LIMITS.DEFAULT_TIMEOUT_MS).toBe(5_000);
    expect(gate.success).toHaveBeenCalledTimes(1);
  });
});
