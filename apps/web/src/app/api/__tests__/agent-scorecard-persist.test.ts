import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import type { Decision, InvestorScorecard } from "@/lib/types";
import { buildDecisionInsert } from "@/lib/skills-helpers";

function makeDecision(over: Partial<Decision> = {}): Decision {
  return {
    id: "d1111111-1111-4111-8111-111111111111",
    startup_id: "s1111111-1111-4111-8111-111111111111",
    verdict: "go",
    confidence: "high",
    rationale: "evidence supports go",
    evidence_ids: ["e1"],
    created_at: "2026-10-10T00:00:00.000Z",
    ...over,
  };
}

function makeScorecard(): InvestorScorecard {
  return {
    signals: [{ key: "team", score_1_10: 8, note: "strong" }],
    overall_1_10: 8,
    verdict_fit: "fundable",
    top_gaps: ["traction"],
  };
}

describe("agent scorecard persist (Task 2)", () => {
  it("insert row carries the scorecard payload when computed", () => {
    const scorecard = makeScorecard();
    const row = buildDecisionInsert(makeDecision(), scorecard, "ws-1");
    expect(row.scorecard).toEqual(scorecard);
  });

  it("insert row carries null when the scorecard was skipped or failed", () => {
    // stop/test_more verdicts skip the skill; provider failure fail-softs to
    // null (route.ts investor-readiness catch) — both reach the insert as null.
    expect(buildDecisionInsert(makeDecision({ verdict: "stop" }), null, "ws-1").scorecard).toBeNull();
    expect(buildDecisionInsert(makeDecision({ verdict: "test_more" }), null, "ws-1").scorecard).toBeNull();
    expect(buildDecisionInsert(makeDecision(), undefined as unknown as null, "ws-1").scorecard).toBeNull();
  });

  it("builder never throws on missing optionals (persist path stays best-effort)", () => {
    const bare = makeDecision({ sample_size: undefined, response_rate: undefined, next_experiment: undefined });
    expect(() => buildDecisionInsert(bare, null, null)).not.toThrow();
    const row = buildDecisionInsert(bare, null, null);
    expect(row.sample_size).toBeNull();
    expect(row.next_experiment).toBeNull();
    expect(row.workspace_id).toBeNull();
  });

  it("persist block stays best-effort: failure → trace, stream continues", () => {
    const src = fs.readFileSync(path.resolve(process.cwd(), "src/app/api/agent/route.ts"), "utf8");
    // The decisions insert site passes the scorecard through.
    expect(src).toMatch(/from\("decisions"\)\.insert\(\s*buildDecisionInsert\(decision,\s*investorScorecard/);
    // DB failure is traced (persist_failed / persist_warning), never rethrown:
    // the persist catch records the failure and execution falls through to
    // the spend ledger + done frame below.
    expect(src).toMatch(/persist_failed/);
    expect(src).toMatch(/persist_warning/);
    const persistIdx = src.indexOf("── Persist (best-effort");
    const catchIdx = src.indexOf("} catch (dbErr)", persistIdx);
    const ledgerIdx = src.indexOf("recordSpendAsync(budgetKey", catchIdx);
    expect(persistIdx).toBeGreaterThan(-1);
    expect(catchIdx).toBeGreaterThan(persistIdx);
    expect(ledgerIdx).toBeGreaterThan(catchIdx);
    const catchBody = src.slice(catchIdx, src.indexOf("}", src.indexOf("persist_failed")));
    expect(catchBody).not.toMatch(/throw/);
  });
});
