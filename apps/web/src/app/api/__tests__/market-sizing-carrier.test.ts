import { describe, test, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const routeSrc = readFileSync(join(__dirname, "..", "agent", "route.ts"), "utf8");
const pageSrc = readFileSync(join(__dirname, "..", "..", "[locale]", "validate", "page.tsx"), "utf8");

describe("market_sizing SSE carrier (spec §5.1b)", () => {
  test("done event includes market_sizing field", () => {
    const doneBlock = routeSrc.slice(routeSrc.indexOf('type: "done"'));
    expect(doneBlock).toMatch(/market_sizing:/);
  });
  test("client cast + state + card wired", () => {
    expect(pageSrc).toMatch(/market_sizing\?:/);
    expect(pageSrc).toMatch(/setMarketSizing/);
    expect(pageSrc).toMatch(/MarketSizingNote/);
  });
});

describe("MarketSizingNote linkification (polish R2 regression pin)", () => {
  test("both http:// and https:// urls linkify", () => {
    const noteSrc = readFileSync(join(__dirname, "..", "..", "..", "components", "MarketSizingNote.tsx"), "utf8");
    // splitter + link predicate must both accept http and https (pre-existing behavior)
    expect(noteSrc).toMatch(/\(https\?:\\/);
    const predicate = noteSrc.split("\n").find((l) => l.includes(".test(part)"));
    expect(predicate ?? "").toMatch(/https\?:\\/);
    const splitter = /(https?:\/\/[^\s)]+)/g;
    for (const url of ["http://example.com/x", "https://example.com/x"]) {
      expect(`see ${url} here`.split(splitter)).toContain(url);
      expect(/^https?:\/\//.test(url)).toBe(true);
    }
  });
});
