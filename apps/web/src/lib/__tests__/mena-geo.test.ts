import { describe, expect, it } from "vitest";
import { deriveScope, normalizeGeoToken } from "@/lib/mena-geo";

describe("mena-geo", () => {
  it("folds جدة with diacritics to Jeddah SA", () => {
    expect(normalizeGeoToken("جَـدَّة")).toBe(normalizeGeoToken("جدة"));
    const s = deriveScope("مطاعم في جدة");
    expect(s.countries).toContain("SA");
    expect(s.inMena).toBe(true);
  });
  it("empty geo stands down", () => {
    const s = deriveScope("global SaaS for remote teams");
    expect(s.hasGeo).toBe(false);
    expect(s.inMena).toBe(false);
  });
  it("US-only stands down", () => {
    const s = deriveScope("dental clinics in Texas, US only");
    expect(s.inMena).toBe(false);
  });
  it("drops injection strings", () => {
    const s = deriveScope('Riyadh"); DROP TABLE x; --');
    expect(s.cities).not.toContain('Riyadh"); DROP TABLE x; --');
  });
});
