import { describe, test, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

// ── Task 4 (TDD RED): GET /api/reports/[startupId]/export?format=csv ────────
// Gate mirrors history/route.ts:66-78 (auth → memberships → workspace .in());
// foreign-or-missing → 404 (never 403). CSV: BOM first, stable English
// headers (section,item,field,value), localized values (history-page
// precedent: formatNumber-style numbers, ar-EG-u-nu-latn/en-US dates),
// scorecard block = latest decision WITH non-null scorecard (omitted when
// null everywhere), run stats never leak.
vi.mock("@/lib/supabase/server", () => ({
  createServerSupabaseClient: vi.fn(),
}));

import { createServerSupabaseClient } from "@/lib/supabase/server";
import { GET as exportGET } from "@/app/api/reports/[startupId]/export/route";
import { GET as historyGET } from "@/app/api/history/route";

const mockedClient = vi.mocked(createServerSupabaseClient);

const STARTUP_ID = "11111111-1111-4111-8111-111111111111";

type Row = Record<string, unknown>;

interface MockState {
  user: { id: string } | null;
  members: Row[];
  startupRow: Row | null;
}

const state: MockState = { user: null, members: [], startupRow: null };
const calls: { table: string; op: string; args: unknown[] }[] = [];

function mockSupabase() {
  let currentTable = "";
  const builder: Record<string, unknown> = {};
  const chain = () => builder;
  for (const op of ["select", "eq", "in", "or", "gte", "lte", "order", "range", "limit"]) {
    builder[op] = (...args: unknown[]) => {
      calls.push({ table: currentTable, op, args });
      return chain();
    };
  }
  builder.maybeSingle = async () => ({ data: state.startupRow, error: null });
  // Thenable so `await query` resolves like a PostgREST filter builder.
  builder.then = (resolve: (v: unknown) => void) =>
    resolve({
      data: currentTable === "workspace_members" ? state.members : [],
      error: null,
    });
  mockedClient.mockResolvedValue({
    auth: { getUser: async () => ({ data: { user: state.user } }) },
    from: (table: string) => {
      currentTable = table;
      return builder;
    },
  } as unknown as Awaited<ReturnType<typeof createServerSupabaseClient>>);
}

function authedStartup() {
  state.user = { id: "user-1" };
  state.members = [{ workspace_id: "w1" }];
  state.startupRow = {
    id: STARTUP_ID,
    name: "Acme",
    domain: "acme.test",
    stage: "idea",
    created_at: "2026-03-15T10:00:00.000Z",
    decisions: [
      {
        id: "d-new",
        verdict: "iterate",
        confidence: "medium",
        rationale: "Need more data",
        next_experiment: "Survey users",
        evidence_ids: [],
        sample_size: 1200,
        created_at: "2026-03-20T10:00:00.000Z",
        scorecard: null,
      },
      {
        id: "d-old",
        verdict: "go",
        confidence: "high",
        rationale: "Strong signal",
        next_experiment: null,
        evidence_ids: [],
        sample_size: 2500,
        created_at: "2026-03-10T10:00:00.000Z",
        scorecard: {
          signals: [{ key: "team", score_1_10: 8, note: "Great team" }],
          overall_1_10: 8,
          verdict_fit: "fundable",
          top_gaps: ["Traction, thin"],
        },
      },
    ],
    assumptions: [
      {
        id: "a1",
        statement: "Teams pay, for insights",
        category: "value",
        risk_level: "critical",
        status: "validated",
        reasoning: "Interviews agree",
        created_at: "2026-03-12T00:00:00.000Z",
      },
    ],
    evidence: [
      {
        id: "e1",
        assumption_id: "a1",
        evidence_type: "survey",
        source_type: "primary",
        source_url: "https://example.com/r",
        claim: "Users love it, truly\nnew line here",
        strength: "strong",
        sample_size: 1500,
        collected_at: "2026-03-13T00:00:00.000Z",
        grounding_status: "grounded",
        quarantined_at: null,
      },
      {
        id: "e2",
        assumption_id: "a1",
        evidence_type: "interview",
        source_type: "primary",
        source_url: null,
        claim: "المستخدمون يحبون المنتج، حقًا",
        strength: "medium",
        sample_size: 25,
        collected_at: "2026-03-14T00:00:00.000Z",
        grounding_status: "grounded",
        quarantined_at: null,
      },
    ],
    experiments: [
      {
        id: "x1",
        type: "survey",
        status: "done",
        design: { title: "Pricing survey" },
        created_at: "2026-03-14T00:00:00.000Z",
      },
    ],
  };
}

function exportReq(query: string, headers?: Record<string, string>) {
  return new NextRequest(`http://x/api/reports/${STARTUP_ID}/export${query}`, {
    headers,
  });
}

const params = { params: Promise.resolve({ startupId: STARTUP_ID }) };

beforeEach(() => {
  vi.clearAllMocks();
  calls.length = 0;
  state.user = null;
  state.members = [];
  state.startupRow = null;
  mockSupabase();
});

describe("reports export gate", () => {
  test("no session → 401", async () => {
    const res = await exportGET(exportReq("?format=csv"), params);
    expect(res.status).toBe(401);
  });

  test("bad format → 400", async () => {
    authedStartup();
    const res = await exportGET(exportReq("?format=json"), params);
    expect(res.status).toBe(400);
  });

  test("missing format → 400", async () => {
    authedStartup();
    const res = await exportGET(exportReq(""), params);
    expect(res.status).toBe(400);
  });

  test("invalid startupId → 400", async () => {
    authedStartup();
    const bad = new NextRequest("http://x/api/reports/not-a-uuid/export?format=csv");
    const res = await exportGET(bad, { params: Promise.resolve({ startupId: "not-a-uuid" }) });
    expect(res.status).toBe(400);
  });

  test("stranger's startup → 404 (never 403)", async () => {
    state.user = { id: "user-1" };
    state.members = [{ workspace_id: "w1" }];
    state.startupRow = null;
    const res = await exportGET(exportReq("?format=csv"), params);
    expect(res.status).toBe(404);
    expect(res.status).not.toBe(403);
  });

  test("no memberships → 404", async () => {
    state.user = { id: "user-1" };
    state.members = [];
    state.startupRow = null;
    const res = await exportGET(exportReq("?format=csv"), params);
    expect(res.status).toBe(404);
  });
});

describe("reports export CSV shape (en)", () => {
  test("BOM first, headers, filename, quoting incl. Arabic", async () => {
    authedStartup();
    const res = await exportGET(exportReq("?format=csv"), params);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/csv");
    expect(res.headers.get("content-disposition")).toBe(
      `attachment; filename=report-${STARTUP_ID.slice(0, 8)}.csv`,
    );
    const buf = Buffer.from(await res.arrayBuffer());
    // BOM bytes first on the wire (UTF-8 encoding of U+FEFF — what Excel needs).
    expect([buf[0], buf[1], buf[2]]).toEqual([0xef, 0xbb, 0xbf]);
    const body = buf.toString("utf-8");
    const lines = body.replace(/^\uFEFF/, "").split("\n");
    // Stable English header row.
    expect(lines[0]).toBe("section,item,field,value");
    // Quoting: claim with comma+newline is RFC-4180 quoted on one logical row.
    expect(body).toContain('"Users love it, truly\nnew line here"');
    // Comma inside a cell is quoted too.
    expect(body).toContain('"Teams pay, for insights"');
    // Arabic survives byte-identical.
    expect(body).toContain("المستخدمون يحبون المنتج، حقًا");
    // Source URLs travel with evidence rows.
    expect(body).toContain("https://example.com/r");
    // Localized en values: date + formatNumber-style number.
    expect(body).toContain("3/15/2026");
    expect(body).toContain("1,500");
  });

  test("scorecard block uses latest NON-NULL scorecard with its date label", async () => {
    authedStartup();
    const res = await exportGET(exportReq("?format=csv"), params);
    const body = await res.text();
    // Newest decision (d-new) has null scorecard → block is labeled d-old.
    expect(body).toContain("scorecard,d-old,decision_date,3/10/2026");
    expect(body).toContain("scorecard,d-old,overall,8");
    expect(body).toContain("scorecard,d-old,verdict_fit,fundable");
    expect(body).toContain("scorecard,d-old,signal:team,8");
    expect(body).not.toContain("scorecard,d-new,");
  });

  test("scorecard block omitted when null everywhere", async () => {
    authedStartup();
    const row = state.startupRow as Row;
    row.decisions = (row.decisions as Row[]).map((d) => ({ ...d, scorecard: null }));
    const res = await exportGET(exportReq("?format=csv"), params);
    const body = await res.text();
    expect(body).not.toContain("\nscorecard,");
    expect(body.trimEnd()).not.toMatch(/,scorecard,/);
  });

  test("run stats never leak into the CSV", async () => {
    authedStartup();
    const res = await exportGET(exportReq("?format=csv"), params);
    const body = (await res.text()).toLowerCase();
    for (const token of ["tool_calls", "verifier_approved", "verifier", "cost_usd", "trace_events", "trace"]) {
      expect(body).not.toContain(token);
    }
    // Grounding summary counts only.
    expect(body).toContain("footer,grounding,total,2");
  });
});

describe("reports export localization (ar)", () => {
  test("NEXT_LOCALE=ar localizes dates, headers stay English", async () => {
    authedStartup();
    const res = await exportGET(exportReq("?format=csv", { cookie: "NEXT_LOCALE=ar" }), params);
    expect(res.status).toBe(200);
    const body = await res.text();
    const arDate = new Date("2026-03-15T10:00:00.000Z").toLocaleDateString("ar-EG-u-nu-latn");
    expect(body).toContain(arDate);
    expect(body).not.toContain("3/15/2026");
    // Headers stay stable English even in ar.
    expect(body.replace(/^\uFEFF/, "").split("\n")[0]).toBe("section,item,field,value");
    // Arabic claim still intact.
    expect(body).toContain("المستخدمون يحبون المنتج، حقًا");
  });
});

describe("history detail/list selects (scorecard)", () => {
  test("detail-mode select gains scorecard", async () => {
    authedStartup();
    const res = await historyGET(
      new NextRequest(`http://x/api/history?startup_id=${STARTUP_ID}`),
    );
    expect(res.status).toBe(200);
    const selects = calls.filter((c) => c.table === "startups" && c.op === "select");
    expect(selects.length).toBeGreaterThan(0);
    expect(selects.some((c) => String(c.args[0]).includes("scorecard"))).toBe(true);
  });

  test("list-mode select stays without scorecard (payload must not grow)", async () => {
    state.user = { id: "user-1" };
    state.members = [{ workspace_id: "w1" }];
    await historyGET(new NextRequest("http://x/api/history?page=1&limit=5"));
    const selects = calls.filter((c) => c.table === "startups" && c.op === "select");
    expect(selects.length).toBeGreaterThan(0);
    for (const c of selects) {
      expect(String(c.args[0])).not.toContain("scorecard");
    }
  });
});
