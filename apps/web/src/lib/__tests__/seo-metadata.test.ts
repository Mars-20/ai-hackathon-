// apps/web/src/lib/__tests__/seo-metadata.test.ts
import { describe, it, expect } from "vitest";
import { buildRootMetadata } from "@/lib/seo-metadata";

describe("buildRootMetadata", () => {
  it("emits absolute canonical + hreflang alternates for en", () => {
    const meta = buildRootMetadata({ locale: "en", siteUrl: "https://example.com" });
    expect(meta.metadataBase).toEqual(new URL("https://example.com"));
    expect(meta.alternates?.canonical).toBe("https://example.com/en");
    expect(meta.alternates?.languages).toEqual({
      en: "https://example.com/en",
      ar: "https://example.com/ar",
      "x-default": "https://example.com/en",
    });
  });
  it("emits absolute canonical + hreflang alternates for ar", () => {
    const meta = buildRootMetadata({ locale: "ar", siteUrl: "https://example.com/" });
    expect(meta.alternates?.canonical).toBe("https://example.com/ar");
    expect(meta.alternates?.languages?.ar).toBe("https://example.com/ar");
    expect(meta.alternates?.languages?.["x-default"]).toBe("https://example.com/en");
  });
  it("sets per-locale openGraph url + locale", () => {
    const en = buildRootMetadata({ locale: "en", siteUrl: "https://example.com" });
    expect(en.openGraph?.url).toBe("https://example.com/en");
    expect(en.openGraph?.locale).toBe("en_US");
    const ar = buildRootMetadata({ locale: "ar", siteUrl: "https://example.com" });
    expect(ar.openGraph?.url).toBe("https://example.com/ar");
    expect(ar.openGraph?.locale).toBe("ar_EG");
  });
  it("sets a twitter summary card with matching title + description", () => {
    const meta = buildRootMetadata({ locale: "en", siteUrl: "https://example.com" });
    const twitter = meta.twitter as { card?: string; title?: string; description?: string } | null | undefined;
    expect(twitter?.card).toBe("summary_large_image");
    expect(meta.twitter?.title).toBe(meta.openGraph?.title);
    expect(meta.twitter?.description).toBe(meta.openGraph?.description);
  });
  it("keeps distinct en/ar titles and descriptions", () => {
    const en = buildRootMetadata({ locale: "en", siteUrl: "https://example.com" });
    const ar = buildRootMetadata({ locale: "ar", siteUrl: "https://example.com" });
    expect(en.title).toBeTruthy();
    expect(ar.title).toBeTruthy();
    expect(en.title).not.toBe(ar.title);
    expect(en.description).not.toBe(ar.description);
  });
});
