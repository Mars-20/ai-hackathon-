// Phase 11 — Assistant Mode, server adapters.
//
// The Supabase side of the proactive insight detection and of the weekly
// summary. The rules are covered in `phase11-wiring.test.ts`; here the
// database guarantees are checked against a fake client:
//
//   • a proactive insight becomes an `owner_alerts` row of the kind
//     'proactive_insight';
//   • the same insight is not reported twice inside the quiet period;
//   • the weekly summary becomes a `continuity_memory` row of the type
//     'summary'.

import { describe, expect, it, vi } from "vitest";

import type { SupabaseClient } from "@supabase/supabase-js";

// The adapter lives behind `import "server-only"`, which throws under vitest.
vi.mock("server-only", () => ({}));

import {
  INSIGHT_QUIET_PERIOD_DAYS,
  PROACTIVE_INSIGHT_ALERT_KIND,
  createWeeklySummary,
  detectAndReportInsights,
  listWorkspacesForInsights,
  loadInsightSnapshot,
  loadWorkspaceDecisions,
  saveProactiveInsight,
  saveWeeklySummary,
} from "@/lib/assistant/insights-server";
import { detectFalsifiedAssumption } from "@/lib/assistant/insights";

type Row = Record<string, unknown>;

const NOW = "2026-03-18T12:00:00.000Z";
const NOW_DATE = new Date(NOW);
const DAY = 86_400_000;

function daysAgo(days: number): string {
  return new Date(Date.parse(NOW) - days * DAY).toISOString();
}

interface FakeSupabase {
  client: SupabaseClient;
  inserts: Record<string, Row[]>;
}

/** Compares two column values the way PostgREST would. */
function compare(a: unknown, b: unknown): number {
  if (typeof a === "string" && typeof b === "string") {
    return a < b ? -1 : a > b ? 1 : 0;
  }
  if (typeof a === "number" && typeof b === "number") return a - b;
  if (a === null || a === undefined) return -1;
  if (b === null || b === undefined) return 1;
  return 0;
}

/**
 * A Supabase client that applies the filters of the query, so the adapter is
 * exercised against the same rows a real database would return.
 */
function createFakeSupabase(
  tables: Record<string, Row[]> = {},
  errors: Record<string, { message: string }> = {}
): FakeSupabase {
  const inserts: Record<string, Row[]> = {};

  const client = {
    from(table: string) {
      const filters: Array<(row: Row) => boolean> = [];
      let limit = Number.POSITIVE_INFINITY;
      let range: { from: number; to: number } | null = null;
      let orderColumn: string | null = null;
      let ascending = true;
      const builder: Record<string, unknown> = {};
      builder.select = () => builder;
      builder.eq = (column: string, value: unknown) => {
        filters.push((row) => row[column] === value);
        return builder;
      };
      builder.neq = (column: string, value: unknown) => {
        filters.push((row) => row[column] !== value);
        return builder;
      };
      builder.gte = (column: string, value: unknown) => {
        filters.push((row) => compare(row[column], value) >= 0);
        return builder;
      };
      builder.lte = (column: string, value: unknown) => {
        filters.push((row) => compare(row[column], value) <= 0);
        return builder;
      };
      builder.in = (column: string, values: unknown[]) => {
        filters.push((row) => values.includes(row[column]));
        return builder;
      };
      builder.limit = (count: number) => {
        limit = count;
        return builder;
      };
      builder.range = (from: number, to: number) => {
        range = { from, to };
        return builder;
      };
      builder.order = (column: string, options?: { ascending?: boolean }) => {
        orderColumn = column;
        ascending = options?.ascending ?? true;
        return builder;
      };
      builder.not = () => builder;
      builder.then = (
        onFulfilled?: (value: unknown) => unknown,
        onRejected?: (reason: unknown) => unknown
      ) => {
        const result = errors[table]
          ? { data: null, error: errors[table] }
          : {
              data: (() => {
                let rows = (tables[table] ?? []).filter((row) =>
                  filters.every((filter) => filter(row)),
                );
                if (orderColumn) {
                  rows = [...rows].sort((a, b) => {
                    const left = a[orderColumn as string];
                    const right = b[orderColumn as string];
                    if (left === undefined && right === undefined) return 0;
                    const result = compare(left, right);
                    return ascending ? result : -result;
                  });
                }
                if (range) {
                  rows = rows.slice(range.from, range.to + 1);
                } else if (limit !== Number.POSITIVE_INFINITY) {
                  rows = rows.slice(0, limit);
                }
                return rows;
              })(),
              error: null,
            };
        return Promise.resolve(result).then(onFulfilled, onRejected);
      };
      builder.insert = (row: Row) => {
        (inserts[table] ??= []).push(row);
        return Promise.resolve({ data: row, error: null });
      };
      return builder;
    },
  };

  return { client: client as unknown as SupabaseClient, inserts };
}

const falsifiedAssumption = {
  id: "a-1",
  workspaceId: "ws-1",
  statement: "Enterprise buyers pay for onboarding",
  status: "invalidated" as const,
  riskLevel: "critical" as const,
  createdAt: daysAgo(10),
};

describe("listWorkspacesForInsights", () => {
  it("collects the workspaces of the three tables, without duplicates", async () => {
    const { client } = createFakeSupabase({
      surveys: [{ workspace_id: "ws-1" }, { workspace_id: "ws-2" }],
      experiments: [{ workspace_id: "ws-1" }],
      assumptions: [{ workspace_id: null }, { workspace_id: "" }],
    });
    await expect(listWorkspacesForInsights(client)).resolves.toEqual([
      "ws-1",
      "ws-2",
    ]);
  });

  it("fails loudly when a table cannot be read", async () => {
    const { client } = createFakeSupabase(
      {},
      { surveys: { message: "boom" } }
    );
    await expect(listWorkspacesForInsights(client)).rejects.toThrow(
      /Failed to read surveys/
    );
  });

  it("walks every page, so a workspace behind the first page is not dropped", async () => {
    const surveys = Array.from({ length: 1001 }, (_, index) => ({
      id: `survey-${index}`,
      workspace_id: `ws-${index}`,
    }));
    const { client } = createFakeSupabase({ surveys });
    const workspaces = await listWorkspacesForInsights(client);
    expect(workspaces).toHaveLength(1001);
    expect(workspaces).toContain("ws-0");
    expect(workspaces).toContain("ws-1000");
  });
});

describe("loadInsightSnapshot", () => {
  it("reads the surveys, the experiments and the assumptions of a workspace", async () => {
    const { client } = createFakeSupabase({
      surveys: [
        {
          id: "s-1",
          workspace_id: "ws-1",
          experiment_id: "e-1",
          title: "Pricing survey",
          status: "active",
          response_count: 6,
          created_at: daysAgo(20),
        },
      ],
      experiments: [
        {
          id: "e-1",
          workspace_id: "ws-1",
          design: { title: "Pricing experiment", target_sample_size: 20 },
          status: "running",
          assumption_id: "a-1",
          created_at: daysAgo(10),
          approved_at: daysAgo(9),
        },
      ],
      assumptions: [
        {
          id: "a-1",
          workspace_id: "ws-1",
          statement: "Enterprise buyers pay for onboarding",
          status: "testing",
          risk_level: "high",
          created_at: daysAgo(10),
        },
      ],
      survey_responses: [
        { survey_id: "s-1", created_at: NOW },
        { survey_id: "s-1", created_at: NOW },
        { survey_id: "s-1", created_at: daysAgo(2) },
      ],
    });

    const snapshot = await loadInsightSnapshot(client, "ws-1", NOW_DATE);

    expect(snapshot.workspaceId).toBe("ws-1");
    expect(snapshot.surveys[0]).toMatchObject({
      id: "s-1",
      title: "Pricing survey",
      status: "active",
      responseCount: 6,
      targetSampleSize: 20,
    });
    // The responses are bucketed per day, today last.
    expect(snapshot.surveys[0].responsesPerDay[13]).toBe(2);
    expect(snapshot.surveys[0].responsesPerDay[11]).toBe(1);
    expect(snapshot.experiments[0]).toMatchObject({
      id: "e-1",
      title: "Pricing experiment",
      status: "running",
      assumptionId: "a-1",
    });
    expect(snapshot.assumptions[0]).toMatchObject({
      id: "a-1",
      status: "testing",
      riskLevel: "high",
    });
  });

  it("falls back to a safe status when the stored one is unknown", async () => {
    const { client } = createFakeSupabase({
      surveys: [
        {
          id: "s-1",
          workspace_id: "ws-1",
          experiment_id: null,
          title: null,
          status: "weird",
          response_count: null,
          created_at: daysAgo(20),
        },
      ],
      experiments: [
        {
          id: "e-1",
          workspace_id: "ws-1",
          design: null,
          status: "weird",
          assumption_id: null,
          created_at: daysAgo(10),
          approved_at: null,
        },
      ],
      assumptions: [
        {
          id: "a-1",
          workspace_id: "ws-1",
          statement: null,
          status: "weird",
          risk_level: "weird",
          created_at: daysAgo(10),
        },
      ],
    });

    const snapshot = await loadInsightSnapshot(client, "ws-1", NOW_DATE);

    expect(snapshot.surveys[0].status).toBe("active");
    expect(snapshot.surveys[0].responseCount).toBe(0);
    expect(snapshot.surveys[0].targetSampleSize).toBeNull();
    expect(snapshot.experiments[0].status).toBe("draft");
    expect(snapshot.assumptions[0].status).toBe("untested");
    expect(snapshot.assumptions[0].riskLevel).toBe("medium");
  });

  it("does not read the responses when the workspace has no survey", async () => {
    const { client } = createFakeSupabase(
      {},
      { survey_responses: { message: "must not be read" } }
    );
    const snapshot = await loadInsightSnapshot(client, "ws-1", NOW_DATE);
    expect(snapshot.surveys).toEqual([]);
  });
});

describe("loadWorkspaceDecisions", () => {
  it("maps the decisions of the continuity memory", async () => {
    const { client } = createFakeSupabase({
      continuity_memory: [
        {
          id: "d-1",
          workspace_id: "ws-1",
          memory_type: "decision",
          content: "we chose the enterprise tier",
          created_at: daysAgo(2),
        },
      ],
    });
    const decisions = await loadWorkspaceDecisions(
      client,
      "ws-1",
      daysAgo(7),
      NOW
    );
    expect(decisions).toEqual([
      {
        id: "d-1",
        workspaceId: "ws-1",
        content: "we chose the enterprise tier",
        createdAt: daysAgo(2),
      },
    ]);
  });
});

describe("saveProactiveInsight", () => {
  it("reports the insight as an owner alert", async () => {
    const { client, inserts } = createFakeSupabase();
    const insight = detectFalsifiedAssumption(falsifiedAssumption, NOW);

    await expect(saveProactiveInsight(client, insight!, NOW_DATE)).resolves.toBe(
      true
    );

    const alerts = inserts.owner_alerts ?? [];
    expect(alerts).toHaveLength(1);
    expect(alerts[0].kind).toBe(PROACTIVE_INSIGHT_ALERT_KIND);
    expect(alerts[0].ref_key).toBe("assumption_falsified:a-1");
    expect(alerts[0].ref_id).toBeNull();
    expect(alerts[0].payload).toMatchObject({
      workspace_id: "ws-1",
      insight_kind: "assumption_falsified",
      priority: "high",
      label_key: "insights.falsified",
      subject_id: "a-1",
      detected_at: NOW,
    });
  });

  it("stays quiet when the same insight was reported recently", async () => {
    const { client, inserts } = createFakeSupabase({
      owner_alerts: [
        {
          kind: PROACTIVE_INSIGHT_ALERT_KIND,
          ref_key: "assumption_falsified:a-1",
          payload: {},
          created_at: daysAgo(INSIGHT_QUIET_PERIOD_DAYS - 1),
        },
      ],
    });
    const insight = detectFalsifiedAssumption(falsifiedAssumption, NOW);

    await expect(saveProactiveInsight(client, insight!, NOW_DATE)).resolves.toBe(
      false
    );
    expect(inserts.owner_alerts ?? []).toHaveLength(0);
  });

  it("reports the insight again once the quiet period has passed", async () => {
    const { client, inserts } = createFakeSupabase({
      owner_alerts: [
        {
          kind: PROACTIVE_INSIGHT_ALERT_KIND,
          ref_key: "assumption_falsified:a-1",
          payload: {},
          created_at: daysAgo(INSIGHT_QUIET_PERIOD_DAYS + 1),
        },
      ],
    });
    const insight = detectFalsifiedAssumption(falsifiedAssumption, NOW);

    await expect(saveProactiveInsight(client, insight!, NOW_DATE)).resolves.toBe(
      true
    );
    expect(inserts.owner_alerts ?? []).toHaveLength(1);
  });
});

describe("saveWeeklySummary", () => {
  it("stores the summary in the continuity memory", async () => {
    const { client, inserts } = createFakeSupabase();
    await saveWeeklySummary(client, {
      workspaceId: "ws-1",
      rangeStart: daysAgo(7),
      rangeEnd: NOW,
      accomplished: [],
      pending: [],
      recommendation: {
        labelKey: "summary.recommendStartExperiment",
        subjectId: null,
        facts: {},
      },
      prose: "Weekly summary for the week.",
    });

    const memories = inserts.continuity_memory ?? [];
    expect(memories).toHaveLength(1);
    expect(memories[0]).toMatchObject({
      workspace_id: "ws-1",
      content: "Weekly summary for the week.",
      memory_type: "summary",
      priority: "medium",
    });
    expect(memories[0].tags).toEqual(["weekly-summary"]);
  });
});

describe("detectAndReportInsights", () => {
  const tablesWithFalsifiedAssumption = {
    assumptions: [
      {
        id: "a-1",
        workspace_id: "ws-1",
        statement: "Enterprise buyers pay for onboarding",
        status: "invalidated",
        risk_level: "critical",
        created_at: daysAgo(10),
      },
    ],
  };

  it("reports what it detected", async () => {
    const { client, inserts } = createFakeSupabase(tablesWithFalsifiedAssumption);
    const result = await detectAndReportInsights(client, "ws-1", NOW_DATE);
    expect(result).toEqual({ detected: 1, reported: 1 });
    expect(inserts.owner_alerts ?? []).toHaveLength(1);
  });

  it("detects without reporting when the alert is still quiet", async () => {
    const { client, inserts } = createFakeSupabase({
      ...tablesWithFalsifiedAssumption,
      owner_alerts: [
        {
          kind: PROACTIVE_INSIGHT_ALERT_KIND,
          ref_key: "assumption_falsified:a-1",
          payload: {},
          created_at: daysAgo(1),
        },
      ],
    });
    const result = await detectAndReportInsights(client, "ws-1", NOW_DATE);
    expect(result).toEqual({ detected: 1, reported: 0 });
    expect(inserts.owner_alerts ?? []).toHaveLength(0);
  });
});

describe("createWeeklySummary", () => {
  it("builds the summary of the week and stores it", async () => {
    const { client, inserts } = createFakeSupabase({
      assumptions: [
        {
          id: "a-1",
          workspace_id: "ws-1",
          statement: "Enterprise buyers pay for onboarding",
          status: "validated",
          risk_level: "medium",
          created_at: daysAgo(3),
        },
      ],
      continuity_memory: [
        {
          id: "d-1",
          workspace_id: "ws-1",
          memory_type: "decision",
          content: "we chose the enterprise tier",
          created_at: daysAgo(2),
        },
      ],
    });

    const summary = await createWeeklySummary(
      client,
      "ws-1",
      daysAgo(7),
      NOW
    );

    expect(summary.workspaceId).toBe("ws-1");
    expect(summary.accomplished.map((entry) => entry.labelKey)).toEqual([
      "summary.assumptionValidated",
      "summary.decision",
    ]);
    expect(inserts.continuity_memory ?? []).toHaveLength(1);
    expect(inserts.continuity_memory?.[0].memory_type).toBe("summary");
  });

  it("fails when the workspace cannot be read", async () => {
    const { client } = createFakeSupabase(
      {},
      { assumptions: { message: "boom" } }
    );
    await expect(
      createWeeklySummary(client, "ws-1", daysAgo(7), NOW)
    ).rejects.toThrow(/Failed to read assumptions/);
  });
});
