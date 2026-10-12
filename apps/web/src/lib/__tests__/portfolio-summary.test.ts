// Task 3 Fix1 (I1): pins getPortfolioSummary total/truncated semantics.
// Over-limit fixture: 55 matched startups, LIMIT 50 page → total=55,
// returned=50, truncated=true (reachable only via the separate count query).
import { describe, test, expect } from "vitest";
import { getPortfolioSummary } from "../../../../../packages/tools/reporting.ts";
import type { GuardDb, GuardQuery } from "../../../../../packages/tools/tool-guard.ts";

const TOTAL_MATCHED = 55;
const PAGE_SIZE = 50;

function chainFor(table: string): GuardQuery {
  let columns = "";
  let limited = false;
  const chain: GuardQuery = {
    select(c?: string): GuardQuery {
      columns = c ?? "";
      return chain;
    },
    eq(): GuardQuery {
      return chain;
    },
    in(): GuardQuery {
      return chain;
    },
    order(): GuardQuery {
      return chain;
    },
    limit(): GuardQuery {
      limited = true;
      return chain;
    },
    maybeSingle(): Promise<{ data: unknown; error: unknown }> {
      return Promise.resolve({ data: null, error: null });
    },
    single(): Promise<{ data: unknown; error: unknown }> {
      return Promise.resolve({ data: null, error: null });
    },
    all(): Promise<{ data: unknown; error: unknown }> {
      if (table === "workspace_members") {
        return Promise.resolve({ data: [{ workspace_id: "w-1" }], error: null });
      }
      if (table === "startups") {
        if (limited) {
          const rows: Record<string, unknown>[] = [];
          for (let i = 0; i < PAGE_SIZE; i += 1) {
            rows.push({ id: `s-${i}`, name: `Startup ${i}`, stage: "mvp" });
          }
          return Promise.resolve({ data: rows, error: null });
        }
        // Unbounded count query (select id, no limit): all matched startups.
        const rows: Record<string, unknown>[] = [];
        for (let i = 0; i < TOTAL_MATCHED; i += 1) {
          rows.push({ id: `s-${i}` });
        }
        void columns;
        return Promise.resolve({ data: rows, error: null });
      }
      return Promise.resolve({ data: [], error: null });
    },
    insert(): GuardQuery {
      return chain;
    },
  };
  return chain;
}

const db: GuardDb = {
  rpc: () => Promise.resolve({ data: null, error: null }),
  from: (table: string) => chainFor(table),
};

describe("getPortfolioSummary total/truncated (Fix1 I1)", () => {
  test("over-limit total counts beyond LIMIT 50 and truncated=true", async () => {
    const res = await getPortfolioSummary(db, "u-1");
    expect(res.total).toBe(TOTAL_MATCHED);
    expect(res.returned).toBe(PAGE_SIZE);
    expect(res.truncated).toBe(true);
    expect(res.table.rows.length).toBe(PAGE_SIZE);
  });
});

describe("getPortfolioSummary truncated semantics (Task B GW4 pin)", () => {
  // GW4: truncated = returned < total ONLY (the dead row-cap clause is gone).
  function dbWithMatched(matched: number): GuardDb {
    const chainFor = (table: string): GuardQuery => {
      let limited = false;
      const chain: GuardQuery = {
        select(): GuardQuery {
          return chain;
        },
        eq(): GuardQuery {
          return chain;
        },
        in(): GuardQuery {
          return chain;
        },
        order(): GuardQuery {
          return chain;
        },
        limit(): GuardQuery {
          limited = true;
          return chain;
        },
        maybeSingle(): Promise<{ data: unknown; error: unknown }> {
          return Promise.resolve({ data: null, error: null });
        },
        single(): Promise<{ data: unknown; error: unknown }> {
          return Promise.resolve({ data: null, error: null });
        },
        all(): Promise<{ data: unknown; error: unknown }> {
          if (table === "workspace_members") {
            return Promise.resolve({ data: [{ workspace_id: "w-1" }], error: null });
          }
          if (table === "startups") {
            const rows: Record<string, unknown>[] = [];
            const n = limited ? Math.min(matched, PAGE_SIZE) : matched;
            for (let i = 0; i < n; i += 1) {
              rows.push(
                limited
                  ? { id: `s-${i}`, name: `Startup ${i}`, stage: "mvp" }
                  : { id: `s-${i}` }
              );
            }
            return Promise.resolve({ data: rows, error: null });
          }
          return Promise.resolve({ data: [], error: null });
        },
        insert(): GuardQuery {
          return chain;
        },
      };
      return chain;
    };
    return {
      rpc: () => Promise.resolve({ data: null, error: null }),
      from: (table: string) => chainFor(table),
    };
  }

  test("under-limit: returned==total → truncated=false", async () => {
    const res = await getPortfolioSummary(dbWithMatched(3), "u-1");
    expect(res.total).toBe(3);
    expect(res.returned).toBe(3);
    expect(res.truncated).toBe(false);
    expect(res.truncated).toBe(res.returned < res.total);
  });

  test("over-limit: returned<total → truncated=true", async () => {
    const res = await getPortfolioSummary(dbWithMatched(55), "u-1");
    expect(res.total).toBe(55);
    expect(res.returned).toBe(50);
    expect(res.truncated).toBe(true);
    expect(res.truncated).toBe(res.returned < res.total);
  });
});
