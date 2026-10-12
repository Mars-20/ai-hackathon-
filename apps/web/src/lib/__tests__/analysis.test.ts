// Task 7 (tools-gateway): analysis depth + evidence partition + UTC buckets.
// RED-first: pre-fix run showed 4 failed (helpers absent, NULL-ids queried)
// + 1 passed (isMarketLine lock-in). Final form uses direct named imports
// (tool-guard.test.ts pattern).
import { describe, test, expect } from "vitest";
import {
  ANALYSIS_CONTEXT_CAP,
  bucketRowsByUtcDay,
  clampDepth,
  collectReportEvidence,
  getPortfolioStatus,
  isMarketLine,
  partitionRowsByStartup,
  truncateAnalysisContext,
  utcDayKey,
  type EvidenceRow,
} from "../../../../../packages/tools/analysis.ts";
import {
  PORTFOLIO_STARTUP_LIMIT,
  ReportToolError,
} from "../../../../../packages/tools/reporting.ts";
import type { GuardDb, GuardQuery } from "../../../../../packages/tools/tool-guard.ts";

function makeChain(allImpl: () => Promise<{ data: unknown; error: unknown }>): GuardQuery {
  const q: GuardQuery = {
    select: () => q,
    eq: () => q,
    in: () => q,
    order: () => q,
    limit: () => q,
    maybeSingle: () => Promise.resolve({ data: null, error: null }),
    single: () => Promise.resolve({ data: null, error: null }),
    all: allImpl,
    insert: () => q,
  };
  return q;
}

function makeSpyDb(): { db: GuardDb; fromTables: string[] } {
  const fromTables: string[] = [];
  const db: GuardDb = {
    rpc: () => Promise.resolve({ data: null, error: { message: "rpc unused in analysis tests" } }),
    from: (table: string) => {
      fromTables.push(table);
      return makeChain(() => {
        if (table === "workspace_members") {
          return Promise.resolve({ data: [{ workspace_id: "w-1" }], error: null });
        }
        if (table === "startups") {
          return Promise.resolve({ data: [], error: null });
        }
        if (table === "decisions") {
          return Promise.resolve({
            data: [
              {
                id: "d-seed-1",
                startup_id: "s-seed-1",
                rationale: "seeded decision",
                created_at: "2026-10-09T23:59:59Z",
              },
            ],
            error: null,
          });
        }
        return Promise.resolve({ data: [], error: null });
      });
    },
  };
  return { db, fromTables };
}

function evidenceRow(startup_id: string, id: string): EvidenceRow {
  return { startup_id, table: "decisions", id, claim: `claim ${id}` };
}

describe("analysis partition", () => {
  test("partitionRowsByStartup drops rows whose startup not in ids", () => {
    const rows = [evidenceRow("s-a", "d-1"), evidenceRow("s-b", "d-2"), evidenceRow("s-a", "d-3")];
    expect(partitionRowsByStartup(rows, ["s-a"]).map((r) => r.id)).toEqual(["d-1", "d-3"]);
  });

  test("partitionRowsByStartup with empty ids drops everything", () => {
    expect(partitionRowsByStartup([evidenceRow("s-a", "d-1")], [])).toEqual([]);
  });
});

describe("analysis depth clamp", () => {
  test("defaults quick; deep only on explicit ask within 10 ids", () => {
    expect(clampDepth({ startup_ids: ["a", "b"] }, "compare them")).toBe("quick");
    expect(clampDepth({ startup_ids: ["a", "b"], depth: "deep" }, "compare deeply")).toBe("deep");
    expect(clampDepth({ startup_ids: ["a", "b"], depth: "deep" }, "compare them")).toBe("quick");
    expect(clampDepth({ startup_ids: ["a", "b"], depth: "deep" }, "قارن بعمق")).toBe("deep");
    expect(clampDepth({ startup_ids: ["a", "b"], depth: "deep" }, "مقارنة معمقة بينهما")).toBe("deep");
  });

  test("deep with more than 10 ids clamps to quick", () => {
    const ids = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "10", "11"];
    expect(clampDepth({ startup_ids: ids, depth: "deep" }, "compare deeply")).toBe("quick");
  });
});

describe("analysis NULL-startup-ids guard (Review Focus 1)", () => {
  test("empty ids return empty without querying decisions", async () => {
    const { db, fromTables } = makeSpyDb();
    const result = await collectReportEvidence(db, "u-1", { startup_ids: [] });
    expect(result).toEqual({ rows: [], excluded_count: 0 });
    expect(fromTables).not.toContain("decisions");
    expect(fromTables).not.toContain("assumptions");
    expect(fromTables).not.toContain("evidence");
    expect(fromTables).not.toContain("experiments");
    expect(fromTables).toEqual([]);
  });
});

describe("analysis UTC buckets (Review Focus 3)", () => {
  test("seeds straddling midnight UTC land in different buckets", () => {
    const seeds = [
      { id: "d-before", created_at: "2026-10-09T23:59:59Z" },
      { id: "d-after", created_at: "2026-10-10T00:00:01Z" },
    ];
    const buckets = bucketRowsByUtcDay(seeds, (r) => r.created_at);
    expect(Object.keys(buckets).sort()).toEqual(["2026-10-09", "2026-10-10"]);
    expect(buckets["2026-10-09"]?.map((r) => r.id)).toEqual(["d-before"]);
    expect(buckets["2026-10-10"]?.map((r) => r.id)).toEqual(["d-after"]);
  });

  test("utcDayKey is DST-independent (spring-forward + fall-back midnights)", () => {
    // EU DST spring-forward 2026-03-29 and fall-back 2026-10-25: UTC math
    // must split midnight straddles regardless of local offset shifts.
    expect(utcDayKey("2026-03-29T23:59:59Z")).toBe("2026-03-29");
    expect(utcDayKey("2026-03-30T00:00:01Z")).toBe("2026-03-30");
    expect(utcDayKey("2026-10-25T23:59:59Z")).toBe("2026-10-25");
    expect(utcDayKey("2026-10-26T00:00:01Z")).toBe("2026-10-26");
    // Same UTC day across a DST jump stays one bucket.
    const same = bucketRowsByUtcDay(
      [
        { id: "a", created_at: "2026-03-29T00:30:00Z" },
        { id: "b", created_at: "2026-03-29T23:30:00Z" },
      ],
      (r) => r.created_at
    );
    expect(Object.keys(same)).toEqual(["2026-03-29"]);
  });
});

describe("analysis 60k context cap", () => {
  test("ANALYSIS_CONTEXT_CAP is exactly 60_000", () => {
    expect(ANALYSIS_CONTEXT_CAP).toBe(60_000);
  });

  test("at-cap passes through; overflow suffixes [truncated] and flags", () => {
    const atCap = truncateAnalysisContext("x".repeat(60_000));
    expect(atCap.context_truncated).toBe(false);
    expect(atCap.result_summary).toBe("x".repeat(60_000));
    const over = truncateAnalysisContext("y".repeat(60_001));
    expect(over.context_truncated).toBe(true);
    expect(over.result_summary.endsWith("[truncated]")).toBe(true);
    expect(over.result_summary.length).toBe(60_000 + "[truncated]".length);
  });
});

describe("analysis gateway lock-in", () => {
  test("isMarketLine regression assertion (green since Task 3)", () => {
    expect(isMarketLine("$50B TAM planned")).toBe(true);
    expect(isMarketLine("team velocity improved this quarter")).toBe(false);
  });
});

describe("C2 all-foreign empty-gate (Task B RED-first)", () => {
  // PostgREST semantics: .in(col, []) renders `col=in.()` → HTTP 400, which
  // surfaces to chat as a 500. The gateway must early-return the empty shape
  // instead of emitting the empty-IN child reads. This mock is faithful: any
  // .in() with an empty list resolves {error} like PostgREST.
  function makeC2Db(): {
    db: GuardDb;
    fromTables: string[];
  } {
    const fromTables: string[] = [];
    const db: GuardDb = {
      rpc: () => Promise.resolve({ data: null, error: null }),
      from: (table: string) => {
        fromTables.push(table);
        let inError: unknown = null;
        const q: GuardQuery = {
          select: () => q,
          eq: () => q,
          in: (column: string, values: unknown[]) => {
            if (values.length === 0) {
              inError = { message: `PostgREST 400: in=() on ${table}.${column}` };
            }
            return q;
          },
          order: () => q,
          limit: () => q,
          maybeSingle: () => Promise.resolve({ data: null, error: null }),
          single: () => Promise.resolve({ data: null, error: null }),
          all: () => {
            if (inError) return Promise.resolve({ data: null, error: inError });
            if (table === "workspace_members") {
              return Promise.resolve({ data: [{ workspace_id: "w-1" }], error: null });
            }
            // All requested startups are foreign: the startups read finds none.
            return Promise.resolve({ data: [], error: null });
          },
          insert: () => q,
        };
        return q;
      },
    };
    return { db, fromTables };
  }

  test("all-foreign ids return empty without IN () child reads", async () => {
    const { db, fromTables } = makeC2Db();
    const result = await collectReportEvidence(db, "u-1", {
      startup_ids: ["s-foreign-1", "s-foreign-2"],
    });
    expect(result).toEqual({ rows: [], excluded_count: 2 });
    expect(fromTables).not.toContain("decisions");
    expect(fromTables).not.toContain("assumptions");
    expect(fromTables).not.toContain("evidence");
    expect(fromTables).not.toContain("experiments");
  });
});

describe("I-limit portfolio-status cap (Task B)", () => {
  test("getPortfolioStatus caps the startups read at PORTFOLIO_STARTUP_LIMIT", async () => {
    const limits: number[] = [];
    const db: GuardDb = {
      rpc: () => Promise.resolve({ data: null, error: null }),
      from: (table: string) => {
        const q: GuardQuery = {
          select: () => q,
          eq: () => q,
          in: () => q,
          order: () => q,
          limit: (count: number) => {
            if (table === "startups") limits.push(count);
            return q;
          },
          maybeSingle: () => Promise.resolve({ data: null, error: null }),
          single: () => Promise.resolve({ data: null, error: null }),
          all: () => {
            if (table === "workspace_members") {
              return Promise.resolve({ data: [{ workspace_id: "w-1" }], error: null });
            }
            return Promise.resolve({ data: [], error: null });
          },
          insert: () => q,
        };
        return q;
      },
    };
    await getPortfolioStatus(db, "u-1");
    expect(limits).toContain(PORTFOLIO_STARTUP_LIMIT);
  });
});

describe("M1 invalid-timestamp guard (Task B RED-first)", () => {
  test("utcDayKey rejects invalid timestamps with ReportToolError (not RangeError)", () => {
    expect(() => utcDayKey("not-a-timestamp")).toThrow(ReportToolError);
  });

  test("bucketRowsByUtcDay rejects rows with invalid timestamps", () => {
    expect(() =>
      bucketRowsByUtcDay([{ ts: "garbage" }], (r) => r.ts)
    ).toThrow(ReportToolError);
  });
});
