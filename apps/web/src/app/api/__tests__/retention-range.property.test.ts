// Property 17 — data retention range (Req 11.2)
// Task 1.8 — Professional AI Harness
//
// No live database is available in this environment, so the database side
// of the rule is asserted statically against the migration SQL — the same
// convention the other migration tests in this directory follow.
import { describe, it, expect } from "vitest";
import * as fc from "fast-check";
import { readFileSync } from "node:fs";
import path from "node:path";
import {
  MAX_RETENTION_MONTHS,
  MIN_RETENTION_MONTHS,
  validateRetentionMonths,
} from "@/lib/white-label/retention";

const REPO_ROOT = path.resolve(process.cwd(), "..", "..");
const WHITE_LABEL_MIGRATION = path.join(
  REPO_ROOT,
  "supabase",
  "migrations",
  "20261016000000_white_label.sql"
);

function isInRange(months: number): boolean {
  return months >= MIN_RETENTION_MONTHS && months <= MAX_RETENTION_MONTHS;
}

describe("Property 17 — data retention range", () => {
  it("accepts months inside [6, 84] and rejects every other value (300 runs)", () => {
    fc.assert(
      fc.property(fc.integer({ min: -100, max: 200 }), (months) => {
        const result = validateRetentionMonths(months);
        return result.valid === isInRange(months);
      }),
      { numRuns: 300 }
    );
  });

  it("carries an error message exactly when the value is rejected (300 runs)", () => {
    fc.assert(
      fc.property(fc.integer({ min: -100, max: 200 }), (months) => {
        const result = validateRetentionMonths(months);
        if (result.valid) {
          return result.error === undefined;
        }
        return (
          typeof result.error === "string" && result.error.length > 0
        );
      }),
      { numRuns: 300 }
    );
  });

  it("keeps the boundary values in sync with the range", () => {
    expect(validateRetentionMonths(5).valid).toBe(false);
    expect(validateRetentionMonths(6).valid).toBe(true);
    expect(validateRetentionMonths(84).valid).toBe(true);
    expect(validateRetentionMonths(85).valid).toBe(false);
  });

  it("rejects values that are not whole months", () => {
    expect(validateRetentionMonths(6.5).valid).toBe(false);
    expect(validateRetentionMonths(Number.NaN).valid).toBe(false);
    expect(validateRetentionMonths(Number.POSITIVE_INFINITY).valid).toBe(false);
  });

  it("matches the database constraint on tenant_customizations", () => {
    const sql = readFileSync(WHITE_LABEL_MIGRATION, "utf8");
    expect(sql).toMatch(
      /check\s*\(\s*data_retention_months\s+between\s+6\s+and\s+84\s*\)/
    );
    expect(MIN_RETENTION_MONTHS).toBe(6);
    expect(MAX_RETENTION_MONTHS).toBe(84);
  });
});
