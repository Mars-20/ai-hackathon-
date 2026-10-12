import { describe, test, expect } from "vitest";
import { pickCalculationMethod, extractHttpUrls } from "@/lib/market-sizing";

describe("pickCalculationMethod (spec §5.1b)", () => {
  test("SOM wins over SAM and TAM", () => {
    const sizing = {
      tam: { calculation_method: "tam method" },
      sam: { calculation_method: "sam method" },
      som: { calculation_method: "som method" },
    };
    expect(pickCalculationMethod(sizing)).toBe("som method");
  });
  test("falls back SAM then TAM", () => {
    expect(pickCalculationMethod({ sam: { calculation_method: "sam" }, tam: { calculation_method: "tam" } })).toBe("sam");
    expect(pickCalculationMethod({ tam: { calculation_method: "tam" } })).toBe("tam");
  });
  test("absent/empty → null (card renders nothing)", () => {
    expect(pickCalculationMethod(null)).toBeNull();
    expect(pickCalculationMethod({})).toBeNull();
    expect(pickCalculationMethod({ som: { calculation_method: "" } })).toBeNull();
  });
});

describe("extractHttpUrls", () => {
  test("pulls https urls, ignores bare text", () => {
    expect(extractHttpUrls("50k × $240 = $12M (https://api.worldbank.org/v2/x)")).toEqual(["https://api.worldbank.org/v2/x"]);
    expect(extractHttpUrls("no urls here")).toEqual([]);
  });
});
