import { describe, expect, it, vi } from "vitest";
import { buildWikidataQuery, searchOsm, searchWikidata } from "@/lib/open-discovery";

describe("wikidata discovery", () => {
  it("builds VALUES-only query, no raw audience interpolation", () => {
    const q = buildWikidataQuery(["AE", "SA"]);
    expect(q).toContain('"AE"');
    expect(q).toContain("wdt:P856");
    expect(q).not.toContain("DROP");
  });
  it("rejects non-allowlisted ISO codes", () => {
    const q = buildWikidataQuery(["AE", "XX'); DROP --"]);
    expect(q).not.toContain("XX");
    expect(q).toContain('"AE"');
  });
  it("parses bindings to RawDiscovery with https websites only", async () => {
    const fake = vi.fn(async () =>
      new Response(JSON.stringify({ results: { bindings: [
        { itemLabel: { value: "Emaar" }, countryLabel: { value: "UAE" }, website: { value: "https://www.emaar.com" } },
        { itemLabel: { value: "Bad" }, countryLabel: { value: "UAE" }, website: { value: "ftp://x" } },
      ] } }), { status: 200 })
    );
    const rows = await searchWikidata("malls in dubai", fake as unknown as typeof fetch);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ name: "Emaar", source: "wikidata" });
  });
});

describe("osm discovery", () => {
  it("sends User-Agent, caps nodes pre-parse, skips on 406", async () => {
    const seen: Array<{ url: string; init?: RequestInit }> = [];
    const fake = vi.fn(async (url: string, init?: RequestInit) => {
      seen.push({ url, init });
      return new Response("{}", { status: 406 });
    });
    const rows = await searchOsm("restaurants in Riyadh", { fetchImpl: fake as unknown as typeof fetch, cache: new Map() });
    expect(rows).toEqual([]);
    expect((seen[0].init?.headers as Record<string, string>)["User-Agent"]).toMatch(/Ai_OS/);
    expect(seen[0].url).toContain("maxsize");
  });
});
