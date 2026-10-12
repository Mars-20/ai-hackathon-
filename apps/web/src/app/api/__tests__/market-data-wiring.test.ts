import { describe, test, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const routeSrc = readFileSync(join(__dirname, "..", "agent", "route.ts"), "utf8");

describe("market_data wiring (spec §5.1)", () => {
  test("imports and calls fetchMarketData inside market research", () => {
    expect(routeSrc).toMatch(/from ["'].*packages\/tools\/market-data["']/);
    expect(routeSrc).toMatch(/fetchMarketData\(/);
    expect(routeSrc).toMatch(/mapGeoHintToIso2\(/);
  });

  test("evidence rows are full-shape with pinned opinion strength", () => {
    expect(routeSrc).toMatch(/source_type: \(v\.source_name === "FRED" \? "fred" : "world_bank"\)/);
    expect(routeSrc).toMatch(/grounding_status: "grounded"/);
    expect(routeSrc).toMatch(/strength: "opinion"/);
    expect(routeSrc).toMatch(/evidence_type: "secondary"/);
  });

  test("rows are PREPENDED (unshift) so they win the slice caps", () => {
    expect(routeSrc).toMatch(/allResults\.unshift\(/);
  });

  test("synthesis prompt anchors denominators on market data", () => {
    expect(routeSrc).toMatch(/Anchor population\/GDP denominators/);
    expect(routeSrc).toMatch(/cite their source_url in calculation_method/);
  });

  test("metering counts 5 research calls and 4 search costs", () => {
    expect(routeSrc).toMatch(/toolCalls \+= 5; \/\/ 3 search queries \+ 1 market_data \+ 1 market-sizing synthesis/);
    expect(routeSrc).toMatch(/4 \* extractUsageCost\(undefined, "search"\)/);
  });
});
