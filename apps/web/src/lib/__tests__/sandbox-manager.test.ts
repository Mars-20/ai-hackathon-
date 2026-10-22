// ─────────────────────────────────────────────────────────────────────────────
// Sandbox Manager — Unit Tests
// Spec: Professional AI Harness  |  Requirement 1.5
//
// "The Harness SHALL provide every Skill Pack with an isolated sandbox
//  interface such that an error in one Pack does not affect the operation of
//  the other Packs."
// ─────────────────────────────────────────────────────────────────────────────

import { afterEach, describe, expect, test, vi } from "vitest";
import { SandboxManager } from "@/lib/registry/sandbox-manager";

describe("SandboxManager.executePack", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  test("returns the resolved value on success", async () => {
    const manager = new SandboxManager();

    const result = await manager.executePack("pack-a", async () => "ok");

    expect(result.success).toBe(true);
    expect(result.data).toBe("ok");
    expect(result.error).toBeUndefined();
  });

  test("supports synchronous functions", async () => {
    const manager = new SandboxManager();

    const result = await manager.executePack("pack-a", () => 42);

    expect(result.success).toBe(true);
    expect(result.data).toBe(42);
  });

  test("captures a thrown error instead of propagating it", async () => {
    const manager = new SandboxManager();

    const result = await manager.executePack("pack-a", async () => {
      throw new Error("pack exploded");
    });

    expect(result.success).toBe(false);
    expect(result.data).toBeUndefined();
    expect(result.error?.code).toBe("PACK_ERROR");
    expect(result.error?.packId).toBe("pack-a");
    expect(result.error?.message).toContain("pack exploded");
  });

  test("captures a non-Error thrown value", async () => {
    const manager = new SandboxManager();

    const result = await manager.executePack("pack-a", async () => {
      throw "plain string failure";
    });

    expect(result.success).toBe(false);
    expect(result.error?.code).toBe("PACK_ERROR");
    expect(result.error?.message).toContain("plain string failure");
  });

  test("rejects an invalid pack id without throwing", async () => {
    const manager = new SandboxManager();
    const fn = vi.fn();

    const result = await manager.executePack("../etc/passwd", fn);

    expect(result.success).toBe(false);
    expect(result.error?.code).toBe("INVALID_PACK_ID");
    expect(fn).not.toHaveBeenCalled();
  });

  test("times out a hanging pack and reports TIMEOUT", async () => {
    vi.useFakeTimers();
    const manager = new SandboxManager({ timeoutMs: 1000 });

    const pending = manager.executePack("pack-a", () => new Promise(() => {}));
    await vi.advanceTimersByTimeAsync(1001);
    const result = await pending;

    expect(result.success).toBe(false);
    expect(result.error?.code).toBe("TIMEOUT");
    expect(result.error?.packId).toBe("pack-a");
  });

  test("does not time out a pack that resolves in time", async () => {
    vi.useFakeTimers();
    const manager = new SandboxManager({ timeoutMs: 1000 });

    const pending = manager.executePack("pack-a", async () => "fast");
    await vi.advanceTimersByTimeAsync(10);
    const result = await pending;

    expect(result.success).toBe(true);
    expect(result.data).toBe("fast");
  });

  test("invokes the onError hook with the failing pack id", async () => {
    const onError = vi.fn();
    const manager = new SandboxManager({ onError });

    await manager.executePack("pack-a", async () => {
      throw new Error("boom");
    });

    expect(onError).toHaveBeenCalledTimes(1);
    expect(onError.mock.calls[0][0]).toMatchObject({
      packId: "pack-a",
      code: "PACK_ERROR",
    });
  });

  test("does not invoke the onError hook on success", async () => {
    const onError = vi.fn();
    const manager = new SandboxManager({ onError });

    await manager.executePack("pack-a", async () => "ok");

    expect(onError).not.toHaveBeenCalled();
  });
});

describe("SandboxManager.executeAll", () => {
  test("a failing pack does not stop the other packs", async () => {
    const manager = new SandboxManager();

    const results = await manager.executeAll(["pack-a", "pack-b"], async (packId) => {
      if (packId === "pack-a") throw new Error("pack-a failed");
      return `${packId} ok`;
    });

    expect(results).toHaveLength(2);
    expect(results[0].success).toBe(false);
    expect(results[0].error?.code).toBe("PACK_ERROR");
    expect(results[1].success).toBe(true);
    expect(results[1].data).toBe("pack-b ok");
  });

  test("every pack runs even when the first one throws synchronously", async () => {
    const manager = new SandboxManager();
    const ran: string[] = [];

    const results = await manager.executeAll(["a", "b", "c"], async (packId) => {
      ran.push(packId);
      if (packId === "a") throw new Error("nope");
      return packId;
    });

    expect(ran).toEqual(["a", "b", "c"]);
    expect(results.map((r) => r.success)).toEqual([false, true, true]);
  });

  test("reports a timeout for the offending pack only", async () => {
    vi.useFakeTimers();
    const manager = new SandboxManager({ timeoutMs: 500 });

    const pending = manager.executeAll(["slow", "fast"], async (packId) => {
      if (packId === "slow") return new Promise(() => {});
      return packId;
    });
    await vi.advanceTimersByTimeAsync(501);
    const results = await pending;

    expect(results[0].success).toBe(false);
    expect(results[0].error?.code).toBe("TIMEOUT");
    expect(results[1].success).toBe(true);
    vi.useRealTimers();
  });

  test("returns an empty array for an empty pack list", async () => {
    const manager = new SandboxManager();

    const results = await manager.executeAll([], async () => "x");

    expect(results).toEqual([]);
  });
});
