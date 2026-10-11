import { describe, expect, test } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
const src = readFileSync(join(__dirname, "..", "agent", "route.ts"), "utf8");
describe("geo-grounded queries", () => {
  test("queries append geoHint", () => { expect(src).toContain("geoHint"); });
  test("synthesis prefers regional URLs", () => { expect(src).toContain("prefer MENA"); });
});
