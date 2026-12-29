import { describe, expect, test, vi } from "vitest";

vi.mock("server-only", () => ({}));

import {
  queryImprovementOverview,
  queryImprovementSignals,
} from "@/lib/admin-queries/improvement";
import type { AdminQueryDeps } from "@/lib/admin-queries/shared";

type Row = Record<string, unknown>;

interface Filter {
  col: string;
  op: string;
  val: unknown;
}

function applyFilters(rows: Row[], filters: Filter[]): Row[] {
  return rows.filter((row) =>
    filters.every((filter) => {
      const value = row[filter.col];
      switch (filter.op) {
        case "eq":
          return value === filter.val;
        case "gte":
          return typeof value === "string" && value >= String(filter.val);
        case "in":
          return Array.isArray(filter.val) && filter.val.includes(value);
        case "is":
          return filter.val === null
            ? value === null || value === undefined
            : value === filter.val;
        case "not_is":
          return value !== null && value !== undefined;
        default:
          return true;
      }
    })
  );
}

function makeClient(rows: Row[]) {
  const filters: Filter[] = [];
  const from = () => {
    const queryFilters: Filter[] = [];
    const addFilter = (filter: Filter) => {
      queryFilters.push(filter);
      filters.push(filter);
    };
    const builder = {
      select: () => builder,
      eq: (col: string, val: unknown) => {
        addFilter({ col, op: "eq", val });
        return builder;
      },
      gte: (col: string, val: unknown) => {
        addFilter({ col, op: "gte", val });
        return builder;
      },
      is: (col: string, val: unknown) => {
        addFilter({ col, op: "is", val });
        return builder;
      },
      lte: () => builder,
      not: (col: string, op: string, val: unknown) => {
        addFilter({ col, op: `not_${op}`, val });
        return builder;
      },
      order: () => builder,
      limit: () => builder,
      range: () => builder,
      ilike: () => builder,
      in: (col: string, vals: unknown[]) => {
        addFilter({ col, op: "in", val: vals });
        return builder;
      },
      then: (
        resolve: (value: { data: Row[]; error: unknown }) => unknown,
        reject: (reason: unknown) => unknown
      ) =>
        Promise.resolve({
          data: applyFilters(rows, queryFilters),
          error: null,
        }).then(resolve, reject),
    };
    return builder;
  };
  return { client: { from }, filters };
}

function deps(
  rows: Row[],
  tier: "platform" | "workspace",
  workspaceIds: string[] = []
): { deps: AdminQueryDeps; filters: Filter[] } {
  const user = makeClient(rows);
  const service = makeClient(rows);
  const used = tier === "platform" ? service : user;
  return {
    deps: {
      admin: {
        user: { id: "admin-1" },
        tier,
        workspaceIds,
      },
      userClient: user.client,
      service: service.client,
    } as unknown as AdminQueryDeps,
    filters: used.filters,
  };
}

const DAY = 24 * 60 * 60 * 1000;

function row(overrides: Row = {}): Row {
  return {
    id: "sig-1",
    workspace_id: "w1",
    pack_id: "validation-copilot",
    tool_name: "verifier",
    session_id: "s1",
    outcome: "success",
    user_rating: null,
    verifier_accepted: true,
    latency_ms: 100,
    cost_usd: 0.5,
    created_at: new Date(Date.now() - DAY).toISOString(),
    ...overrides,
  };
}

describe("admin improvement queries", () => {
  test("an empty window has no success rate and returns an empty overview", async () => {
    const { deps: d } = deps([], "platform");

    const overview = await queryImprovementOverview(d, 30);

    expect(overview).toEqual({
      kpis: {
        totalSignals: 0,
        successRate: null,
        negativeFeedback: 0,
        rejectedClaims: 0,
        packsTracked: 0,
      },
      trends: [],
      packs: [],
      weeklyReports: [],
    });
  });

  test("summarizes the kpis, the daily trend and the per pack performance", async () => {
    const rows = [
      row({ id: "a", outcome: "success", created_at: "2026-10-01T10:00:00.000Z" }),
      row({
        id: "b",
        outcome: "failure",
        user_rating: null,
        verifier_accepted: false,
        created_at: "2026-10-01T11:00:00.000Z",
      }),
      row({
        id: "feedback",
        user_rating: "negative",
        message_id: "message-1",
        created_at: "2026-10-01T12:00:00.000Z",
      }),
      row({
        id: "c",
        outcome: "success",
        pack_id: "brand-identity",
        latency_ms: 300,
        created_at: "2026-10-02T09:00:00.000Z",
      }),
    ];
    const { deps: d } = deps(rows, "platform");

    const overview = await queryImprovementOverview(d, 90);

    expect(overview.kpis.totalSignals).toBe(3);
    // The rate is rounded to two decimals by the query layer.
    expect(overview.kpis.successRate).toBe(0.67);
    expect(overview.kpis.negativeFeedback).toBe(1);
    expect(overview.kpis.rejectedClaims).toBe(1);
    expect(overview.kpis.packsTracked).toBe(2);

    expect(overview.trends.map((point) => point.day)).toEqual([
      "2026-10-01",
      "2026-10-02",
    ]);
    expect(overview.trends[0]).toMatchObject({
      signals: 2,
      successes: 1,
      failures: 1,
    });

    expect(overview.packs[0].packId).toBe("validation-copilot");
    expect(overview.packs[0].total).toBe(2);
    expect(overview.packs[0].successRate).toBe(0.5);
    expect(overview.packs[0].failures).toBe(1);
    expect(overview.kpis.negativeFeedback).toBe(1);
    expect(overview.packs[1].packId).toBe("brand-identity");
    expect(overview.packs[1].averageLatencyMs).toBe(300);
  });

  test("the workspace tier is scoped to the workspaces of the admin", async () => {
    const rows = [
      row({ id: "mine", workspace_id: "w1" }),
      row({ id: "theirs", workspace_id: "w2" }),
    ];
    const { deps: d, filters } = deps(rows, "workspace", ["w1"]);

    const overview = await queryImprovementOverview(d, 90);

    expect(overview.kpis.totalSignals).toBe(1);
    const scope = filters.find((filter) => filter.op === "in");
    expect(scope).toBeDefined();
    expect(scope?.col).toBe("workspace_id");
    expect(scope?.val).toEqual(["w1"]);
  });

  test("rows with a malformed timestamp are dropped instead of crashing", async () => {
    const rows = [row({ id: "bad", created_at: "not-a-date" }), row()];
    const { deps: d } = deps(rows, "platform");

    const overview = await queryImprovementOverview(d, 90);

    expect(overview.kpis.totalSignals).toBe(1);
  });

  test("the window is clamped to 7 days by default and to 90 days at most", async () => {
    const { deps: d, filters } = deps([row()], "platform");

    await queryImprovementOverview(d, 0);
    const since = filters.find((filter) => filter.op === "gte")?.val;
    expect(typeof since).toBe("string");
    const age = Date.now() - Date.parse(String(since));
    expect(age).toBeGreaterThan(6 * DAY);
    expect(age).toBeLessThan(8 * DAY);

    filters.length = 0;
    await queryImprovementOverview(d, 5000);
    const capped = filters.find((filter) => filter.op === "gte")?.val;
    const cappedAge = Date.now() - Date.parse(String(capped));
    expect(cappedAge).toBeGreaterThan(89 * DAY);
    expect(cappedAge).toBeLessThan(91 * DAY);
  });

  test("the signal download maps the rows and normalises the numeric fields", async () => {
    const rows = [
      row({ id: "s1", cost_usd: "1.25", latency_ms: "40" }),
    ];
    const { deps: d } = deps(rows, "platform");

    const result = await queryImprovementSignals(d, 30, 10);

    expect(result.signals).toHaveLength(1);
    expect(result.truncated).toBe(false);
    expect(result.signals[0]).toMatchObject({
      id: "s1",
      workspaceId: "w1",
      packId: "validation-copilot",
      toolName: "verifier",
      outcome: "success",
      verifierAccepted: true,
      latencyMs: 40,
      costUsd: 1.25,
    });
    expect(typeof result.signals[0].createdAt).toBe("string");
  });
});
