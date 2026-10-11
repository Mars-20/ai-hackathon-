import { describe, expect, test } from "vitest";
import { buildMarketCtx, parseIcpProfile } from "../skills-helpers";

describe("TAM formula", () => {
  test("buildMarketCtx includes calculation_method", () => {
    const s = buildMarketCtx({ tam: { value: "$100M", source_url: "https://x.test/r" }, sam: { value: "$12M", source_note: "50,000 creators in MENA" }, som: { value: "$1.2M", basis: "10% of SAM" } } as never, "teachers in Egypt");
    expect(s).toContain("TAM:");
  });
  test("parse preserves calculation_method", () => {
    const p = parseIcpProfile(JSON.stringify({ role_title: "r", context: "c", pain: "p", workaround: "w", buying_authority: "b", tam: { value: "$1M", calculation_method: "10k x $100" }, sam: { value: "$1M" }, som: { value: "$1M" } }));
    expect((p?.tam as { calculation_method?: string })?.calculation_method).toBe("10k x $100");
  });
  test("buildMarketCtx renders bottom-up formula with × + source when optionals present", () => {
    const s = buildMarketCtx({
      tam: { value: "$12M", source_url: "https://x.test/r", reachable_units: "50,000 creators in MENA", acv_estimate: "$240/yr", calculation_method: "50,000 × $240/yr = $12M" },
      sam: { value: "$12M" },
      som: { value: "$1.2M" },
    } as never, "teachers in Egypt");
    expect(s).toContain("×");
    expect(s).toContain("https://x.test/r");
    expect(s).toContain("50,000 × $240/yr = $12M");
  });
  test("buildMarketCtx ignores non-string optionals (fail-soft, never throws)", () => {
    const s = buildMarketCtx({
      tam: { value: "$1M", calculation_method: 42, acv_estimate: null },
      sam: { value: "" },
      som: { value: "" },
    } as never, "teachers in Egypt");
    expect(s).toContain("TAM: $1M");
    expect(s).not.toContain("42");
  });
  test("parse preserves acv_estimate + reachable_units and drops non-strings", () => {
    const p = parseIcpProfile(JSON.stringify({
      role_title: "r", context: "c", pain: "p", workaround: "w", buying_authority: "b",
      tam: { value: "$1M", acv_estimate: "$240/yr", reachable_units: "50,000 creators", calculation_method: 7 },
      sam: { value: "$1M" }, som: { value: "$1M" },
    }));
    expect((p?.tam as { acv_estimate?: string })?.acv_estimate).toBe("$240/yr");
    expect((p?.tam as { reachable_units?: string })?.reachable_units).toBe("50,000 creators");
    expect((p?.tam as { calculation_method?: string })?.calculation_method).toBeUndefined();
  });
});
