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
  });
});
