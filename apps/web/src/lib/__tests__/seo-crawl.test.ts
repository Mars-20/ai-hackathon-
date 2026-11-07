// apps/web/src/lib/__tests__/seo-crawl.test.ts
import { describe, it, expect } from "vitest";
import { buildRobots, buildSitemapEntries, buildLlmsTxt } from "@/lib/seo-crawl";

describe("buildRobots", () => {
  it("points sitemap at the real domain, never a placeholder", () => {
    const robots = buildRobots("https://example.com");
    expect(robots.sitemap).toBe("https://example.com/sitemap.xml");
    expect(JSON.stringify(robots)).not.toContain("your-domain");
  });
  it("allows public crawling but disallows app and api routes", () => {
    const robots = buildRobots("https://example.com");
    const wildcard = robots.rules.find((r) => r.userAgent === "*");
    expect(wildcard?.allow).toBe("/");
    expect(wildcard?.disallow).toEqual(
      expect.arrayContaining([
        "/api/",
        "/ar/admin/",
        "/en/dashboard/",
        "/ar/validate/",
        "/en/invite/",
        "/ar/s/",
      ])
    );
  });
  it("explicitly allows AI answer-engine crawlers", () => {
    const robots = buildRobots("https://example.com");
    const agents = robots.rules.filter((r) => r.userAgent !== "*");
    for (const bot of ["GPTBot", "ClaudeBot", "PerplexityBot", "Google-Extended"]) {
      expect(agents.map((rule) => rule.userAgent)).toContain(bot);
      expect(agents.find((rule) => rule.userAgent === bot)?.disallow).toContain("/ar/invite/");
    }
  });
});

describe("buildLlmsTxt", () => {
  it("names the product and links absolute locale entry points", () => {
    const txt = buildLlmsTxt("https://example.com");
    expect(txt).toContain("Validation Copilot");
    expect(txt).toContain("https://example.com/en");
    expect(txt).toContain("https://example.com/ar");
    expect(txt).toContain("https://example.com/sitemap.xml");
  });
  it("never contains a placeholder domain", () => {
    expect(buildLlmsTxt("https://example.com")).not.toContain("your-domain");
  });
});

describe("buildSitemapEntries", () => {
  it("lists absolute locale-prefixed public URLs", () => {
    const entries = buildSitemapEntries("https://example.com");
    const urls = entries.map((e) => e.url);
    expect(urls).toContain("https://example.com/en");
    expect(urls).toContain("https://example.com/ar");
    for (const url of urls) expect(url.startsWith("https://example.com/")).toBe(true);
  });
  it("accepts extra public paths without rewriting the builder", () => {
    const entries = buildSitemapEntries("https://example.com", ["/en/guides", "/ar/guides"]);
    expect(entries.map((e) => e.url)).toContain("https://example.com/en/guides");
  });
});
