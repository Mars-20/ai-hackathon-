import { describe, expect, it, vi } from "vitest";
import { buildWikidataQuery, searchWikidata } from "@/lib/open-discovery";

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
