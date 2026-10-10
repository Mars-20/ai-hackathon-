import { describe, test, expect } from "vitest";

// ── Task 5 (TDD RED): report-page pure helpers ─────────────────────────────
// Narrowest testable seam for the founder report page: the server-component
// render itself is covered by build + manual acceptance (controller-side),
// so gate/ownership/empty-state/staleness-rule logic is unit-tested here via
// two pure helpers living in lib/ (importable by both the page and this
// test with no client/server boundary issues):
//   selectReportScorecard(decisions) — staleness rule: latest decision WITH
//     a non-null scorecard (spec §3.2); null everywhere → null.
//   shapeReportSections(detail) — latest memo decision, scored decision,
//     enum-only verdict, grounding counts from persisted rows only.
import {
  selectReportScorecard,
  shapeReportSections,
  type ReportDecision,
} from "@/lib/reports";
import type { InvestorScorecard } from "@/lib/types";

function decision(over: Partial<ReportDecision> & { id: string }): ReportDecision {
  return {
    verdict: "go",
    confidence: "high",
    rationale: null,
    next_experiment: null,
    sample_size: null,
    scorecard: null,
    created_at: "2026-03-10T10:00:00.000Z",
    ...over,
  };
}

const SCORECARD: InvestorScorecard = {
  signals: [{ key: "team", score_1_10: 8, note: "Great team" }],
  overall_1_10: 8,
  verdict_fit: "fundable",
  top_gaps: ["Traction, thin"],
};

describe("selectReportScorecard (staleness rule)", () => {
  test("picks latest non-null across mixed decisions incl. newer null", () => {
    const rows = [
      decision({ id: "d-new", created_at: "2026-03-20T10:00:00.000Z", scorecard: null }),
      decision({
        id: "d-old",
        created_at: "2026-03-10T10:00:00.000Z",
        scorecard: { ...SCORECARD, signals: [...SCORECARD.signals] },
      }),
    ];
    const picked = selectReportScorecard(rows);
    expect(picked?.id).toBe("d-old");
    expect(picked?.scorecard).not.toBeNull();
  });

  test("picks the newest when several decisions carry scorecards", () => {
    const rows = [
      decision({
        id: "d-mid",
        created_at: "2026-03-15T10:00:00.000Z",
        scorecard: { ...SCORECARD, signals: [...SCORECARD.signals] },
      }),
      decision({
        id: "d-latest",
        created_at: "2026-03-25T10:00:00.000Z",
        scorecard: { ...SCORECARD, signals: [...SCORECARD.signals] },
      }),
    ];
    expect(selectReportScorecard(rows)?.id).toBe("d-latest");
  });

  test("returns null when every scorecard is null", () => {
    const rows = [
      decision({ id: "d1", scorecard: null }),
      decision({ id: "d2", scorecard: null }),
    ];
    expect(selectReportScorecard(rows)).toBeNull();
  });

  test("returns null for empty / missing input", () => {
    expect(selectReportScorecard([])).toBeNull();
    expect(selectReportScorecard(null)).toBeNull();
    expect(selectReportScorecard(undefined)).toBeNull();
  });
});

describe("shapeReportSections", () => {
  test("empty states for no-memo (no decisions at all)", () => {
    const shaped = shapeReportSections({ decisions: [], evidence: [] });
    expect(shaped.latestDecision).toBeNull();
    expect(shaped.scoredDecision).toBeNull();
    expect(shaped.hasMemo).toBe(false);
    expect(shaped.hasScorecard).toBe(false);
    expect(shaped.verdict).toBeNull();
  });

  test("empty state for no-scorecard (decisions exist, all null)", () => {
    const shaped = shapeReportSections({
      decisions: [decision({ id: "d1", verdict: "stop" })],
      evidence: [],
    });
    expect(shaped.hasMemo).toBe(true);
    expect(shaped.hasScorecard).toBe(false);
    expect(shaped.scoredDecision).toBeNull();
    expect(shaped.latestDecision?.id).toBe("d1");
  });

  test("verdict labels come from the enum only", () => {
    expect(
      shapeReportSections({ decisions: [decision({ id: "d1", verdict: "go" })], evidence: [] })
        .verdict,
    ).toBe("go");
    expect(
      shapeReportSections({ decisions: [decision({ id: "d1", verdict: "test_more" })], evidence: [] })
        .verdict,
    ).toBe("test_more");
    // Invented labels never pass through — unknown verdicts map to null.
    expect(
      shapeReportSections({ decisions: [decision({ id: "d1", verdict: "moonshot" })], evidence: [] })
        .verdict,
    ).toBeNull();
  });

  test("grounding counts come from persisted rows only", () => {
    const shaped = shapeReportSections({
      decisions: [],
      evidence: [
        {
          id: "e1",
          evidence_type: "secondary",
          source_type: "web_search",
          source_url: "https://example.com/r",
          grounding_status: "grounded",
          quarantined_at: null,
        },
        {
          id: "e2",
          evidence_type: "secondary",
          source_type: "web_search",
          source_url: "https://example.com/q",
          grounding_status: "quarantined",
          quarantined_at: "2026-03-14T00:00:00.000Z",
        },
        {
          id: "e3",
          evidence_type: "secondary",
          source_type: null,
          source_url: null,
          grounding_status: "unverified",
          quarantined_at: null,
        },
      ],
    });
    expect(shaped.grounding.total).toBe(3);
    expect(shaped.grounding.grounded).toBe(1);
    expect(shaped.grounding.quarantined).toBe(1);
  });

  test("run stats are never selected or rendered", () => {
    const shaped = shapeReportSections({
      decisions: [decision({ id: "d1" })],
      evidence: [],
      // SSE-only junk a careless spread would carry through.
      tool_calls: 42,
      verifier_approved: true,
      cost_usd: 1.23,
      trace_events: [{ id: "t1" }],
    } as unknown as Parameters<typeof shapeReportSections>[0]);
    const body = JSON.stringify(shaped).toLowerCase();
    for (const token of ["tool_calls", "verifier_approved", "verifier", "cost_usd", "trace"]) {
      expect(body).not.toContain(token);
    }
  });
});
