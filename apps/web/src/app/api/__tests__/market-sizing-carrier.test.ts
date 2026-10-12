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
