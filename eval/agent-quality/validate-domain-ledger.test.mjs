import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildReport, REPOSITORY_ROOT, validateLedger } from "./validate-domain-ledger.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const ledgerPath = path.join(here, "domain-case-ledger.v1.json");
const ledgerBytes = await readFile(ledgerPath);
const ledger = JSON.parse(ledgerBytes.toString("utf8"));

test("accepts the versioned ledger and resolves all case/exclusion provenance", async () => {
  assert.deepEqual(await validateLedger(ledger), []);
});

test("rejects duplicate case IDs and incomplete expected behavior", async () => {
  const invalid = structuredClone(ledger);
  invalid.cases[1].id = invalid.cases[0].id;
  invalid.cases[1].expected_outcome = "  ";
  const errors = await validateLedger(invalid);
  assert.ok(errors.some((error) => error.includes("duplicate id")));
  assert.ok(errors.some((error) => error.includes("expected_outcome must be a non-empty string")));
});

test("rejects missing/out-of-repository provenance and implicit exclusions", async () => {
  const invalid = structuredClone(ledger);
  invalid.cases[0].provenance = ["../outside-secret.txt"];
  invalid.excluded_surfaces = [];
  const errors = await validateLedger(invalid);
  assert.ok(errors.some((error) => error.includes("outside repository")));
  assert.ok(errors.some((error) => error.includes("excluded_surfaces")));
});

test("rejects a non-Egypt default and unsubstantiated coverage category", async () => {
  const invalid = structuredClone(ledger);
  invalid.market_default = "SA";
  invalid.cases[0].coverage = "live_model_quality";
  const errors = await validateLedger(invalid);
  assert.ok(errors.some((error) => error.includes("must keep Egypt as the default market")));
  assert.ok(errors.some((error) => error.includes("unsupported coverage")));
});

test("writes a hash-linked report without creating domain-quality metrics", () => {
  const report = buildReport({
    ledger,
    ledgerPath,
    ledgerBytes,
    errors: [],
    runAt: "2026-12-23T12:00:00.000Z",
  });
  assert.equal(report.case_set_version, ledger.version);
  assert.match(report.case_set_sha256, /^[a-f0-9]{64}$/);
  assert.equal(report.case_count, ledger.cases.length);
  assert.equal(report.validation_status, "passed");
  assert.equal(typeof report.working_tree_dirty, "boolean");
  assert.equal(report.quality_metrics, null);
  assert.equal(report.provider, "not-invoked");
  assert.equal(path.isAbsolute(path.resolve(REPOSITORY_ROOT, report.case_set_path)), true);
});
