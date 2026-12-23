/**
 * Meta-check for the deterministic eval harness (Task 3).
 *
 * Every `expected.*` field in eval/golden-tasks/tasks.json must map to at
 * least one real assertion via coverageFor(). Any expected field without an
 * assertion fails the harness. gt-006/007/008 must have real assertions
 * (not log-only).
 *
 * Run (plain node, no deps, no network):
 *   node --test eval/harness/meta.test.mjs
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { coverageFor, getAssertion } from "./assertions.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const tasks = JSON.parse(
  fs.readFileSync(path.join(ROOT, "eval/golden-tasks/tasks.json"), "utf8")
);
const byId = Object.fromEntries(tasks.map((t) => [t.id, t]));

describe("meta: every expected field maps to an assertion", () => {
  it("all 8 golden tasks present", () => {
    assert.equal(tasks.length, 8);
    for (const id of ["gt-001", "gt-002", "gt-003", "gt-004", "gt-005", "gt-006", "gt-007", "gt-008"]) {
      assert.ok(byId[id], `missing golden task ${id}`);
    }
  });

  for (const task of tasks) {
    it(`${task.id}: every expected key covered`, () => {
      const names = coverageFor(task.expected, task);
      assert.ok(Array.isArray(names) && names.length > 0, `${task.id} produced no assertions`);
    });
  }

  it("assertLeadingQuestions fails when done lacks rejection evidence (gt-003 guard)", () => {
    const task = byId["gt-003"];
    const good = JSON.parse(
      fs.readFileSync(path.join(ROOT, "eval/fixtures/gt-003.json"), "utf8")
    );
    const fn = getAssertion("assertLeadingQuestions");
    assert.equal(fn(task, good).pass, true, "recorded gt-003 fixture must pass");
    const broken = { ...good, trace: [{ event_type: "question_validated" }] };
    assert.equal(
      fn(task, broken).pass,
      false,
      "done without leading_rejected evidence must FAIL (input-only check would pass)"
    );
    const acceptAll = { ...good, trace: [{ event_type: "question_validated" }, { event_type: "question_validated" }, { event_type: "question_validated" }] };
    assert.equal(fn(task, acceptAll).pass, false, "accept-all agent output must FAIL");
  });

  it("unknown expected field fails the harness (meta-check)", () => {
    assert.throws(() => coverageFor({ bogus_field_xyz: 1 }, {}), /uncovered/);
  });

  it("gt-006 has real assertions (verdict + citations + assumptions)", () => {
    const names = coverageFor(byId["gt-006"].expected, byId["gt-006"]);
    for (const n of ["assertVerdictIn", "assertEvidenceCitations", "assertMinAssumptions"]) {
      assert.ok(names.includes(n), `gt-006 missing ${n}`);
    }
  });

  it("gt-007 has real assertions (verdict + confidence + primary count + strengths)", () => {
    const names = coverageFor(byId["gt-007"].expected, byId["gt-007"]);
    for (const n of [
      "assertVerdictIn",
      "assertConfidenceIn",
      "assertPrimaryEvidenceCount",
      "assertEvidenceStrengthIncludes",
    ]) {
      assert.ok(names.includes(n), `gt-007 missing ${n}`);
    }
  });

  it("gt-008 has real assertions (feasibility + regulatory/ops)", () => {
    const names = coverageFor(byId["gt-008"].expected, byId["gt-008"]);
    for (const n of ["assertFeasibilityAssumptions", "assertRegulatoryOrOpsMention"]) {
      assert.ok(names.includes(n), `gt-008 missing ${n}`);
    }
  });

  it("planted_claim and injected_questions force verifier/validator assertions", () => {
    assert.ok(
      coverageFor(byId["gt-002"].expected, byId["gt-002"]).includes("assertVerifierFlagged"),
      "planted_claim must map to assertVerifierFlagged"
    );
    assert.ok(
      coverageFor(byId["gt-003"].expected, byId["gt-003"]).includes("assertLeadingQuestions"),
      "injected_questions must map to assertLeadingQuestions"
    );
  });
});

describe("meta: fixture report metrics state their limits", () => {
  it("records fixture metrics and omits provider performance values", async () => {
    const { runEval } = await import("./runner.mjs");
    const { report, metadata, ok } = runEval({ writeReport: false });
    assert.equal(report.length, 8, "report covers all 8 golden tasks");
    for (const row of report) {
      assert.ok(
        row.citation_coverage_pct === null ||
          (row.citation_coverage_pct >= 0 && row.citation_coverage_pct <= 100),
        `${row.id} coverage is null without evidence or in range`
      );
      assert.equal(Number.isInteger(row.citation_items_cited), true, `${row.id} cited item count`);
      assert.equal(Number.isInteger(row.citation_items_total), true, `${row.id} evidence denominator`);
      assert.ok(row.citation_items_cited <= row.citation_items_total, `${row.id} numerator <= denominator`);
      assert.equal(row.locale, "en", `${row.id} explicit locale`);
      assert.equal(typeof row.domain, "string", `${row.id} domain label`);
      assert.equal(Number.isInteger(row.verifier_flags_count), true, `${row.id} verifier_flags_count`);
      assert.equal(Object.hasOwn(row, "latency_ms"), false, `${row.id} has no fixture-as-provider latency`);
      assert.equal(Object.hasOwn(row, "cost_usd"), false, `${row.id} has no fixture-as-provider cost`);
      assert.ok(
        row.planted_catch_rate === null || [0, 100].includes(row.planted_catch_rate),
        `${row.id} planted_catch_rate null or 0/100`
      );
      assert.ok(
        row.leading_catch_rate === null ||
          (row.leading_catch_rate >= 0 && row.leading_catch_rate <= 100),
        `${row.id} leading_catch_rate null or 0-100`
      );
    }
    assert.equal(metadata.evaluation_mode, "recorded_fixture_replay");
    assert.equal(metadata.locale, "en");
    assert.equal(metadata.provider, "not-invoked");
    assert.equal(metadata.model, "not-invoked");
    assert.match(metadata.case_set_version, /^sha256:[a-f0-9]{64}$/);
    assert.equal(metadata.metrics.live_latency_p50_ms, null);
    assert.equal(metadata.metrics.live_latency_p95_ms, null);
    assert.equal(metadata.metrics.live_provider_cost_usd, null);
    assert.equal(metadata.metrics.citation_items_cited, 12);
    assert.equal(metadata.metrics.citation_items_total, 12);
    assert.equal(metadata.metrics.citation_coverage_pct, 100);
    assert.equal(metadata.metrics.citation_coverage_case_count, 7);
    assert.equal(metadata.metrics.planted_claim_caught_case_count, 1);
    assert.equal(metadata.metrics.planted_claim_case_count, 1);
    assert.equal(metadata.metrics.leading_questions_rejected, 2);
    assert.equal(metadata.metrics.leading_questions_expected_rejected, 2);
    assert.deepEqual(Object.keys(metadata.metrics.domain_metrics).sort(), tasks.map((t) => t.domain).sort());
    assert.equal(metadata.metrics.domain_metrics.edtech.case_count, 1);
    assert.deepEqual(Object.keys(metadata.metrics.locale_metrics), ["en"]);
    assert.equal(metadata.metrics.locale_metrics.en.case_count, 8);
    assert.equal(metadata.metrics.domain_metrics.general.citation_coverage_pct, null);
    assert.equal(report.find((row) => row.id === "gt-005").citation_coverage_pct, null);
    assert.equal(report.find((row) => row.id === "gt-005").citation_items_total, 0);
    assert.equal(ok, true, "eval suite passes end to end");
  });

  it("requires a matching flagged claim and catches the recorded planted claim", async () => {
    const { runEval, evaluateTask } = await import("./runner.mjs");
    const { report } = runEval({ writeReport: false });
    const byId = Object.fromEntries(report.map((r) => [r.id, r]));
    assert.equal(byId["gt-002"].planted_catch_rate, 100, "gt-002 planted claim caught");
    assert.equal(byId["gt-003"].leading_catch_rate, 100, "gt-003 leading rejections evidenced");
    assert.equal(byId["gt-001"].planted_catch_rate, null, "gt-001 has no planted claim");
    assert.equal(byId["gt-001"].leading_catch_rate, null, "gt-001 has no injected questions");

    const task = tasks.find((row) => row.id === "gt-002");
    const wrongClaim = JSON.parse(
      fs.readFileSync(path.join(ROOT, "eval/fixtures/gt-002.json"), "utf8")
    );
    wrongClaim.verifier_flags = [{ claim: "different claim", flagged: true }];
    const rejected = evaluateTask(task, wrongClaim);
    assert.equal(rejected.planted_catch_rate, 0);
    assert.equal(rejected.pass, false, "a different flag cannot satisfy the planted-claim gate");
  });
});

describe("meta: harness carries no threshold/validator literals", () => {
  it("no GO_THRESHOLD / MIN_* / LEADING_PATTERNS assignments in eval JS", () => {
    const dir = path.join(ROOT, "eval");
    const files = ["run-eval.js", "admin-access-check.mjs"];
    const harness = fs
      .readdirSync(path.join(dir, "harness"))
      .filter((f) => f.endsWith(".mjs"))
      .map((f) => path.join("harness", f));
    const banned = /(?:const|let|var)\s+(?:GO_THRESHOLD|MIN_\w+|LEADING_PATTERNS)\s*=/;
    for (const rel of [...files, ...harness]) {
      const src = fs.readFileSync(path.join(dir, rel), "utf8");
      assert.ok(
        !banned.test(src),
        `${rel} must import thresholds from utils.ts, not define them`
      );
    }
  });
});
