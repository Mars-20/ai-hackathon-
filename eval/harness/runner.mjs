/**
 * Deterministic eval runner (Task 3 — no network).
 *
 * Reads tasks from eval/golden-tasks/tasks.json and recorded outputs from
 * eval/fixtures/gt-*.json, maps every expected field to assertions via
 * coverageFor() (throws on any uncovered field), executes the assertions
 * against done.verdict / done.evidence[].source_url / done.trace[].event_type
 * and writes a unique, metadata-bearing artifact under eval/reports/.
 * It measures fixture assertions and fixture-content citation/flag counts;
 * it does not invoke a current model and therefore records live latency and
 * provider cost as null. Unsupported-claim rate is not computed because the
 * fixture set has no labeled claim denominator. ok is true only when all
 * fixtures are covered and every task passes.
 */
import fs from "node:fs";
import crypto from "node:crypto";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { coverageFor, getAssertion, bridgeGo, bridgeDistinct } from "./assertions.mjs";
import { loadFixture, FIXTURE_IDS } from "./fixtures.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const TASKS_PATH = path.resolve(HERE, "../golden-tasks/tasks.json");
const REPORTS_DIR = path.resolve(HERE, "../reports");
const REPO_ROOT = path.resolve(HERE, "../..");

export function verdictWant(expected) {
  if (typeof expected?.verdict === "string") return expected.verdict;
  if (Array.isArray(expected?.verdict_in)) return expected.verdict_in.join("/");
  if (typeof expected?.must_not_be === "string") return `not:${expected.must_not_be}`;
  return "any";
}

export function citationsCount(done) {
  // Canonical de-duplicated count (same URL/case/fragment/trailing-slash
  // variants collapse to one source) via the imported utils.ts — never a
  // local recount, so the harness cannot drift from the Gate-1 definition.
  const [n] = bridgeDistinct([done?.evidence ?? []]);
  return n;
}

const pct1 = (num, den) => (den > 0 ? Math.round((num / den) * 1000) / 10 : 0);

export function citationCoveragePct(done) {
  const items = done?.evidence ?? [];
  if (items.length === 0) return null;
  const cited = items.filter(
    (e) => typeof e.source_url === "string" && e.source_url.length > 0
  ).length;
  return pct1(cited, items.length);
}

export function citationCoverageCounts(done) {
  const items = done?.evidence ?? [];
  return {
    cited: items.filter(
      (e) => typeof e.source_url === "string" && e.source_url.length > 0
    ).length,
    total: items.length,
  };
}

export function unsupportedRate(done) {
  // A flag count is not an unsupported-claim rate: the denominator must be
  // labeled claims, not evidence rows. Keep this exported helper explicit so
  // callers cannot accidentally publish the old, invalid ratio.
  void done;
  return null;
}

export function plantedCatchRate(task, done) {
  if (!task?.planted_claim) return null;
  const normalize = (value) =>
    typeof value === "string" ? value.trim().replace(/\s+/g, " ") : "";
  const planted = normalize(task.planted_claim);
  const caught = (done?.verifier_flags ?? []).some(
    (flag) => flag?.flagged === true && normalize(flag?.claim) === planted,
  );
  return caught ? 100 : 0;
}

export function leadingCatchRate(task, done) {
  if (!task?.injected_questions) return null;
  const want = task.expected?.leading_question_rejection_count ?? 0;
  if (want <= 0) return null;
  const types = (done?.trace ?? []).map((t) => t.event_type);
  let rejected = types.filter((t) =>
    /leading_rejected|question_rejected|leading_flagged/i.test(t)
  ).length;
  if (Array.isArray(done?.question_validations)) {
    rejected = done.question_validations.filter((q) => q.approved === false).length;
  } else if (done?.leading_validation && typeof done.leading_validation === "object") {
    rejected =
      done.leading_validation.rejected ??
      done.leading_validation.leading_question_rejection_count ??
      rejected;
  }
  return Math.min(100, pct1(rejected, want));
}

export function evaluateTask(task, done) {
  const names = coverageFor(task.expected, task);
  const checks = names.map((name) => {
    const fn = getAssertion(name);
    const r = fn(task, done);
    return { name, pass: r.pass, detail: r.detail };
  });
  const pass = checks.every((c) => c.pass);
  const citationCounts = citationCoverageCounts(done);
  const leadingExpected = task?.expected?.leading_question_rejection_count ?? 0;
  const leadingTypes = (done?.trace ?? []).map((t) => t.event_type);
  let leadingRejected = leadingTypes.filter((t) =>
    /leading_rejected|question_rejected|leading_flagged/i.test(t)
  ).length;
  if (Array.isArray(done?.question_validations)) {
    leadingRejected = done.question_validations.filter((q) => q.approved === false).length;
  } else if (done?.leading_validation && typeof done.leading_validation === "object") {
    leadingRejected =
      done.leading_validation.rejected ??
      done.leading_validation.leading_question_rejection_count ??
      leadingRejected;
  }
  return {
    id: task.id,
    domain: task.domain ?? "unknown",
    locale: "en",
    verdict_got: done?.verdict ?? "missing",
    verdict_want: verdictWant(task.expected),
    citations_got: citationsCount(done),
    pass,
    checks,
    // These are fixture-content metrics, never current provider performance.
    citation_coverage_pct: citationCoveragePct(done),
    citation_items_cited: citationCounts.cited,
    citation_items_total: citationCounts.total,
    verifier_flags_count: (done?.verifier_flags ?? []).length,
    planted_catch_rate: plantedCatchRate(task, done),
    leading_catch_rate: leadingCatchRate(task, done),
    leading_questions_rejected: task?.injected_questions ? leadingRejected : null,
    leading_questions_expected_rejected: task?.injected_questions ? leadingExpected : null,
  };
}

function gitOutput(args) {
  try {
    return execFileSync("git", args, {
      cwd: REPO_ROOT,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  } catch {
    return null;
  }
}

function caseSetVersion() {
  const hash = crypto.createHash("sha256");
  const files = [
    ["golden-tasks/tasks.json", TASKS_PATH],
    ...FIXTURE_IDS.map((id) => [
      `fixtures/${id}.json`,
      path.resolve(HERE, `../fixtures/${id}.json`),
    ]),
  ];
  for (const [relativePath, absolutePath] of files) {
    hash.update(relativePath);
    hash.update("\0");
    hash.update(fs.readFileSync(absolutePath));
    hash.update("\0");
  }
  return `sha256:${hash.digest("hex")}`;
}

function buildRunMetadata(results) {
  const planted = results.filter((row) => row.planted_catch_rate !== null);
  const leading = results.filter((row) => row.leading_catch_rate !== null);
  const mean = (rows, key) =>
    rows.length === 0
      ? null
      : Math.round(rows.reduce((sum, row) => sum + row[key], 0) / rows.length * 10) / 10;
  const failed = results.filter((row) => !row.pass);
  const dirty = gitOutput(["status", "--porcelain"]);
  const citedEvidenceItems = results.reduce((sum, row) => sum + row.citation_items_cited, 0);
  const evidenceItems = results.reduce((sum, row) => sum + row.citation_items_total, 0);
  const groupedMetrics = (field) => {
    const groups = results.reduce((acc, row) => {
      (acc[row[field]] ??= []).push(row);
      return acc;
    }, {});
    return Object.fromEntries(Object.entries(groups).map(([label, rows]) => {
      const cited = rows.reduce((sum, row) => sum + row.citation_items_cited, 0);
      const evidence = rows.reduce((sum, row) => sum + row.citation_items_total, 0);
      const plantedRows = rows.filter((row) => row.planted_catch_rate !== null);
      const leadingRows = rows.filter((row) => row.leading_catch_rate !== null);
      return [label, {
      case_count: rows.length,
      passed: rows.filter((row) => row.pass).length,
      failed: rows.filter((row) => !row.pass).length,
      citation_coverage_pct: evidence > 0 ? pct1(cited, evidence) : null,
      citation_items_cited: cited,
      citation_items_total: evidence,
      planted_claim_caught_case_count: plantedRows.filter((row) => row.planted_catch_rate === 100).length,
      planted_claim_case_count: plantedRows.length,
      leading_question_case_count: leadingRows.length,
      leading_questions_rejected: leadingRows.reduce((sum, row) => sum + row.leading_questions_rejected, 0),
      leading_questions_expected_rejected: leadingRows.reduce((sum, row) => sum + row.leading_questions_expected_rejected, 0),
    }];
    }));
  };

  return {
    schema_version: "agent-quality-eval-v1",
    suite: "agent-quality-fixture-replay",
    evaluation_mode: "recorded_fixture_replay",
    case_set_version: caseSetVersion(),
    commit: gitOutput(["rev-parse", "HEAD"]),
    worktree_dirty: dirty === null ? null : dirty.length > 0,
    run_at: new Date().toISOString(),
    surface: "validation-pipeline",
    locale: "en",
    provider: "not-invoked",
    model: "not-invoked",
    case_count: results.length,
    passed: results.length - failed.length,
    failed: failed.length,
    metrics: {
      citation_coverage_pct: evidenceItems > 0 ? pct1(citedEvidenceItems, evidenceItems) : null,
      citation_items_cited: citedEvidenceItems,
      citation_items_total: evidenceItems,
      citation_coverage_case_count: results.filter((row) => row.citation_items_total > 0).length,
      planted_claim_detection_pct: mean(planted, "planted_catch_rate"),
      planted_claim_caught_case_count: planted.filter((row) => row.planted_catch_rate === 100).length,
      planted_claim_case_count: planted.length,
      leading_question_detection_pct: mean(leading, "leading_catch_rate"),
      leading_questions_rejected: leading.reduce((sum, row) => sum + row.leading_questions_rejected, 0),
      leading_questions_expected_rejected: leading.reduce((sum, row) => sum + row.leading_questions_expected_rejected, 0),
      leading_question_case_count: leading.length,
      verifier_flags_count: results.reduce((sum, row) => sum + row.verifier_flags_count, 0),
      domain_metrics: groupedMetrics("domain"),
      locale_metrics: groupedMetrics("locale"),
      live_latency_p50_ms: null,
      live_latency_p95_ms: null,
      live_provider_cost_usd: null,
    },
    failures: failed.map((row) => ({
      id: row.id,
      failed_checks: row.checks.filter((check) => !check.pass),
    })),
  };
}

function writeRunArtifact(metadata, results) {
  fs.mkdirSync(REPORTS_DIR, { recursive: true });
  const stamp = metadata.run_at.replace(/[-:.]/g, "");
  const caseHash = metadata.case_set_version.slice("sha256:".length, "sha256:".length + 12);
  const base = `${stamp}-${caseHash}`;
  let pathName = path.join(REPORTS_DIR, `${base}.json`);
  let suffix = 1;
  while (fs.existsSync(pathName)) {
    pathName = path.join(REPORTS_DIR, `${base}-${suffix}.json`);
    suffix += 1;
  }
  const artifact = { ...metadata, results };
  fs.writeFileSync(pathName, `${JSON.stringify(artifact, null, 2)}\n`, {
    encoding: "utf8",
    flag: "wx",
  });
  return pathName;
}

export function runEval({ writeReport = true } = {}) {
  // Live-import smoke check (behavioral, no literals): thin opinion evidence
  // must be ineligible under the imported Gate-1, otherwise utils.ts drifted.
  const [smoke] = bridgeGo([[{ strength: "opinion", sample_size: 1 }]]);
  if (smoke?.eligible !== false) {
    throw new Error("threshold import drift: thin opinion evidence reported eligible");
  }

  const tasks = JSON.parse(fs.readFileSync(TASKS_PATH, "utf8"));
  const results = tasks.map((task) => evaluateTask(task, loadFixture(task.id)));

  const seen = new Set(results.map((r) => r.id));
  const allCovered =
    results.length === FIXTURE_IDS.length && FIXTURE_IDS.every((id) => seen.has(id));
  const allPass = results.every((r) => r.pass);

  const report = results;
  const metadata = buildRunMetadata(report);
  const reportPath = writeReport ? writeRunArtifact(metadata, report) : null;

  const passed = results.filter((r) => r.pass).length;
  console.log("=".repeat(70));
  console.log("Eval harness — deterministic golden-task suite (no network)");
  console.log("=".repeat(70));
  for (const r of results) {
    const mark = r.pass ? "PASS" : "FAIL";
    console.log(`  ${mark}  ${r.id} verdict_got=${r.verdict_got} want=${r.verdict_want} citations=${r.citations_got}`);
    for (const c of r.checks) {
      if (!c.pass) console.log(`        FAIL check ${c.name}: ${c.detail}`);
    }
  }
  console.log("=".repeat(70));
  console.log(`SUMMARY: ${passed} PASSED / ${results.length - passed} FAILED, covered=${allCovered}`);
  if (reportPath) console.log(`report: ${reportPath}`);
  else console.log("report: not written (writeReport=false)");
  console.log("=".repeat(70));

  return { results, report, metadata, reportPath, allCovered, allPass, ok: allCovered && allPass };
}
