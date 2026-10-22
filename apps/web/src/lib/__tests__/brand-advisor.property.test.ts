import * as fc from "fast-check";
import { describe, expect, it } from "vitest";

import {
  buildCompetitiveClaims,
  checkTrademark,
  findCompetitiveClaims,
  generateBrandOptions,
  isValidSourceUrl,
  searchTrademark,
  type BrandRequest,
  type GroundedResult,
  type GroundedSearchPort,
} from "@/lib/packs/brand-identity/brand-advisor";

function randomToken(): fc.Arbitrary<string> {
  const chars = "abcdefghijklmnopqrstuvwxyz";
  return fc
    .array(fc.constantFrom(...chars.split("")), { minLength: 3, maxLength: 10 })
    .map((letters) => letters.join(""));
}

const VALID_URLS = [
  "https://competitor.example/product",
  "http://market.example/report",
  "https://registry.example/mark/42",
] as const;

const INVALID_URLS = ["", "   ", "not-a-url", "ftp://files.example/x", "javascript:alert(1)"] as const;

const requestArb: fc.Arbitrary<BrandRequest> = fc.record({
  industry: randomToken(),
  audience: randomToken(),
  tone: fc.option(randomToken(), { nil: undefined }),
  keywords: fc.option(fc.array(randomToken(), { maxLength: 3 }), { nil: undefined }),
  excludeNames: fc.option(fc.array(randomToken(), { maxLength: 2 }), { nil: undefined }),
});

const resultArb: fc.Arbitrary<GroundedResult> = fc.record({
  title: randomToken(),
  url: fc.oneof(fc.constantFrom(...VALID_URLS), fc.constantFrom(...INVALID_URLS)),
  snippet: fc.option(randomToken(), { nil: "" }),
});

class FakeSearch implements GroundedSearchPort {
  readonly queries: string[] = [];

  constructor(private readonly results: GroundedResult[]) {}

  async search(query: string): Promise<GroundedResult[]> {
    this.queries.push(query);
    return this.results;
  }
}

describe("brand advisor", () => {
  it("Property 21: a brand request always yields at least three distinct options", async () => {
    await fc.assert(
      fc.asyncProperty(requestArb, async (request) => {
        const options = generateBrandOptions(request);

        expect(options.length).toBeGreaterThanOrEqual(3);
        const names = options.map((option) => option.name.toLowerCase());
        expect(new Set(names).size).toBe(names.length);
        const positionings = options.map((option) => option.positioning);
        expect(new Set(positionings).size).toBe(positionings.length);

        for (const option of options) {
          expect(option.explanation.trim().length).toBeGreaterThan(0);
          expect(option.positioning.trim().length).toBeGreaterThan(0);
          expect(option.differentiators.length).toBeGreaterThan(0);
        }
      }),
      { numRuns: 200 }
    );
  });

  it("Property 21: excluded names are never proposed", async () => {
    await fc.assert(
      fc.asyncProperty(requestArb, async (request) => {
        const options = generateBrandOptions(request);
        const excluded = new Set(
          (request.excludeNames ?? []).map((name) => name.trim().toLowerCase())
        );
        for (const option of options) {
          expect(excluded.has(option.name.toLowerCase())).toBe(false);
        }
      }),
      { numRuns: 100 }
    );
  });

  it("Property 21: asking for more options never returns fewer than three", async () => {
    await fc.assert(
      fc.asyncProperty(requestArb, fc.integer({ min: 1, max: 6 }), async (request, count) => {
        const options = generateBrandOptions(request, { count });
        expect(options.length).toBeGreaterThanOrEqual(3);
        expect(options.length).toBeLessThanOrEqual(Math.max(3, count));
      }),
      { numRuns: 100 }
    );
  });

  it("Property 22: every competitive claim carries a valid source url", async () => {
    await fc.assert(
      fc.asyncProperty(fc.array(resultArb, { maxLength: 8 }), async (results) => {
        const claims = buildCompetitiveClaims(results);

        expect(claims.length).toBeLessThanOrEqual(results.length);
        for (const claim of claims) {
          expect(isValidSourceUrl(claim.source_url)).toBe(true);
          expect(results.some((result) => result.url === claim.source_url)).toBe(true);
          expect(claim.statement.trim().length).toBeGreaterThan(0);
          expect(claim.source_title.trim().length).toBeGreaterThan(0);
        }
      }),
      { numRuns: 200 }
    );
  });

  it("Property 22: a grounded search produces claims that are all linkable", async () => {
    await fc.assert(
      fc.asyncProperty(
        randomToken(),
        fc.array(resultArb, { maxLength: 8 }),
        async (query, results) => {
          const search = new FakeSearch(results);
          const claims = await findCompetitiveClaims(query, search);

          expect(search.queries).toHaveLength(1);
          expect(search.queries[0]).toContain(query);
          for (const claim of claims) {
            expect(isValidSourceUrl(claim.source_url)).toBe(true);
          }
        }
      ),
      { numRuns: 100 }
    );
  });

  it("Property 22: a trademark check never claims a legal conclusion", async () => {
    await fc.assert(
      fc.asyncProperty(randomToken(), fc.array(resultArb, { maxLength: 8 }), async (name, results) => {
        const check = checkTrademark(name, results);

        expect(check.legal_verification_out_of_scope).toBe(true);
        expect(check.disclaimer).toContain("Legal verification");
        expect(["low", "medium", "high"]).toContain(check.conflict_probability);
        for (const conflict of check.conflicts) {
          expect(isValidSourceUrl(conflict.source_url)).toBe(true);
          expect(conflict.description.trim().length).toBeGreaterThan(0);
        }
        for (const source of check.sources) {
          expect(isValidSourceUrl(source.url)).toBe(true);
        }
      }),
      { numRuns: 200 }
    );
  });

  it("a trademark check runs through a grounded search", async () => {
    const search = new FakeSearch([
      { title: "ClearDesk trademark registry", url: VALID_URLS[0], snippet: "ClearDesk mark" },
    ]);
    const check = await searchTrademark("ClearDesk", search);

    expect(search.queries[0]).toContain("ClearDesk");
    expect(search.queries[0]).toContain("trademark");
    expect(check.conflict_probability).toBe("high");
    expect(check.conflicts).toHaveLength(1);
    expect(check.legal_verification_out_of_scope).toBe(true);
  });

  it("a name with no grounded hit is reported as low risk", async () => {
    const check = checkTrademark("ClearDesk", [
      { title: "unrelated", url: VALID_URLS[1], snippet: "nothing similar here" },
    ]);

    expect(check.conflict_probability).toBe("low");
    expect(check.conflicts).toHaveLength(0);
  });
});
