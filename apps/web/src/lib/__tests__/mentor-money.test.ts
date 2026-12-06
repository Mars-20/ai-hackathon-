import { describe, expect, it } from "vitest";
import { formatMinorCurrency } from "@/lib/mentors/money";

describe("formatMinorCurrency", () => {
  it("uses the currency's actual minor-unit scale", () => {
    expect(formatMinorCurrency(1250, "USD", "en-US")).toContain("12.50");
    expect(formatMinorCurrency(1250, "JPY", "en-US")).toContain("1,250");
    expect(formatMinorCurrency(1250, "KWD", "en-US")).toContain("1.250");
  });
});
