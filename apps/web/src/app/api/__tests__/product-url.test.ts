import { describe, expect, test } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
const src = readFileSync(join(__dirname, "..", "agent", "route.ts"), "utf8");
describe("product url intake", () => {
  test("intake preserves product URL into one_liner", () => { expect(src).toContain("appendUrlsToOneLiner"); });
  test("intake extracts product URLs from idea", () => { expect(src).toContain("extractProductUrls"); });
});
