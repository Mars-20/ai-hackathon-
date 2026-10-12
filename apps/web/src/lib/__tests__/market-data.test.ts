import { describe, test, expect, vi, afterEach } from "vitest";
import { fetchMarketData, mapGeoHintToIso2 } from "../../../../../packages/tools/market-data";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

const wbBody = (rows: Array<Record<string, unknown>>) => [JSON.stringify({ page: 1, pages: 1, total: rows.length }), JSON.stringify(rows)];
// Realistic World Bank v2 fixture: country.id carries ISO2 ("EG") while
// countryiso3code carries the 3-letter code ("EGY") — never ISO2.
const ISO3: Record<string, string> = { EG: "EGY", US: "USA", SA: "SAU" };
const wbRow = (iso2: string, indicator: string, date: string, value: number | null) => ({
  indicator: { id: indicator, value: indicator },
  country: { id: iso2, value: iso2 },
  countryiso3code: ISO3[iso2] ?? `${iso2}X`,
  date,
  value,
});

describe("mapGeoHintToIso2 (spec §5.1a)", () => {
  test("country names, cities, and Arabic tokens map", () => {
    expect(mapGeoHintToIso2("MENA Egypt Saudi UAE")).toEqual(expect.arrayContaining(["EG", "SA", "AE"]));
    expect(mapGeoHintToIso2("cairo startups")).toEqual(["EG"]);
    expect(mapGeoHintToIso2("السعودية")).toEqual(["SA"]);
  });
  test("unmapped text yields empty (no guessing)", () => {
    expect(mapGeoHintToIso2("MENA")).toEqual([]);
    expect(mapGeoHintToIso2("")).toEqual([]);
  });
  test("Latin tokens use token boundaries (no substring false-positives)", () => {
    // "oman" must not fire inside "woman"; Arabic-substring behavior untouched.
    expect(mapGeoHintToIso2("woman founder")).not.toContain("OM");
    expect(mapGeoHintToIso2("Oman startups")).toContain("OM");
  });
});

describe("fetchMarketData (spec §5.1)", () => {
  test("multi-indicator contract: every value has https source_url + source_name", async () => {
    const fetchMock = vi.fn(async (url: string) => {
      const u = String(url);
      const rows = u.includes("SP.POP.TOTL")
        ? [wbRow("EG", "SP.POP.TOTL", "2023", 112716598)]
        : [wbRow("EG", "NY.GDP.MKTP.CD", "2023", 395900000000)];
      return { ok: true, json: async () => JSON.parse("[" + wbBody(rows).join(",") + "]") } as Response;
    });
    vi.stubGlobal("fetch", fetchMock);

    const result = await fetchMarketData({
      indicators: ["SP.POP.TOTL", "NY.GDP.MKTP.CD"],
      countries: ["EG"],
      years: { from: 2022, to: 2023 },
    });

    expect(result.insufficient).toBeUndefined();
    expect(result.values.length).toBe(2);
    for (const v of result.values) {
      expect(v.source_url).toMatch(/^https:\/\//);
      expect(v.source_name).toBe("World Bank");
      expect(typeof v.value).toBe("number");
      expect(v.country).toBe("EG");
    }
    expect(fetchMock).toHaveBeenCalledTimes(2); // one call per indicator
  });

  test("null World Bank values are skipped, never fabricated", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ({
      ok: true,
      json: async () => JSON.parse("[" + wbBody([wbRow("EG", "SP.POP.TOTL", "2023", null)]).join(",") + "]"),
    } as Response)));

    const result = await fetchMarketData({ indicators: ["SP.POP.TOTL"], countries: ["EG"] });
    expect(result.values).toEqual([]);
    expect(result.insufficient).toBe(true);
  });

  test("real-shaped WB payload (ISO2 in country.id, ISO3 in countryiso3code) yields values", async () => {
    const rawRow = {
      indicator: { id: "SP.POP.TOTL", value: "Population, total" },
      country: { id: "EG", value: "Egypt, Arab Rep." },
      countryiso3code: "EGY",
      date: "2023",
      value: 112716598,
    };
    vi.stubGlobal("fetch", vi.fn(async () => ({
      ok: true,
      json: async () => JSON.parse("[" + wbBody([rawRow]).join(",") + "]"),
    } as Response)));

    const result = await fetchMarketData({ indicators: ["SP.POP.TOTL"], countries: ["EG"] });
    expect(result.insufficient).toBeUndefined();
    expect(result.values.length).toBe(1);
    expect(result.values[0].country).toBe("EG");
    expect(result.values[0].value).toBe(112716598);
  });

  test("API error → insufficient, zero values (fail-soft, no fabrication)", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("network down"); }));
    const result = await fetchMarketData({ indicators: ["SP.POP.TOTL"], countries: ["EG"] });
    expect(result).toEqual({ values: [], insufficient: true });
  });

  test("no countries → insufficient without any HTTP call", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const result = await fetchMarketData({ indicators: ["SP.POP.TOTL"], countries: [] });
    expect(result).toEqual({ values: [], insufficient: true });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  test("FRED fallback runs only when WB empty AND key set AND US requested (US-only series)", async () => {
    // GDP/POPTHM FRED series are US aggregates, so the fallback is gated on
    // US membership and labels the row US — never another country.
    vi.stubEnv("FRED_API_KEY", "test-key");
    const fetchMock = vi.fn(async (url: string) => {
      const u = String(url);
      if (u.includes("worldbank")) {
        return { ok: true, json: async () => JSON.parse("[" + wbBody([]).join(",") + "]") } as Response;
      }
      return {
        ok: true,
        json: async () => ({ observations: [{ date: "2023-01-01", value: "27360935000000" }] }),
      } as Response;
    });
    vi.stubGlobal("fetch", fetchMock);

    const result = await fetchMarketData({ indicators: ["NY.GDP.MKTP.CD"], countries: ["US"] });
    expect(result.values.length).toBe(1);
    expect(result.values[0].source_name).toBe("FRED");
    expect(result.values[0].country).toBe("US");
    expect(result.values[0].source_url).toContain("stlouisfed.org");
  });

  test("non-US request with empty WB → honest insufficient, no FRED call", async () => {
    vi.stubEnv("FRED_API_KEY", "test-key");
    const fetchMock = vi.fn(async (url: string) => {
      const u = String(url);
      if (u.includes("worldbank")) {
        return { ok: true, json: async () => JSON.parse("[" + wbBody([]).join(",") + "]") } as Response;
      }
      return {
        ok: true,
        json: async () => ({ observations: [{ date: "2023-01-01", value: "27360935000000" }] }),
      } as Response;
    });
    vi.stubGlobal("fetch", fetchMock);

    const result = await fetchMarketData({ indicators: ["NY.GDP.MKTP.CD"], countries: ["EG"] });
    expect(result).toEqual({ values: [], insufficient: true });
    const calls = fetchMock.mock.calls.map((c) => String(c[0]));
    expect(calls.every((u) => u.includes("worldbank"))).toBe(true); // no FRED hit
  });

  test("FRED skipped silently when key absent", async () => {
    vi.stubEnv("FRED_API_KEY", "");
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => JSON.parse("[" + wbBody([]).join(",") + "]"),
    } as Response);
    vi.stubGlobal("fetch", fetchMock);

    const result = await fetchMarketData({ indicators: ["NY.GDP.MKTP.CD"], countries: ["EG"] });
    expect(result.values).toEqual([]);
    expect(result.insufficient).toBe(true);
    const calls = fetchMock.mock.calls.map((c) => String(c[0]));
    expect(calls.every((u) => u.includes("worldbank"))).toBe(true); // no FRED hit
  });
});
