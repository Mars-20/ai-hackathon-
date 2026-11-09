// apps/web/src/lib/__tests__/product-urls.test.ts
import { describe, expect, test } from "vitest";
import { extractProductUrls, appendUrlsToOneLiner, toProductHref } from "../product-urls";
describe("product urls", () => {
  test("extracts teams.taalam.ai", () => {
    expect(extractProductUrls("Taalam.ai teams.taalam.ai edtech")).toContain("teams.taalam.ai");
  });
  test("suffix caps at 500 without splitting URL", () => {
    const out = appendUrlsToOneLiner("x".repeat(490), ["https://teams.taalam.ai"]);
    expect(out.length).toBeLessThanOrEqual(500);
    expect(out).toContain("teams.taalam.ai");
  });
  test("extracts first https URL", () => {
    expect(extractProductUrls("see https://teams.taalam.ai/app and https://example.com/x")[0]).toBe("https://teams.taalam.ai/app");
  });
  test("fail-soft: no URLs leaves one_liner untouched", () => {
    expect(extractProductUrls("plain edtech idea")).toEqual([]);
    expect(appendUrlsToOneLiner("plain one liner", [])).toBe("plain one liner");
  });
  test("toProductHref normalizes bare domains and rejects non-http", () => {
    expect(toProductHref("teams.taalam.ai")).toBe("https://teams.taalam.ai");
    expect(toProductHref("https://teams.taalam.ai/app")).toBe("https://teams.taalam.ai/app");
    expect(toProductHref("nota url with spaces")).toBeNull();
    expect(toProductHref("http://localhost:3000")).toBeNull();
    expect(toProductHref("http://127.0.0.1:8080")).toBeNull();
    expect(toProductHref("http://169.254.169.254")).toBeNull();
    expect(toProductHref("http://[::ffff:169.254.169.254]")).toBeNull();
  });
  test("no duplicate tokens on full https://*.taalam.ai input", () => {
    expect(extractProductUrls("live at https://teams.taalam.ai/app today")).toEqual(["https://teams.taalam.ai/app"]);
  });
  test("suffix-alone overflow never exceeds 500 chars", () => {
    const longUrl = `https://example.com/${"a".repeat(600)}`;
    const out = appendUrlsToOneLiner("base one liner", [longUrl]);
    expect(out.length).toBeLessThanOrEqual(500);
    // Unavoidable split of a single over-long URL still caps at 500.
    expect(out).toContain("🔗");
  });
  test("suffix-alone overflow keeps whole URLs when possible", () => {
    const shortUrl = "https://teams.taalam.ai/app";
    const longUrl = `https://example.com/${"b".repeat(600)}`;
    const out = appendUrlsToOneLiner("base", [shortUrl, longUrl]);
    expect(out.length).toBeLessThanOrEqual(500);
    expect(out).toContain(shortUrl);
  });
});
