import { describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  consumeOne,
  getDailyQuota,
  refundOne,
  secondsToUtcMidnight,
} from "@/lib/assistant/quota";

// Fake admin client: captures rpc calls; consume semantics mirror the SQL
// (FOR UPDATE row-lock) via a serialized queue in the fake.
function makeAdmin(state: { used: number; max: number; failRpc?: string }) {
  const calls: Array<{ name: string; params: Record<string, unknown> }> = [];
  let chain: Promise<unknown> = Promise.resolve();
  const client = {
    rpc: (name: string, params: Record<string, unknown>) => {
      calls.push({ name, params });
      if (state.failRpc === name) {
        return Promise.resolve({ data: null, error: { message: "boom" } });
      }
      if (name === "consume_assistant_message") {
        const run = chain.then(() => {
          if (state.used >= state.max) {
            return { data: [{ allowed: false, used: state.used, remaining: 0 }], error: null };
          }
          state.used += 1;
          return {
            data: [{ allowed: true, used: state.used, remaining: state.max - state.used }],
            error: null,
          };
        });
        chain = run;
        return run;
      }
      if (name === "refund_assistant_message") {
        state.used = Math.max(0, state.used - 1);
        return Promise.resolve({ data: null, error: null });
      }
      return Promise.resolve({ data: null, error: { message: `unknown rpc ${name}` } });
    },
  } as unknown as SupabaseClient;
  return { client, calls, state };
}

const UID = "11111111-1111-4111-8111-111111111111";

describe("assistant-quota", () => {
  it("defaults 50 and honors env", () => {
    expect(getDailyQuota({})).toBe(50);
    expect(getDailyQuota({ ASSISTANT_DAILY_QUOTA: "7" })).toBe(7);
    expect(getDailyQuota({ ASSISTANT_DAILY_QUOTA: "junk" })).toBe(50);
    expect(getDailyQuota({ ASSISTANT_DAILY_QUOTA: "-3" })).toBe(50);
    expect(getDailyQuota({ ASSISTANT_DAILY_QUOTA: "0" })).toBe(50);
  });

  it("quota-atomic-parallel: 60 concurrent consumes at max 50 allow exactly 50", async () => {
    const { client, state } = makeAdmin({ used: 0, max: 50 });
    const results = await Promise.all(
      Array.from({ length: 60 }, () => consumeOne(client, UID, 50))
    );
    expect(results.filter((r) => r.allowed)).toHaveLength(50);
    expect(state.used).toBe(50);
    expect(results.filter((r) => !r.allowed)).toHaveLength(10);
  });

  it("consumeOne passes user + max to the RPC", async () => {
    const { client, calls } = makeAdmin({ used: 0, max: 50 });
    const res = await consumeOne(client, UID, 50);
    expect(res).toEqual({ allowed: true, used: 1, remaining: 49 });
    expect(calls).toEqual([
      { name: "consume_assistant_message", params: { p_user: UID, p_max: 50 } },
    ]);
  });

  it("quota-refund-on-outage: refund decrements and RPC failure fail-closes", async () => {
    const { client, state } = makeAdmin({ used: 5, max: 50 });
    await refundOne(client, UID);
    expect(state.used).toBe(4);
    const bad = makeAdmin({ used: 0, max: 50, failRpc: "consume_assistant_message" });
    await expect(consumeOne(bad.client, UID, 50)).rejects.toThrow("boom");
  });

  it("secondsToUtcMidnight counts down to midnight UTC", () => {
    // 2026-10-07T23:00:00Z → 3600s to midnight.
    expect(secondsToUtcMidnight(Date.parse("2026-10-07T23:00:00.000Z"))).toBe(3600);
    expect(secondsToUtcMidnight(Date.parse("2026-10-07T00:00:00.000Z"))).toBe(86400);
  });
});

// Task 1 tools-gateway: per-family quota (consume_tool_family /
// refund_tool_family / refund_both_global_and_family RPCs + wrappers in
// @/lib/assistant/quota). Fake admin mirrors the SQL: per-(family) counters
// plus a global daily counter, caller-passed p_max (0015 pattern, max is a
// param — the TS FAMILY_QUOTA_MAX is the single source), serialized queue
// standing in for the FOR UPDATE row lock. No imports outside the gateway
// barrel scope: wrappers live in @/lib/assistant/quota, nothing from
// packages/tools (Task 3 scope).
import {
  FAMILY_QUOTA_MAX,
  assertFamilyAllowed,
  consumeFamily,
  familyBudgetExceededMessage,
  refundBoth,
  refundFamily,
} from "@/lib/assistant/quota";

function makeFamilyAdmin(
  families: Record<string, { used: number }>,
  global: { used: number },
  opts: { failRpc?: string; malformedRpc?: string; stringPayloadRpc?: string } = {}
) {
  const calls: Array<{ name: string; params: Record<string, unknown> }> = [];
  let chain: Promise<unknown> = Promise.resolve();
  const client = {
    rpc: (name: string, params: Record<string, unknown>) => {
      calls.push({ name, params });
      if (opts.failRpc === name) {
        return Promise.resolve({ data: null, error: { message: "boom" } });
      }
      if (opts.malformedRpc === name) {
        return Promise.resolve({ data: null, error: null });
      }
      if (name === "consume_tool_family") {
        const run = chain.then(() => {
          const family = params.p_family as string;
          const max = params.p_max as number;
          const units = (params.p_units as number) ?? 1;
          const row = families[family] ?? { used: 0 };
          families[family] = row;
          const granted = row.used + units <= max;
          if (granted) row.used += units;
          const payload = { allowed: granted, used: row.used, max };
          if (opts.stringPayloadRpc === name) {
            return { data: JSON.stringify([payload]), error: null };
          }
          return { data: [payload], error: null };
        });
        chain = run;
        return run;
      }
      if (name === "refund_tool_family") {
        const family = params.p_family as string;
        const row = families[family] ?? { used: 0 };
        families[family] = row;
        row.used = Math.max(0, row.used - 1);
        return Promise.resolve({ data: null, error: null });
      }
      if (name === "refund_both_global_and_family") {
        const family = params.p_family as string;
        const row = families[family] ?? { used: 0 };
        families[family] = row;
        row.used = Math.max(0, row.used - 1);
        global.used = Math.max(0, global.used - 1);
        return Promise.resolve({ data: null, error: null });
      }
      return Promise.resolve({ data: null, error: { message: `unknown rpc ${name}` } });
    },
  } as unknown as SupabaseClient;
  return { client, calls, families, global };
}

const FAM_STATE = (): Record<string, { used: number }> => ({
  reports: { used: 0 },
  analysis: { used: 0 },
  plans_write: { used: 0 },
  general: { used: 0 },
});

describe("assistant family quota", () => {
  it("FAMILY_QUOTA_MAX is the single source (reports/analysis/general 10, plans_write 20)", () => {
    expect(FAMILY_QUOTA_MAX).toEqual({
      reports: 10,
      analysis: 10,
      plans_write: 20,
      general: 10,
    });
  });

  it("consumeFamily grants within limit via a single RPC (reports 1/10)", async () => {
    const { client, calls } = makeFamilyAdmin(FAM_STATE(), { used: 0 });
    const res = await consumeFamily(client, UID, "reports", 1);
    expect(res).toEqual({ allowed: true, used: 1, max: 10, remaining: 9, retryAfterMs: 0 });
    expect(calls).toEqual([
      {
        name: "consume_tool_family",
        params: { p_user: UID, p_family: "reports", p_max: 10, p_units: 1 },
      },
    ]);
  });

  it("consumeFamily defaults to 1 unit and charges multi-unit consumes", async () => {
    const { client, calls, families } = makeFamilyAdmin(FAM_STATE(), { used: 0 });
    const res = await consumeFamily(client, UID, "general");
    expect(res.used).toBe(1);
    expect(calls[0]?.params).toMatchObject({ p_units: 1 });
    const deep = await consumeFamily(client, UID, "analysis", 3);
    expect(deep).toMatchObject({ allowed: true, used: 3, max: 10, remaining: 7 });
    expect(families.analysis?.used).toBe(3);
  });

  it("exceeded returns {allowed:false, retryAfterMs>0} — NEVER throws for quota-denied", async () => {
    const seeded = FAM_STATE();
    seeded.reports.used = 10;
    const { client, families } = makeFamilyAdmin(seeded, { used: 0 });
    const res = await consumeFamily(client, UID, "reports", 1);
    expect(res.allowed).toBe(false);
    expect(res).toMatchObject({ allowed: false, used: 10, max: 10, remaining: 0 });
    expect(res.retryAfterMs).toBeGreaterThan(0);
    expect(res.retryAfterMs).toBeLessThanOrEqual(86400 * 1000);
    expect(families.reports?.used).toBe(10);
  });

  it("family-exhausted advisory probes never charge (3 denied probes, used unchanged)", async () => {
    const seeded = FAM_STATE();
    seeded.plans_write.used = 20;
    const { client, families, calls } = makeFamilyAdmin(seeded, { used: 0 });
    for (let i = 0; i < 3; i++) {
      const res = await consumeFamily(client, UID, "plans_write", 1);
      expect(res.allowed).toBe(false);
      expect(res.retryAfterMs).toBeGreaterThan(0);
    }
    expect(families.plans_write?.used).toBe(20);
    expect(calls).toHaveLength(3);
  });

  it("refundFamily restores quota (consume->deny->refund->consume succeeds)", async () => {
    const seeded = FAM_STATE();
    seeded.reports.used = 9;
    const { client, families } = makeFamilyAdmin(seeded, { used: 0 });
    const full = await consumeFamily(client, UID, "reports", 1);
    expect(full).toMatchObject({ allowed: true, used: 10 });
    const denied = await consumeFamily(client, UID, "reports", 1);
    expect(denied.allowed).toBe(false);
    await refundFamily(client, UID, "reports");
    expect(families.reports?.used).toBe(9);
    const again = await consumeFamily(client, UID, "reports", 1);
    expect(again).toMatchObject({ allowed: true, used: 10, max: 10, remaining: 0 });
  });

  it("multi-family isolation (reports exhausted, analysis granted)", async () => {
    const seeded = FAM_STATE();
    seeded.reports.used = 10;
    const { client, families } = makeFamilyAdmin(seeded, { used: 0 });
    const denied = await consumeFamily(client, UID, "reports", 1);
    expect(denied.allowed).toBe(false);
    const ok = await consumeFamily(client, UID, "analysis", 1);
    expect(ok).toMatchObject({ allowed: true, used: 1, max: 10, remaining: 9 });
    expect(families.reports?.used).toBe(10);
  });

  it("refundBoth decrements both ledgers in a SINGLE RPC (outage path)", async () => {
    const seeded = FAM_STATE();
    seeded.reports.used = 5;
    const { client, calls, families, global } = makeFamilyAdmin(seeded, { used: 3 });
    await refundBoth(client, UID, "reports");
    expect(calls).toEqual([
      { name: "refund_both_global_and_family", params: { p_user: UID, p_family: "reports" } },
    ]);
    expect(families.reports?.used).toBe(4);
    expect(global.used).toBe(2);
  });

  it("refundBoth clamps at 0 (family never consumed pre-dispatch)", async () => {
    const { client, calls, families, global } = makeFamilyAdmin(FAM_STATE(), { used: 0 });
    await refundBoth(client, UID, "general");
    expect(calls).toHaveLength(1);
    expect(families.general?.used).toBe(0);
    expect(global.used).toBe(0);
  });

  it("unknown family throws plain Error (never Budget) with ZERO RPC calls", async () => {
    const { client, calls } = makeFamilyAdmin(FAM_STATE(), { used: 0 });
    const err = await consumeFamily(client, UID, "memory", 1).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(Error);
    expect((err as Error).message).toMatch(/unknown tool family/);
    expect((err as Error).message).not.toMatch(/Budget exceeded/);
    expect(calls).toHaveLength(0);
    await expect(refundFamily(client, UID, "memory")).rejects.toThrow(/unknown tool family/);
    await expect(refundBoth(client, UID, "memory")).rejects.toThrow(/unknown tool family/);
    expect(calls).toHaveLength(0);
  });

  it("family Budget message is pinned (capital B, matches isBudgetError)", () => {
    expect(familyBudgetExceededMessage("reports")).toBe("Tool family Budget exceeded (reports)");
    expect(familyBudgetExceededMessage("plans_write")).toMatch(/Budget exceeded/);
    expect(familyBudgetExceededMessage("analysis")).toContain("analysis");
    expect(() =>
      assertFamilyAllowed(
        { allowed: false, used: 10, max: 10, remaining: 0, retryAfterMs: 1000 },
        "reports"
      )
    ).toThrow("Tool family Budget exceeded (reports)");
    expect(() =>
      assertFamilyAllowed(
        { allowed: true, used: 1, max: 10, remaining: 9, retryAfterMs: 0 },
        "reports"
      )
    ).not.toThrow();
  });

  it("RPC/infra failure fail-closes (throws, never grants)", async () => {
    const { client } = makeFamilyAdmin(FAM_STATE(), { used: 0 }, { failRpc: "consume_tool_family" });
    await expect(consumeFamily(client, UID, "reports", 1)).rejects.toThrow("boom");
    const badRefund = makeFamilyAdmin(FAM_STATE(), { used: 0 }, { failRpc: "refund_tool_family" });
    await expect(refundFamily(badRefund.client, UID, "reports")).rejects.toThrow("boom");
    const badBoth = makeFamilyAdmin(FAM_STATE(), { used: 0 }, { failRpc: "refund_both_global_and_family" });
    await expect(refundBoth(badBoth.client, UID, "reports")).rejects.toThrow("boom");
  });

  it("malformed RPC payload fail-closes; string JSON payload parses via parseJsonSafely", async () => {
    const { client } = makeFamilyAdmin(FAM_STATE(), { used: 0 }, { malformedRpc: "consume_tool_family" });
    await expect(consumeFamily(client, UID, "reports", 1)).rejects.toThrow(
      /unexpected shape/
    );
    const { client: strClient } = makeFamilyAdmin(FAM_STATE(), { used: 0 }, { stringPayloadRpc: "consume_tool_family" });
    const res = await consumeFamily(strClient, UID, "reports", 1);
    expect(res).toMatchObject({ allowed: true, used: 1, max: 10 });
  });
});
