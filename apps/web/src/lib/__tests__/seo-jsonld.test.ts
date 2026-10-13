// apps/web/src/lib/__tests__/seo-jsonld.test.ts
import { describe, it, expect } from "vitest";
import { buildLandingJsonLd } from "@/lib/seo-jsonld";

const FAQS = [
  { q: "What does Validation Copilot do?", a: "It maps startup risks and gathers grounded evidence." },
  { q: "Is it free?", a: "Core validation flows are free; paid tiers add depth." },
];

describe("buildLandingJsonLd", () => {
  it("emits SoftwareApplication + Organization + WebSite with absolute URLs", () => {
    const blocks = buildLandingJsonLd({ locale: "en", siteUrl: "https://example.com", faqs: FAQS });
    const types = blocks.map((b) => b["@type"]);
    expect(types).toContain("SoftwareApplication");
    expect(types).toContain("Organization");
    expect(types).toContain("WebSite");
    const app = blocks.find((b) => b["@type"] === "SoftwareApplication")!;
    expect(app.url).toBe("https://example.com/en");
    expect(app.inLanguage).toEqual(expect.arrayContaining(["en", "ar"]));
  });
  it("emits FAQPage with one entity per visible question", () => {
    const blocks = buildLandingJsonLd({ locale: "en", siteUrl: "https://example.com", faqs: FAQS });
    const faq = blocks.find((b) => b["@type"] === "FAQPage")!;
    expect(faq.mainEntity).toHaveLength(2);
    expect(faq.mainEntity[0]["@type"]).toBe("Question");
    expect(faq.mainEntity[0].name).toBe(FAQS[0].q);
  });
  it("localizes app url and description for ar", () => {
    const blocks = buildLandingJsonLd({ locale: "ar", siteUrl: "https://example.com", faqs: FAQS });
    const app = blocks.find((b) => b["@type"] === "SoftwareApplication")!;
    expect(app.url).toBe("https://example.com/ar");
    const en = buildLandingJsonLd({ locale: "en", siteUrl: "https://example.com", faqs: FAQS });
    const enApp = en.find((b) => b["@type"] === "SoftwareApplication")!;
    expect(app.description).not.toBe(enApp.description);
  });
});
