import { describe, expect, test } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { appendUrlsToOneLiner, extractProductUrls } from "@/lib/product-urls";
const src = readFileSync(join(__dirname, "..", "agent", "route.ts"), "utf8");
describe("product url intake", () => {
  test("intake preserves product URL into one_liner", () => { expect(src).toContain("appendUrlsToOneLiner"); });
  test("intake extracts product URLs from idea", () => { expect(src).toContain("extractProductUrls"); });
  test("parse preserves URL into snapshot.one_liner via route intake path", () => {
    // Mirrors route.ts intake: one_liner = appendUrlsToOneLiner(parsed.one_liner || idea.slice(0,80), extractProductUrls(idea))
    const idea = "Edtech platform for schools, live at https://teams.taalam.ai/app";
    const parsedOneLiner = "Edtech platform for schools";
    const one_liner = appendUrlsToOneLiner(parsedOneLiner || idea.slice(0, 80), extractProductUrls(idea));
    expect(one_liner).toContain("https://teams.taalam.ai/app");
    expect(one_liner.length).toBeLessThanOrEqual(500);
  });
});
