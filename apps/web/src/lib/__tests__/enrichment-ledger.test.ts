import { describe, expect, it } from "vitest";
import { wasRecentlyEnriched } from "@/lib/enrichment-ledger";

describe("enrichment ledger", () => {
  it("skips domains enriched 2 days ago", async () => {
    const db = { query: async () => [{ at: new Date(Date.now() - 2 * 864e5).toISOString() }] };
    expect(await wasRecentlyEnriched("example.sa", 7, db)).toBe(true);
  });
  it("allows domains enriched 30 days ago", async () => {
    const db = { query: async () => [{ at: new Date(Date.now() - 30 * 864e5).toISOString() }] };
    expect(await wasRecentlyEnriched("example.sa", 7, db)).toBe(false);
  });
  it("allows on lookup failure (fail-open for discovery, spend still gated)", async () => {
    const db = { query: async () => { throw new Error("db down"); } };
    expect(await wasRecentlyEnriched("example.sa", 7, db)).toBe(false);
  });
});
