import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { readFile, writeFile, mkdir, stat } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
export const REPOSITORY_ROOT = path.resolve(scriptDir, "../..");
const REQUIRED_CASE_FIELDS = [
  "id",
  "surface",
  "domain",
  "locale",
  "risk_class",
  "expected_outcome",
  "provenance",
  "label_basis",
  "coverage",
];
const REQUIRED_EXCLUSION_FIELDS = ["surface", "reason", "provenance"];
const VALID_COVERAGE = new Set([
  "fixture_replay",
  "deterministic_library_contract",
  "route_contract_only",
  "deterministic_contract_only",
]);

function isNonEmptyString(value) {
  return typeof value === "string" && value.trim().length > 0;
}

function addError(errors, location, message) {
  errors.push(`${location}: ${message}`);
}

async function provenanceExists(repositoryRoot, source) {
  if (!isNonEmptyString(source) || path.isAbsolute(source)) return false;
  const resolved = path.resolve(repositoryRoot, source);
  const relative = path.relative(repositoryRoot, resolved);
  if (relative === ".." || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) return false;
  try {
    await stat(resolved);
    return true;
  } catch {
    return false;
  }
}

export async function validateLedger(ledger, { repositoryRoot = REPOSITORY_ROOT } = {}) {
  const errors = [];
  if (!ledger || typeof ledger !== "object" || Array.isArray(ledger)) {
    return ["ledger: expected an object"];
  }
  for (const field of ["suite", "version", "evaluation_mode", "locale_default", "market_default"]) {
    if (!isNonEmptyString(ledger[field])) addError(errors, "ledger", `missing non-empty ${field}`);
  }
  if (ledger.suite !== "domain-case-ledger") addError(errors, "ledger.suite", "must be domain-case-ledger");
  if (ledger.market_default !== "EG") addError(errors, "ledger.market_default", "must keep Egypt as the default market");

  if (!Array.isArray(ledger.cases) || ledger.cases.length === 0) {
    addError(errors, "ledger.cases", "must be a non-empty array");
  } else {
    const seen = new Set();
    for (const [index, item] of ledger.cases.entries()) {
      const location = `cases[${index}]`;
      if (!item || typeof item !== "object" || Array.isArray(item)) {
        addError(errors, location, "expected an object");
        continue;
      }
      for (const field of REQUIRED_CASE_FIELDS) {
        if (!(field in item)) addError(errors, location, `missing ${field}`);
      }
      if (isNonEmptyString(item.id)) {
        if (seen.has(item.id)) addError(errors, location, `duplicate id ${item.id}`);
        seen.add(item.id);
      } else {
        addError(errors, location, "id must be a non-empty string");
      }
      for (const field of ["surface", "domain", "locale", "risk_class", "expected_outcome", "label_basis"]) {
        if (!isNonEmptyString(item[field])) addError(errors, location, `${field} must be a non-empty string`);
      }
      if (!VALID_COVERAGE.has(item.coverage)) addError(errors, location, `unsupported coverage ${String(item.coverage)}`);
      if (!Array.isArray(item.provenance) || item.provenance.length === 0) {
        addError(errors, location, "provenance must contain at least one repository path");
      } else {
        for (const [sourceIndex, source] of item.provenance.entries()) {
          if (!(await provenanceExists(repositoryRoot, source))) {
            addError(errors, `${location}.provenance[${sourceIndex}]`, `path is missing or outside repository: ${String(source)}`);
          }
        }
      }
    }
  }

  if (!Array.isArray(ledger.excluded_surfaces) || ledger.excluded_surfaces.length === 0) {
    addError(errors, "ledger.excluded_surfaces", "must explicitly list excluded surfaces");
  } else {
    const seen = new Set();
    for (const [index, item] of ledger.excluded_surfaces.entries()) {
      const location = `excluded_surfaces[${index}]`;
      if (!item || typeof item !== "object" || Array.isArray(item)) {
        addError(errors, location, "expected an object");
        continue;
      }
      for (const field of REQUIRED_EXCLUSION_FIELDS) {
        if (!(field in item)) addError(errors, location, `missing ${field}`);
      }
      if (!isNonEmptyString(item.surface)) addError(errors, location, "surface must be a non-empty string");
      if (isNonEmptyString(item.surface)) {
        if (seen.has(item.surface)) addError(errors, location, `duplicate excluded surface ${item.surface}`);
        seen.add(item.surface);
      }
      if (!isNonEmptyString(item.reason)) addError(errors, location, "reason must be a non-empty string");
      if (!Array.isArray(item.provenance) || item.provenance.length === 0) {
        addError(errors, location, "provenance must contain at least one repository path");
      } else {
        for (const [sourceIndex, source] of item.provenance.entries()) {
          if (!(await provenanceExists(repositoryRoot, source))) {
            addError(errors, `${location}.provenance[${sourceIndex}]`, `path is missing or outside repository: ${String(source)}`);
          }
        }
      }
    }
  }

  if (!Array.isArray(ledger.not_measured) || ledger.not_measured.length === 0 || ledger.not_measured.some((item) => !isNonEmptyString(item))) {
    addError(errors, "ledger.not_measured", "must state at least one explicit unmeasured quality area");
  }
  if (!isNonEmptyString(ledger.runner_status)) addError(errors, "ledger.runner_status", "must state runner support status");
  if (!isNonEmptyString(ledger.threshold_policy)) addError(errors, "ledger.threshold_policy", "must state threshold policy");
  return errors;
}

function gitValue(args, fallback) {
  try {
    return execFileSync("git", args, { cwd: REPOSITORY_ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  } catch {
    return fallback;
  }
}

function isWorkingTreeDirty() {
  try {
    return execFileSync("git", ["status", "--porcelain"], {
      cwd: REPOSITORY_ROOT,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim().length > 0;
  } catch {
    return null;
  }
}

export function buildReport({ ledger, ledgerPath, ledgerBytes, errors, runAt = new Date().toISOString() }) {
  const ledgerHash = createHash("sha256").update(ledgerBytes).digest("hex");
  return {
    suite: "domain-case-ledger-validation",
    evaluation_mode: "deterministic_ledger_validation",
    case_set_version: ledger.version ?? null,
    case_set_path: path.relative(REPOSITORY_ROOT, ledgerPath).split(path.sep).join("/"),
    case_set_sha256: ledgerHash,
    commit: gitValue(["rev-parse", "HEAD"], "unknown"),
    working_tree_dirty: isWorkingTreeDirty(),
    run_at: runAt,
    provider: "not-invoked",
    model: "not-invoked",
    case_count: Array.isArray(ledger.cases) ? ledger.cases.length : 0,
    excluded_surface_count: Array.isArray(ledger.excluded_surfaces) ? ledger.excluded_surfaces.length : 0,
    validation_status: errors.length === 0 ? "passed" : "failed",
    validation_error_count: errors.length,
    validation_errors: errors,
    quality_metrics: null,
    quality_assessment: "not-measured; this report validates ledger structure and provenance only",
  };
}

function parseArgs(args) {
  const options = { ledgerPath: path.join(scriptDir, "domain-case-ledger.v1.json"), outPath: null, runAt: null };
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (arg === "--ledger" || arg === "--out" || arg === "--at") {
      const value = args[index + 1];
      if (!value) throw new Error(`${arg} requires a value`);
      index += 1;
      if (arg === "--ledger") options.ledgerPath = path.resolve(value);
      if (arg === "--out") options.outPath = path.resolve(value);
      if (arg === "--at") options.runAt = value;
    } else {
      throw new Error(`unknown argument ${arg}`);
    }
  }
  return options;
}

function normalizeRunAt(value) {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) throw new Error(`invalid RFC 3339 timestamp: ${value}`);
  return date.toISOString();
}

export async function run(args = process.argv.slice(2)) {
  const options = parseArgs(args);
  const ledgerBytes = await readFile(options.ledgerPath);
  const ledger = JSON.parse(ledgerBytes.toString("utf8"));
  const errors = await validateLedger(ledger);
  const hash = createHash("sha256").update(ledgerBytes).digest("hex");
  const runAt = normalizeRunAt(options.runAt ?? new Date().toISOString());
  const runSlug = runAt.replace(/[-:.]/g, "").replace("T", "-");
  const reportPath = options.outPath ?? path.join(scriptDir, "reports", `domain-ledger-${ledger.version}-${hash.slice(0, 12)}-${runSlug}.json`);
  const report = buildReport({
    ledger,
    ledgerPath: options.ledgerPath,
    ledgerBytes,
    errors,
    runAt,
  });
  await mkdir(path.dirname(reportPath), { recursive: true });
  await writeFile(reportPath, `${JSON.stringify(report, null, 2)}\n`, "utf8");
  process.stdout.write(`${JSON.stringify({ status: report.validation_status, case_set_version: report.case_set_version, case_set_sha256: report.case_set_sha256, case_count: report.case_count, excluded_surface_count: report.excluded_surface_count, validation_error_count: report.validation_error_count, report_path: path.relative(REPOSITORY_ROOT, reportPath).split(path.sep).join("/") })}\n`);
  if (errors.length > 0) process.exitCode = 1;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  run().catch((error) => {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  });
}
