import { describe, test, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describeResearchCoverage, isGroundedSourceType } from "@/lib/research-label";

const root = join(__dirname, "..", "..", "..", "..", "..", "..");

describe("source_type CHECK widening (spec §5.0)", () => {
  const migration = readFileSync(
    join(root, "supabase", "migrations", "20261012000000_widen_evidence_source_type.sql"),
    "utf8"
  );
  const schemaUnified = readFileSync(
    join(root, "packages", "db", "schema-unified.sql"),
    "utf8"
  );
  const routeSrc = readFileSync(
    join(__dirname, "..", "agent", "route.ts"),
    "utf8"
  );

  test("migration drops old constraint and re-adds with 4 new values", () => {
    expect(migration).toMatch(/drop constraint if exists evidence_source_type_check/);
    for (const v of ["world_bank", "fred", "google_trends", "wikipedia"]) {
      expect(migration).toContain(`'${v}'`);
    }
    expect(migration).toMatch(/check \(source_type in \(/i);
  });

  test("schema-unified.sql source of truth carries the same widened list", () => {
    const line = schemaUnified.split("\n").find((l) => l.includes("source_type text check"));
    expect(line).toBeDefined();
    for (const v of ["world_bank", "fred", "google_trends", "wikipedia"]) {
      expect(line).toContain(`'${v}'`);
    }
  });

  test("insert site captures the error and pushes persist_warning", () => {
    expect(routeSrc).toMatch(/evidenceInsertError/);
    expect(routeSrc).toMatch(/evidence insert failed/);
  });
});

describe("grounded source_type counts (spec §5.0)", () => {
  test("isGroundedSourceType accepts new tool-backed types", () => {
    expect(isGroundedSourceType("web_search")).toBe(true);
    expect(isGroundedSourceType("world_bank")).toBe(true);
    expect(isGroundedSourceType("google_trends")).toBe(true);
    expect(isGroundedSourceType(null)).toBe(false);
    expect(isGroundedSourceType(undefined)).toBe(false);
  });

  test("describeResearchCoverage counts a world_bank row with URL as grounded", () => {
    const label = describeResearchCoverage([
      { source_type: "world_bank", source_url: "https://api.worldbank.org/v2/x" },
      { source_type: "world_bank", source_url: "https://api.worldbank.org/v2/y" },
    ]);
    expect(label).toContain("2 grounded claims");
  });
});
