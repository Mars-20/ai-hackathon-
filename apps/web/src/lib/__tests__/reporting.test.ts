// Task 8 (tools-gateway): portfolio export + agent intake clamp.
// RED-first: pre-fix run must FAIL (portfolio route module missing +
// agent helpers not exported). Staged proof: (RED-a) portfolio import
// unresolvable; (RED-b, after the route lands) agent named-export
// collection error; then GREEN.
// Pattern mirrors reports-export.test.ts:16 (`import { GET as exportGET }`
// + local req builder); locked alias names GET_portfolioExport /
// GET_singleExport. Supabase mock mirrors reports-export.test.ts:34-58
// (op-chain builder + thenable); state extended with portfolio tables.
import { describe, test, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";
import fs from "node:fs";
import path from "node:path";

vi.mock("@/lib/supabase/server", () => ({
  createServerSupabaseClient: vi.fn(),
}));

import { createServerSupabaseClient } from "@/lib/supabase/server";
import { GET as GET_singleExport } from "@/app/api/reports/[startupId]/export/route";
import { GET as GET_portfolioExport } from "@/app/api/reports/portfolio/export/route";
import {
  AGENT_STAGE_GATEWAY_TOOLS,
  agentFamilyBreach,
  agentFamilyFallbackCost,
  assertAgentFamilyBudget,
  clampExperimentStatusToDraft,
  findLastValidationHash,
  hashValidationInput,
  shouldRevalidateIntake,
} from "@/lib/agent/family-ledger";
import {
  AGENT_FAMILY_BUDGET_USD,
  agentFamilyBudgetMessage,
  createAgentFamilyLedger,
  projectFamilyTotal,
} from "../../../../../packages/tools/tool-guard.ts";
import {
  createExperiment as gatewayCreateExperiment,
  runValidation as gatewayRunValidation,
} from "../../../../../packages/tools/plans.ts";
import { COST_TABLE } from "@/lib/cost";
import type { TraceEvent } from "@/lib/types";

const mockedClient = vi.mocked(createServerSupabaseClient);

type Row = Record<string, unknown>;

interface MockState {
  user: { id: string } | null;
  members: Row[];
  startups: Row[];
  children: Record<string, Row[]>;
}

const state: MockState = { user: null, members: [], startups: [], children: {} };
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
  builder.maybeSingle = async () => ({ data: null, error: null });
  // Thenable so `await query` resolves like a PostgREST filter builder.
  builder.then = (resolve: (v: unknown) => void) =>
    resolve({
      data:
        currentTable === "workspace_members"
          ? state.members
          : currentTable === "startups"
            ? state.startups
            : (state.children[currentTable] ?? []),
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

function authedWithStartups(startups: Row[], children: Record<string, Row[]> = {}) {
  state.user = { id: "user-1" };
  state.members = [{ workspace_id: "w1" }];
  state.startups = startups;
  state.children = children;
}

function portfolioReq(query: string, headers?: Record<string, string>) {
  return new NextRequest(`http://x/api/reports/portfolio/export${query}`, { headers });
}

const STARTUP_A = "11111111-1111-4111-8111-111111111111";
const STARTUP_B = "22222222-2222-4222-8222-222222222222";

function startupRow(id: string, name: string): Row {
  return {
    id,
    name,
    domain: "example.test",
    stage: "idea",
    workspace_id: "w1",
    created_at: "2026-03-15T10:00:00.000Z",
    updated_at: "2026-03-15T10:00:00.000Z",
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  calls.length = 0;
  state.user = null;
  state.members = [];
  state.startups = [];
  state.children = {};
  mockSupabase();
});

describe("portfolio export gate (Task 8 RED-a)", () => {
  test("no session → 401", async () => {
    const res = await GET_portfolioExport(portfolioReq("?scope=all&format=csv"));
    expect(res.status).toBe(401);
  });

  test("wrong scope → 400", async () => {
    authedWithStartups([]);
    const res = await GET_portfolioExport(portfolioReq("?scope=everything&format=csv"));
    expect(res.status).toBe(400);
  });

  test("wrong format → 400", async () => {
    authedWithStartups([]);
    const res = await GET_portfolioExport(portfolioReq("?scope=all&format=json"));
    expect(res.status).toBe(400);
  });

  test("missing scope/format → 400", async () => {
    authedWithStartups([]);
    const res = await GET_portfolioExport(portfolioReq(""));
    expect(res.status).toBe(400);
  });

  test("no memberships → 404 (oracle parity with single export)", async () => {
    state.user = { id: "user-1" };
    state.members = [];
    state.startups = [];
    const res = await GET_portfolioExport(portfolioReq("?scope=all&format=csv"));
    expect(res.status).toBe(404);
    expect(res.status).not.toBe(403);
  });
});

describe("portfolio export CSV shape (Task 8)", () => {
  test("zero startups → 200 header-only CSV (Review Focus 2)", async () => {
    authedWithStartups([]);
    const res = await GET_portfolioExport(portfolioReq("?scope=all&format=csv"));
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/csv");
    expect(res.headers.get("content-disposition")).toBe("attachment; filename=portfolio-all.csv");
    const buf = Buffer.from(await res.arrayBuffer());
    expect([buf[0], buf[1], buf[2]]).toEqual([0xef, 0xbb, 0xbf]);
    const lines = buf.toString("utf-8").replace(/^\uFEFF/, "").split("\n");
    expect(lines[0]).toBe("section,item,field,value");
    // No per-startup sentinel blocks — header-only plus the global footer.
    expect(lines.filter((l) => l.startsWith("header,startup,name,"))).toEqual([]);
    expect(lines).toContain("footer,portfolio,startups,0");
    expect(lines.some((l) => l.startsWith("footer,report,generated_at,"))).toBe(true);
  });

  test("two startups → sentinels + FULL-UUID-namespaced rows + raw-ASCII footer", async () => {
    authedWithStartups([startupRow(STARTUP_A, "Acme"), startupRow(STARTUP_B, "Beta")], {
      decisions: [
        {
          id: "d1",
          startup_id: STARTUP_A,
          verdict: "go",
          confidence: "high",
          rationale: "Strong signal",
          next_experiment: null,
          evidence_ids: [],
          sample_size: 2500,
          created_at: "2026-03-10T00:00:00.000Z",
          scorecard: null,
        },
      ],
      assumptions: [],
      evidence: [],
      experiments: [],
    });
    const res = await GET_portfolioExport(portfolioReq("?scope=all&format=csv"));
    expect(res.status).toBe(200);
    const body = Buffer.from(await res.arrayBuffer()).toString("utf-8");
    const lines = body.replace(/^\uFEFF/, "").split("\n");
    expect(lines[0]).toBe("section,item,field,value");
    // Per-startup sentinel keeps the single-route shape (header,startup,name).
    expect(body).toContain("header,startup,name,Acme");
    expect(body).toContain("header,startup,name,Beta");
    // Section rows carry the FULL startup UUID (never first-8) in item.
    expect(body).toContain(`decision,${STARTUP_A}:d1,verdict,go`);
    // Bare child ids never appear as items — rows are startup-namespaced.
    expect(body).not.toContain("decision,d1,");
    // ONE global footer, counts summed as RAW ASCII (never locale-quoted).
    expect(body).toContain("footer,portfolio,startups,2");
    expect(body).toContain("footer,portfolio,decisions,1");
    expect(body).not.toContain("footer,truncation,truncated,true");
    expect(body).toContain("footer,report,generated_at,");
  });

  test("NEXT_LOCALE=ar localizes body, footer counts stay raw ASCII", async () => {
    authedWithStartups([startupRow(STARTUP_A, "Acme")]);
    const res = await GET_portfolioExport(portfolioReq("?scope=all&format=csv", { cookie: "NEXT_LOCALE=ar" }));
    expect(res.status).toBe(200);
    const body = await res.text();
    const arDate = new Date("2026-03-15T10:00:00.000Z").toLocaleDateString("ar-EG-u-nu-latn");
    expect(body).toContain(arDate);
    expect(body).toContain("footer,portfolio,startups,1");
  });

  test("over ROW_CAP → truncate + footer,truncation,truncated,true", async () => {
    const startups: Row[] = [];
    const decisions: Row[] = [];
    const assumptions: Row[] = [];
    const evidence: Row[] = [];
    const experiments: Row[] = [];
    for (let i = 0; i < 50; i += 1) {
      const id = `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`;
      startups.push(startupRow(id, `Startup ${i}`));
      for (let k = 0; k < 5; k += 1) {
        decisions.push({
          id: `d-${i}-${k}`,
          startup_id: id,
          verdict: "go",
          confidence: "high",
          rationale: "r",
          next_experiment: null,
          evidence_ids: [],
          sample_size: 10,
          created_at: "2026-03-10T00:00:00.000Z",
          scorecard: null,
        });
      }
      for (let k = 0; k < 10; k += 1) {
        assumptions.push({ id: `a-${i}-${k}`, startup_id: id, statement: "s", category: "value", risk_level: "high", status: "open", reasoning: "r", created_at: "2026-03-10T00:00:00.000Z" });
        evidence.push({ id: `e-${i}-${k}`, startup_id: id, assumption_id: null, evidence_type: "survey", source_type: "primary", source_url: null, claim: "c", strength: "medium", sample_size: 5, collected_at: "2026-03-10T00:00:00.000Z", grounding_status: "grounded", quarantined_at: null });
        experiments.push({ id: `x-${i}-${k}`, startup_id: id, type: "survey", status: "draft", design: { title: "t" }, created_at: "2026-03-10T00:00:00.000Z" });
      }
    }
    authedWithStartups(startups, { decisions, assumptions, evidence, experiments });
    const res = await GET_portfolioExport(portfolioReq("?scope=all&format=csv"));
    expect(res.status).toBe(200);
    const body = Buffer.from(await res.arrayBuffer()).toString("utf-8");
    expect(body).toContain("footer,truncation,truncated,true");
    // 1 header + 5000 capped data rows + 7 footer rows + trailing newline.
    expect(body.replace(/^\uFEFF/, "").split("\n").length).toBeLessThanOrEqual(1 + 5000 + 7 + 1);
  });
});

describe("single-export static-segment regression (Task 8 lock-in)", () => {
  test('startupId "portfolio" → 400 (static segment wins; never a UUID read)', async () => {
    authedWithStartups([]);
    const bad = new NextRequest("http://x/api/reports/portfolio/export?format=csv");
    const res = await GET_singleExport(bad, { params: Promise.resolve({ startupId: "portfolio" }) });
    expect(res.status).toBe(400);
  });

  test('startupId "export" → 400', async () => {
    authedWithStartups([]);
    const bad = new NextRequest("http://x/api/reports/export/export?format=csv");
    const res = await GET_singleExport(bad, { params: Promise.resolve({ startupId: "export" }) });
    expect(res.status).toBe(400);
  });
});

describe("agent family budget (Task 8 RED-b)", () => {
  const FAMILIES = ["reports", "analysis", "plans_write", "general"] as const;

  test("per-family fallback costs mirror spec §2 (reports→search, rest→gemini)", () => {
    expect(agentFamilyFallbackCost("reports")).toBe(COST_TABLE.search);
    expect(agentFamilyFallbackCost("analysis")).toBe(COST_TABLE.gemini_call);
    expect(agentFamilyFallbackCost("plans_write")).toBe(COST_TABLE.gemini_call);
    expect(agentFamilyFallbackCost("general")).toBe(COST_TABLE.gemini_call);
    expect(() => agentFamilyFallbackCost("nope")).toThrow(/unknown tool family/);
  });

  test("unmetered fallback never false-breaches any family cap", () => {
    for (const family of FAMILIES) {
      expect(agentFamilyFallbackCost(family)).toBeLessThan(AGENT_FAMILY_BUDGET_USD[family]);
    }
  });

  test("metered breach mid-run → pinned throw + deterministic card + consumed:false", () => {
    const ledger = createAgentFamilyLedger();
    // Self-calibrating over-cap shape: a full-cap ledger plus any further
    // spend must breach whatever the cap is (no hardcoded drift).
    ledger.record("analysis", AGENT_FAMILY_BUDGET_USD.analysis);
    const projected = projectFamilyTotal(ledger, "analysis", 0.004);
    expect(() => assertAgentFamilyBudget(ledger, "analysis", 0.004)).toThrow(
      agentFamilyBudgetMessage("analysis")
    );
    expect(() => assertAgentFamilyBudget(ledger, "analysis", 0.004)).toThrow(/Budget exceeded/);
    const breach = agentFamilyBreach("analysis", projected);
    expect(breach.message).toBe(agentFamilyBudgetMessage("analysis"));
    expect(breach.code).toBe("TOOL_FAMILY_BUDGET_EXCEEDED");
    expect(breach.deterministic).toBe(true);
    expect(breach.consumed).toBe(false);
    expect(breach.retryAfter).toBe(60);
    expect(breach.family).toBe("analysis");
    expect(breach.projected).toBe(projected);
    expect(breach.cap).toBe(AGENT_FAMILY_BUDGET_USD.analysis);
  });

  test("metered breach trace uses guard_blocked event_type with full payload (Task-5 guard events)", () => {
    const src = fs.readFileSync(path.resolve(process.cwd(), "src/app/api/agent/route.ts"), "utf8");
    // Exactly the five family-breach sites (intake/market/experiment/memo +
    // lead-finder AI-judge analysis-budget block in runLeadFinderSkill)
    // emit guard_blocked now that m2 widened the trace CHECK.
    const guardSites = src.match(/makeTrace\("executor", "guard_blocked", \{/g) ?? [];
    expect(guardSites.length).toBe(5);
    // No breach site still rides on verification: a verification call must
    // never carry the guard_blocked payload flag.
    expect(src).not.toMatch(/makeTrace\("executor", "verification", \{\s*guard_blocked/);
    // Scope guard: the non-breach forced-draft trace stays verification
    // (no blanket rename).
    expect(src).toMatch(/makeTrace\("executor", "verification", \{\s*status_forced_draft/);
    // Full breach payload shape, mirrored from the route call-sites: every
    // specified field stays (payload unchanged, only event_type switched).
    const ledger = createAgentFamilyLedger();
    ledger.record("analysis", 0.006);
    const projected = projectFamilyTotal(ledger, "analysis", 0.004);
    const breach = agentFamilyBreach("analysis", projected);
    const trace: TraceEvent = {
      id: "test-breach",
      actor: "executor",
      event_type: "guard_blocked",
      payload: {
        guard_blocked: true,
        code: "TOOL_FAMILY_BUDGET_EXCEEDED",
        family: "analysis",
        consumed: false,
        projected,
        cap: breach.cap,
        retryAfter: breach.retryAfter,
      },
      created_at: new Date(0).toISOString(),
    };
    expect(trace.event_type).toBe("guard_blocked");
    expect(trace.payload).toEqual({
      guard_blocked: true,
      code: breach.code,
      family: breach.family,
      consumed: breach.consumed,
      projected: breach.projected,
      cap: breach.cap,
      retryAfter: breach.retryAfter,
    });
  });

  test("within-cap call passes and records nothing by itself", () => {
    const ledger = createAgentFamilyLedger();
    expect(() => assertAgentFamilyBudget(ledger, "plans_write", 0.004)).not.toThrow();
    expect(ledger.total("plans_write")).toBe(0);
  });

  test("four stage call-sites clamp on the family ledger (source pin)", () => {
    const src = fs.readFileSync(path.resolve(process.cwd(), "src/app/api/agent/route.ts"), "utf8");
    // Pipeline-scope ledger beside the global counters + a BEFORE-call
    // clamp at each of the four stage call-sites (intake/market/
    // experiment/memo) with per-call recording after each skill.
    expect(src).toMatch(/const familyLedger = createAgentFamilyLedger\(\)/);
    expect(src.match(/assertAgentFamilyBudget\(familyLedger,/g)?.length).toBe(4);
    expect(src.match(/familyLedger\.record\(/g)?.length).toBe(4);
    // Breach path carries the deterministic card + consumed:false trace.
    expect(src).toMatch(/consumed: false/);
    expect(src).toMatch(/TOOL_FAMILY_BUDGET_EXCEEDED/);
    expect(src).toMatch(/guard_blocked/);
  });
});

describe("intake idempotency (Task 8 Review Focus 4)", () => {
  test("hash is deterministic, hex, and changes with the input", () => {
    const h1 = hashValidationInput("idea one\nuploaded");
    expect(h1).toBe(hashValidationInput("idea one\nuploaded"));
    expect(h1).toMatch(/^[0-9a-f]{8}$/);
    expect(hashValidationInput("idea two\nuploaded")).not.toBe(h1);
  });

  test("stale-validation trio: fresh → cached → re-execute on mutate", () => {
    type Trace = Array<{ payload: Record<string, unknown> }>;
    const trace: Trace = [];
    // No prior run → must re-execute (fresh), not serve cache.
    expect(findLastValidationHash(trace)).toBeNull();
    const h1 = hashValidationInput("idea one");
    expect(shouldRevalidateIntake(trace, h1)).toBe(true);
    // Record the run's hash in the trace payload (NO new column).
    trace.push({ payload: { validation_input_hash: h1 } });
    expect(findLastValidationHash(trace)).toBe(h1);
    // Same underlying data → cached, no fresh execution.
    expect(shouldRevalidateIntake(trace, h1)).toBe(false);
    // Mutated underlying data → fresh execution with a new trace row.
    const h2 = hashValidationInput("idea one + new assumption");
    expect(shouldRevalidateIntake(trace, h2)).toBe(true);
    trace.push({ payload: { validation_input_hash: h2 } });
    expect(findLastValidationHash(trace)).toBe(h2);
  });

  test("intake call-site records the hash in the trace payload (source pin)", () => {
    const src = fs.readFileSync(path.resolve(process.cwd(), "src/app/api/agent/route.ts"), "utf8");
    expect(src).toMatch(/validation_input_hash/);
    expect(src).toMatch(/shouldRevalidateIntake\(trace, validationInputHash\)/);
  });
});

describe("stage gateway map (Task 8 step 5)", () => {
  test("intake create_experiment → createExperiment fn (spec wins, Ruling R3)", () => {
    expect(AGENT_STAGE_GATEWAY_TOOLS.create_experiment).toBe(gatewayCreateExperiment);
    expect(AGENT_STAGE_GATEWAY_TOOLS.run_validation).toBe(gatewayRunValidation);
  });

  test("forced-draft clamp mirrors the gateway contract", () => {
    expect(clampExperimentStatusToDraft({ status: "approved" })).toEqual({
      status: "draft",
      requested: "approved",
      clamped: true,
    });
    expect(clampExperimentStatusToDraft({ status: "draft" })).toEqual({
      status: "draft",
      requested: "draft",
      clamped: false,
    });
  });

  test("executor clamps before persist (source pin)", () => {
    const src = fs.readFileSync(path.resolve(process.cwd(), "src/app/api/agent/route.ts"), "utf8");
    expect(src).toMatch(/status_forced_draft/);
    expect(src).toMatch(/clampExperimentStatusToDraft\(experiment\)/);
  });
});
