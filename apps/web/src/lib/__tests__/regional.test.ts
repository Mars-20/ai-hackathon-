// apps/web/src/lib/__tests__/regional.test.ts
import { describe, expect, test } from "vitest";
import { isRegionalLead, extractGeoHint } from "../regional";

describe("isRegionalLead", () => {
  test("US exec with no MENA signal is not regional", () => {
    const lead = { id: "1", name: "John Smith", title: "VP Sales", company: "Acme Inc", email: null, linkedin_url: null, city: "Austin", country: "United States", seniority: null, headline: null };
    expect(isRegionalLead(lead, "teachers in Egypt; SOM: unknown")).toBe(false);
  });
  test("Egypt teacher is regional", () => {
    const lead = { id: "2", name: "Mona Adel", title: "Teacher", company: "Cairo School", email: null, linkedin_url: null, city: "Cairo", country: "Egypt", seniority: null, headline: null };
    expect(isRegionalLead(lead, "teachers in Egypt")).toBe(true);
  });
  test("Arabic MENA token fires geo hint", () => {
    expect(extractGeoHint("منصة للطلاب في مصر والسعودية")).toContain("MENA");
  });
});
