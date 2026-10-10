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
// refund_tool_family / refund_both_global_and_family RPCs + TS wrappers).
// Fake admin mirrors the SQL: per-(user, family) counters, server-side max
// map (analysis/memory/generation 20, planning/reflection 10), serialized
// queue standing in for the FOR UPDATE row lock, unknown family -> RPC error.
import {
  checkFamilyQuota,
  refundFamilyQuota,
} from "@/lib/assistant-quota";
import { validateAssistantToolQuota } from "../../../../../packages/tools/tool-guard";

function makeFamilyAdmin(
  state: Record<string, { used: number; max: number }>,
  opts: { failRpc?: string } = {}
) {
  const calls: Array<{ name: string; params: Record<string, unknown> }> = [];
  let chain: Promise<unknown> = Promise.resolve();
  const maxOf = (family: string): number => {
    const row = state[family];
    if (!row) throw new Error(`unknown tool family: ${family}`);
    return row.max;
  };
  const client = {
    rpc: (name: string, params: Record<string, unknown>) => {
      calls.push({ name, params });
      if (opts.failRpc === name) {
        return Promise.resolve({ data: null, error: { message: "boom" } });
      }
      if (name === "consume_tool_family") {
        const run = chain.then(() => {
          const family = params.p_family as string;
          const units = (params.p_units as number) ?? 1;
          let row: { used: number; max: number };
          try {
            row = state[family] ?? { used: 0, max: maxOf(family) };
          } catch (err) {
            return {
              data: null,
              error: { message: err instanceof Error ? err.message : String(err) },
            };
          }
          state[family] = row;
          if (row.used + units > row.max) {
            return {
              data: [{ allowed: false, used: row.used, max: row.max }],
              error: null,
            };
          }
          row.used += units;
          return {
            data: [{ allowed: true, used: row.used, max: row.max }],
            error: null,
          };
        });
        chain = run;
        return run;
      }
      if (name === "refund_tool_family") {
        const family = params.p_family as string;
        const row = state[family];
        if (!row) {
          return Promise.resolve({
            data: null,
            error: { message: `unknown tool family: ${family}` },
          });
        }
        row.used = Math.max(0, row.used - 1);
        return Promise.resolve({ data: null, error: null });
      }
      return Promise.resolve({ data: null, error: { message: `unknown rpc ${name}` } });
    },
  } as unknown as SupabaseClient;
  return { client, calls, state };
}

const FAM_STATE = (): Record<string, { used: number; max: number }> => ({
  analysis: { used: 0, max: 20 },
  memory: { used: 0, max: 20 },
  generation: { used: 0, max: 20 },
  planning: { used: 0, max: 10 },
  reflection: { used: 0, max: 10 },
});

describe("assistant family quota", () => {
  it("consume_tool_family grants within limit (used 1/max 20 allowed, sequential)", async () => {
    const { client, calls } = makeFamilyAdmin(FAM_STATE());
    const first = await checkFamilyQuota(client, UID, "analysis");
    expect(first).toEqual({ allowed: true, used: 1, max: 20, remaining: 19 });
    const second = await checkFamilyQuota(client, UID, "analysis");
    expect(second.used).toBe(2);
    expect(calls).toEqual([
      { name: "consume_tool_family", params: { p_user: UID, p_family: "analysis", p_units: 1 } },
      { name: "consume_tool_family", params: { p_user: UID, p_family: "analysis", p_units: 1 } },
    ]);
  });

  it("rejects beyond limit", async () => {
    const seeded = FAM_STATE();
    seeded.analysis.used = 20;
    const { client, state } = makeFamilyAdmin(seeded);
    await expect(checkFamilyQuota(client, UID, "analysis")).rejects.toThrow(
      /Budget exceeded/
    );
    expect(state.analysis.used).toBe(20);
  });

  it("refund_tool_family restores quota (consume->refund->consume succeeds)", async () => {
    const seeded = FAM_STATE();
    seeded.memory.used = 19;
    const { client, state } = makeFamilyAdmin(seeded);
    await checkFamilyQuota(client, UID, "memory");
    expect(state.memory.used).toBe(20);
    await refundFamilyQuota(client, UID, "memory");
    expect(state.memory.used).toBe(19);
    const again = await checkFamilyQuota(client, UID, "memory");
    expect(again).toEqual({ allowed: true, used: 20, max: 20, remaining: 0 });
  });

  it("GBNF: multi-family isolation (analysis exhausted, memory granted)", async () => {
    const seeded = FAM_STATE();
    seeded.analysis.used = 20;
    const { client, state } = makeFamilyAdmin(seeded);
    await expect(checkFamilyQuota(client, UID, "analysis")).rejects.toThrow(
      /Budget exceeded/
    );
    const mem = await checkFamilyQuota(client, UID, "memory");
    expect(mem).toEqual({ allowed: true, used: 1, max: 20, remaining: 19 });
    expect(state.analysis.used).toBe(20);
  });

  it("checkFamilyQuota('analysis') throws Budget (capital B, matches isBudgetError)", async () => {
    const seeded = FAM_STATE();
    seeded.analysis.used = 20;
    const { client } = makeFamilyAdmin(seeded);
    const err = await checkFamilyQuota(client, UID, "analysis").catch((e: unknown) => e);
    expect(err).toBeInstanceOf(Error);
    expect((err as Error).message).toMatch(/Budget exceeded/);
    expect((err as Error).message).toContain("analysis");
  });

  it("checkFamilyQuota('unknown') throws plain Error (never Budget)", async () => {
    const { client } = makeFamilyAdmin(FAM_STATE());
    const err = await checkFamilyQuota(client, UID, "unknown").catch((e: unknown) => e);
    expect(err).toBeInstanceOf(Error);
    expect((err as Error).message).toMatch(/unknown tool family/);
    expect((err as Error).message).not.toMatch(/Budget exceeded/);
  });

  it("validateAssistantToolQuota allows within burst, denies over max", () => {
    expect(validateAssistantToolQuota({ userId: UID, family: "planning", burst: 1 })).toEqual({
      allowed: true,
      remaining: 9,
    });
    expect(
      validateAssistantToolQuota({ userId: UID, family: "planning", burst: 11 }).allowed
    ).toBe(false);
  });

  it("validateAssistantToolQuota throws plain Error on unknown family", () => {
    expect(() =>
      validateAssistantToolQuota({ userId: UID, family: "unknown", burst: 1 })
    ).toThrow(/unknown tool family/);
  });
});
