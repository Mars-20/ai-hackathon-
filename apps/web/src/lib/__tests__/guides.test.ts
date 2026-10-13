// apps/web/src/lib/__tests__/guides.test.ts
import { describe, it, expect } from "vitest";
import { GUIDES, getGuide, guidePaths } from "@/lib/guides";

describe("guides content parity", () => {
  it("ships at least two seed guides with unique slugs", () => {
    expect(GUIDES.length).toBeGreaterThanOrEqual(2);
    const slugs = GUIDES.map((g) => g.slug);
    expect(new Set(slugs).size).toBe(slugs.length);
    for (const slug of slugs) expect(slug).toMatch(/^[a-z0-9-]+$/);
  });
  it("every guide is fully bilingual with real sections", () => {
    for (const guide of GUIDES) {
      for (const locale of ["en", "ar"] as const) {
        const content = guide[locale];
        expect(content.title.length).toBeGreaterThan(10);
        expect(content.description.length).toBeGreaterThan(20);
        expect(content.sections.length).toBeGreaterThanOrEqual(2);
        for (const section of content.sections) {
          expect(section.heading.length).toBeGreaterThan(3);
          expect(section.body.length).toBeGreaterThanOrEqual(1);
          for (const para of section.body) expect(para.length).toBeGreaterThan(20);
        }
      }
    }
  });
  it("en and ar versions cover the same section count", () => {
    for (const guide of GUIDES) {
      expect(guide.ar.sections.length).toBe(guide.en.sections.length);
    }
  });
});

describe("getGuide", () => {
  it("returns locale content for a known slug", () => {
    const slug = GUIDES[0].slug;
    expect(getGuide(slug, "en")?.title).toBe(GUIDES[0].en.title);
    expect(getGuide(slug, "ar")?.title).toBe(GUIDES[0].ar.title);
  });
  it("returns undefined for an unknown slug", () => {
    expect(getGuide("no-such-guide", "en")).toBeUndefined();
  });
});

describe("guidePaths", () => {
  it("lists index plus one URL per guide per locale", () => {
    const paths = guidePaths();
    expect(paths).toContain("/en/guides");
    expect(paths).toContain("/ar/guides");
    for (const guide of GUIDES) {
      expect(paths).toContain(`/en/guides/${guide.slug}`);
      expect(paths).toContain(`/ar/guides/${guide.slug}`);
    }
  });
});
