// Phase 11 — Assistant Mode, pure rules.
//
// The two pure modules of the Assistant Mode are covered here:
//   • the session-context selection (Req 5.2) — a new session resumes with
//     the most relevant continuity points of its workspace;
//   • the proactive insight detection and the weekly summary (Req 5.3, 5.4,
//     5.6) — what is worth interrupting the user for.

import { describe, expect, it } from "vitest";

import {
  MAX_SESSION_CONTEXT_POINTS,
  scoreContextRow,
  selectSessionContextRows,
  toContextPoints,
  tokenize,
  type SessionContextRow,
} from "@/lib/continuity/session-context";

import {
  HIGH_PRIORITY_INSIGHT_KINDS,
  RESPONSE_MIN_SAMPLE,
  bucketResponsesPerDay,
  buildWeeklySummary,
  detectFalsifiedAssumption,
  detectProactiveInsights,
  detectResponseDrop,
  detectStalledSurvey,
  insightRefKey,
  recommendNextStep,
  responsePaceRatio,
  type InsightAssumption,
  type InsightExperiment,
  type InsightSurvey,
} from "@/lib/assistant/insights";

const NOW = "2026-03-18T12:00:00.000Z";

const DAY = 86_400_000;

function daysAgo(days: number): string {
  return new Date(Date.parse(NOW) - days * DAY).toISOString();
}

function contextRow(
  id: string,
  content: string,
  ageDays: number,
  memoryType = "decision",
  priority = "medium"
): SessionContextRow {
  return {
    id,
    content,
    memoryType,
    priority,
    createdAt: new Date(Date.parse(NOW) - ageDays * DAY),
  };
}

function survey(overrides: Partial<InsightSurvey> = {}): InsightSurvey {
  return {
    id: "survey-1",
    workspaceId: "ws-1",
    experimentId: "exp-1",
    title: "Pricing survey",
    status: "active",
    responseCount: 8,
    targetSampleSize: 20,
    createdAt: daysAgo(20),
    responsesPerDay: new Array(14).fill(0),
    ...overrides,
  };
}

function assumption(
  overrides: Partial<InsightAssumption> = {}
): InsightAssumption {
  return {
    id: "assumption-1",
    workspaceId: "ws-1",
    statement: "Enterprise buyers pay for onboarding",
    status: "untested",
    riskLevel: "medium",
    createdAt: daysAgo(10),
    ...overrides,
  };
}

function experiment(
  overrides: Partial<InsightExperiment> = {}
): InsightExperiment {
  return {
    id: "exp-1",
    workspaceId: "ws-1",
    title: "Pricing experiment",
    status: "running",
    assumptionId: "assumption-1",
    createdAt: daysAgo(10),
    approvedAt: daysAgo(9),
    ...overrides,
  };
}

describe("session context selection (Req 5.2)", () => {
  it("drops stop words and one-character tokens", () => {
    expect(tokenize("The pricing of a plan")).toEqual(["pricing", "plan"]);
  });

  it("tokenizes Arabic text as well", () => {
    expect(tokenize("من في تسعير")).toEqual(["تسعير"]);
  });

  it("returns nothing for an empty text", () => {
    expect(tokenize("")).toEqual([]);
  });

  it("scores a row by the intent tokens it contains", () => {
    const row = contextRow("m-1", "Pricing survey for the enterprise tier", 1);
    expect(scoreContextRow(row, ["pricing", "enterprise"])).toBe(2);
    expect(scoreContextRow(row, ["refund"])).toBe(0);
  });

  it("scores nothing when the intent carries no token", () => {
    const row = contextRow("m-1", "Pricing survey", 1);
    expect(scoreContextRow(row, [])).toBe(0);
  });

  it("ranks the matching row first and keeps the limit", () => {
    const rows = [
      contextRow("old", "an unrelated note", 30),
      contextRow("match", "pricing survey for the enterprise tier", 5),
      contextRow("recent", "another unrelated note", 1),
    ];
    const selected = selectSessionContextRows(rows, "pricing enterprise", 2);
    expect(selected.map((row) => row.id)).toEqual(["match", "recent"]);
  });

  it("falls back to recency when nothing matches", () => {
    const rows = [
      contextRow("older", "a", 10),
      contextRow("newer", "b", 1),
    ];
    const selected = selectSessionContextRows(rows, "unrelated-intent", 2);
    expect(selected.map((row) => row.id)).toEqual(["newer", "older"]);
  });

  it("returns nothing for a limit of zero", () => {
    expect(
      selectSessionContextRows([contextRow("m-1", "a", 1)], "a", 0)
    ).toEqual([]);
  });

  it("defaults to the maximum number of points", () => {
    const rows = Array.from({ length: 30 }, (_, index) =>
      contextRow(`m-${index}`, `note ${index}`, index)
    );
    expect(selectSessionContextRows(rows, "note").length).toBe(
      MAX_SESSION_CONTEXT_POINTS
    );
  });

  it("projects the selected rows onto the pack-facing context points", () => {
    const points = toContextPoints([
      contextRow("m-1", "we chose the enterprise tier", 1, "decision", "high"),
      contextRow("m-2", "unknown memory type", 2, "something-else", "weird"),
    ]);
    expect(points).toHaveLength(2);
    expect(points[0].type).toBe("decision");
    expect(points[0].priority).toBe("high");
    expect(points[0].createdAt).toBe(daysAgo(1));
    // An unknown memory type falls back instead of being dropped.
    expect(points[1].type).toBe("context");
    expect(points[1].priority).toBe("medium");
  });
});

describe("response pacing (Req 5.3)", () => {
  it("buckets the responses per day, oldest first, today last", () => {
    const buckets = bucketResponsesPerDay(
      [NOW, daysAgo(1), daysAgo(1), daysAgo(3)],
      NOW,
      14
    );
    expect(buckets).toHaveLength(14);
    expect(buckets[13]).toBe(1);
    expect(buckets[12]).toBe(2);
    expect(buckets[10]).toBe(1);
  });

  it("ignores unparsable, future and out-of-window timestamps", () => {
    const buckets = bucketResponsesPerDay(
      ["not-a-date", daysAgo(-2), daysAgo(40)],
      NOW,
      14
    );
    expect(buckets.reduce((sum, value) => sum + value, 0)).toBe(0);
  });

  it("returns no ratio for a window that is too short", () => {
    expect(responsePaceRatio([1, 1, 1])).toBeNull();
  });

  it("returns no ratio when the first half holds too few responses", () => {
    expect(responsePaceRatio([1, 1, 0, 0])).toBeNull();
  });

  it("compares the second half of the window with the first half", () => {
    expect(responsePaceRatio([4, 4, 1, 1])).toBeCloseTo(0.25);
    expect(responsePaceRatio([4, 4, 4, 4])).toBeCloseTo(1);
  });
});

describe("proactive insight detection (Req 5.3, 5.4)", () => {
  it("detects a response drop of an active survey", () => {
    const insight = detectResponseDrop(
      survey({ responsesPerDay: [4, 4, 0, 0] }),
      NOW
    );
    expect(insight).not.toBeNull();
    expect(insight?.kind).toBe("experiment_response_drop");
    expect(insight?.labelKey).toBe("insights.responseDrop");
    expect(insight?.subjectId).toBe("survey-1");
  });

  it("raises the priority when the survey is far below its target", () => {
    const insight = detectResponseDrop(
      survey({ responsesPerDay: [4, 4, 0, 0], targetSampleSize: 20 }),
      NOW
    );
    expect(insight?.priority).toBe("high");
  });

  it("keeps the priority at medium when there is no target", () => {
    const insight = detectResponseDrop(
      survey({ responsesPerDay: [4, 4, 0, 0], targetSampleSize: null }),
      NOW
    );
    expect(insight?.priority).toBe("medium");
  });

  it("ignores a survey that is not running", () => {
    expect(
      detectResponseDrop(
        survey({ status: "closed", responsesPerDay: [4, 4, 0, 0] }),
        NOW
      )
    ).toBeNull();
  });

  it("ignores a survey that collected too little to judge a drop", () => {
    expect(
      detectResponseDrop(
        survey({ responseCount: RESPONSE_MIN_SAMPLE - 1 }),
        NOW
      )
    ).toBeNull();
  });

  it("ignores a survey whose pace did not drop", () => {
    expect(
      detectResponseDrop(survey({ responsesPerDay: [4, 4, 4, 4] }), NOW)
    ).toBeNull();
  });

  it("detects a survey that stopped receiving answers", () => {
    const insight = detectStalledSurvey(
      survey({ responsesPerDay: new Array(14).fill(0), createdAt: daysAgo(20) }),
      NOW
    );
    expect(insight?.kind).toBe("experiment_stalled");
    expect(insight?.labelKey).toBe("insights.stalled");
    expect(insight?.priority).toBe("medium");
  });

  it("does not call a young survey stalled", () => {
    expect(
      detectStalledSurvey(
        survey({ responsesPerDay: new Array(14).fill(0), createdAt: daysAgo(2) }),
        NOW
      )
    ).toBeNull();
  });

  it("does not call a survey with no response at all stalled", () => {
    expect(
      detectStalledSurvey(
        survey({
          responseCount: 0,
          responsesPerDay: new Array(14).fill(0),
          createdAt: daysAgo(20),
        }),
        NOW
      )
    ).toBeNull();
  });

  it("reports a falsified assumption, high only for a risky one", () => {
    expect(
      detectFalsifiedAssumption(
        assumption({ status: "invalidated", riskLevel: "critical" }),
        NOW
      )?.priority
    ).toBe("high");
    expect(
      detectFalsifiedAssumption(
        assumption({ status: "invalidated", riskLevel: "medium" }),
        NOW
      )?.priority
    ).toBe("medium");
  });

  it("ignores an assumption that was not falsified", () => {
    expect(
      detectFalsifiedAssumption(assumption({ status: "validated" }), NOW)
    ).toBeNull();
  });

  it("reports one insight per subject, the drop winning over the stall", () => {
    const insights = detectProactiveInsights(
      {
        workspaceId: "ws-1",
        surveys: [
          survey({
            responsesPerDay: [4, 4, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
            createdAt: daysAgo(20),
          }),
        ],
        experiments: [],
        assumptions: [],
      },
      NOW
    );
    expect(insights).toHaveLength(1);
    expect(insights[0].kind).toBe("experiment_response_drop");
  });

  it("sorts the high-priority insights first", () => {
    const insights = detectProactiveInsights(
      {
        workspaceId: "ws-1",
        surveys: [],
        experiments: [],
        assumptions: [
          assumption({ id: "a-1", status: "invalidated", riskLevel: "low" }),
          assumption({ id: "a-2", status: "invalidated", riskLevel: "critical" }),
        ],
      },
      NOW
    );
    expect(insights.map((insight) => insight.subjectId)).toEqual(["a-2", "a-1"]);
  });

  it("marks the kinds that interrupt the user", () => {
    expect(HIGH_PRIORITY_INSIGHT_KINDS).toContain("experiment_response_drop");
    expect(HIGH_PRIORITY_INSIGHT_KINDS).toContain("assumption_falsified");
    expect(HIGH_PRIORITY_INSIGHT_KINDS).not.toContain("experiment_stalled");
  });

  it("keys an insight by its kind and subject", () => {
    expect(
      insightRefKey({
        kind: "experiment_response_drop",
        subjectId: "survey-1",
      })
    ).toBe("experiment_response_drop:survey-1");
  });
});

describe("weekly summary (Req 5.6)", () => {
  it("separates what was accomplished from what is still pending", () => {
    const summary = buildWeeklySummary({
      workspaceId: "ws-1",
      rangeStart: daysAgo(7),
      rangeEnd: NOW,
      assumptions: [
        assumption({ id: "a-1", status: "validated" }),
        assumption({ id: "a-2", status: "testing" }),
      ],
      experiments: [
        experiment({ id: "e-1", status: "completed" }),
        experiment({ id: "e-2", status: "running" }),
      ],
      surveys: [survey({ id: "s-1", experimentId: "e-2" })],
      decisions: [
        {
          id: "d-1",
          workspaceId: "ws-1",
          content: "we chose the enterprise tier",
          createdAt: daysAgo(2),
        },
      ],
    });

    expect(summary.accomplished.map((entry) => entry.labelKey)).toEqual([
      "summary.assumptionValidated",
      "summary.experimentCompleted",
      "summary.decision",
    ]);
    expect(summary.pending.map((entry) => entry.labelKey)).toEqual([
      "summary.assumptionOpen",
      "summary.experimentOpen",
    ]);
  });

  it("leaves a decision of another week out of the summary", () => {
    const summary = buildWeeklySummary({
      workspaceId: "ws-1",
      rangeStart: daysAgo(7),
      rangeEnd: NOW,
      assumptions: [],
      experiments: [],
      surveys: [],
      decisions: [
        {
          id: "d-1",
          workspaceId: "ws-1",
          content: "an old decision",
          createdAt: daysAgo(40),
        },
      ],
    });
    expect(summary.accomplished).toHaveLength(0);
  });

  it("counts the responses of the survey of an open experiment", () => {
    const summary = buildWeeklySummary({
      workspaceId: "ws-1",
      rangeStart: daysAgo(7),
      rangeEnd: NOW,
      assumptions: [],
      experiments: [experiment({ id: "e-2", status: "running" })],
      surveys: [
        survey({ id: "s-1", experimentId: "e-2", responseCount: 5 }),
      ],
      decisions: [],
    });
    const open = summary.pending.find(
      (entry) => entry.labelKey === "summary.experimentOpen"
    );
    expect(open?.facts.responses).toBe(5);
  });

  it("recommends the revision of a falsified assumption first", () => {
    const summary = buildWeeklySummary({
      workspaceId: "ws-1",
      rangeStart: daysAgo(7),
      rangeEnd: NOW,
      assumptions: [assumption({ status: "invalidated" })],
      experiments: [experiment({ status: "running" })],
      surveys: [],
      decisions: [],
    });
    expect(summary.recommendation.labelKey).toBe("summary.recommendRevise");
  });

  it("recommends the responses of an open experiment next", () => {
    const summary = buildWeeklySummary({
      workspaceId: "ws-1",
      rangeStart: daysAgo(7),
      rangeEnd: NOW,
      assumptions: [],
      experiments: [experiment({ status: "running" })],
      surveys: [],
      decisions: [],
    });
    expect(summary.recommendation.labelKey).toBe(
      "summary.recommendCollectResponses"
    );
  });

  it("recommends testing an open assumption when nothing else is open", () => {
    const summary = buildWeeklySummary({
      workspaceId: "ws-1",
      rangeStart: daysAgo(7),
      rangeEnd: NOW,
      assumptions: [assumption({ status: "untested" })],
      experiments: [],
      surveys: [],
      decisions: [],
    });
    expect(summary.recommendation.labelKey).toBe(
      "summary.recommendTestAssumption"
    );
  });

  it("keeps the momentum when the week brought progress", () => {
    expect(
      recommendNextStep(
        [],
        [{ labelKey: "summary.decision", subjectId: "d-1", facts: {} }]
      ).labelKey
    ).toBe("summary.recommendKeepMomentum");
  });

  it("recommends starting an experiment on an empty week", () => {
    expect(recommendNextStep([], []).labelKey).toBe(
      "summary.recommendStartExperiment"
    );
  });

  it("renders the summary as prose", () => {
    const summary = buildWeeklySummary({
      workspaceId: "ws-1",
      rangeStart: daysAgo(7),
      rangeEnd: NOW,
      assumptions: [assumption({ status: "validated" })],
      experiments: [],
      surveys: [],
      decisions: [],
    });
    expect(summary.prose).toContain("Weekly summary");
    // The prose carries the readable label, not the raw machine key — the
    // key is what the client translates.
    expect(summary.prose).toContain("Assumption validated");
    expect(summary.prose).not.toContain("summary.assumptionValidated");
    expect(summary.prose).toContain("Next recommendation");
  });
});
