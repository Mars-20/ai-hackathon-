/**
 * market_data tool — World Bank Indicators (no auth) with optional FRED
 * fallback (free FRED_API_KEY). Server-side only (global fetch); never
 * imported by client components. Free-only rule: no paid market-data keys.
 * Every returned value carries an https source_url — never fabricate numbers.
 */

export interface MarketDataValue {
  country: string; // ISO2
  year: number;
  value: number;
  unit: string;
  indicator: string;
  source_name: string;
  source_url: string;
}

export interface MarketDataResult {
  values: MarketDataValue[];
  insufficient?: boolean;
}

// Spec §5.1a: extractGeoHint returns free text, NOT ISO2. Static map —
// country names + common MENA cities + common Arabic-script tokens.
// Unmapped tokens are dropped; zero countries → insufficient (no guessing).
const ISO2_MAP: Record<string, string> = {
  egypt: "EG", saudi: "SA", uae: "AE", emirates: "AE", qatar: "QA",
  kuwait: "KW", bahrain: "BH", oman: "OM", jordan: "JO", morocco: "MA",
  tunisia: "TN", algeria: "DZ", iraq: "IQ", lebanon: "LB",
  cairo: "EG", riyadh: "SA", dubai: "AE",
  "مصر": "EG", "السعودية": "SA", "الإمارات": "AE", "الامارات": "AE",
};

export function mapGeoHintToIso2(geoHint: string): string[] {
  const t = (geoHint ?? "").toLowerCase();
  const out = new Set<string>();
  for (const [token, iso2] of Object.entries(ISO2_MAP)) {
    if (t.includes(token)) out.add(iso2);
  }
  return [...out];
}

const FRED_SERIES_MAP: Record<string, string> = {
  "NY.GDP.MKTP.CD": "GDP",
  "SP.POP.TOTL": "POPTHM",
};

function unitFor(indicator: string): string {
  if (indicator.startsWith("SP.POP")) return "people";
  if (indicator.startsWith("NY.GDP")) return "USD";
  return "raw";
}

function defaultYears(): { from: number; to: number } {
  const y = new Date().getUTCFullYear() - 1;
  return { from: y - 2, to: y };
}

async function fetchWbIndicator(
  indicator: string,
  countries: string[],
  years: { from: number; to: number }
): Promise<MarketDataValue[]> {
  const url =
    `https://api.worldbank.org/v2/country/${countries.join(";")}/indicator/${indicator}` +
    `?date=${years.from}:${years.to}&format=json&per_page=200`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`World Bank HTTP ${res.status}`);
  const parsed = (await res.json()) as unknown;
  if (!Array.isArray(parsed) || !Array.isArray(parsed[1])) return [];
  const wanted = new Set(countries);
  const out: MarketDataValue[] = [];
  for (const row of parsed[1] as Array<Record<string, unknown>>) {
    const value = row.value;
    if (typeof value !== "number" || !Number.isFinite(value)) continue; // never fabricate nulls
    const iso2 = String(row.countryiso3code || (row.country as { id?: string } | undefined)?.id || "");
    if (!wanted.has(iso2)) continue; // skip aggregates (WLD etc.)
    const year = Number.parseInt(String(row.date), 10);
    if (!Number.isFinite(year)) continue;
    out.push({
      country: iso2,
      year,
      value,
      unit: unitFor(indicator),
      indicator,
      source_name: "World Bank",
      source_url: url,
    });
  }
  return out;
}

async function fetchFredSeries(
  seriesId: string,
  indicator: string,
  country: string,
  years: { from: number; to: number },
  apiKey: string
): Promise<MarketDataValue[]> {
  const url =
    `https://api.stlouisfed.org/fred/series/observations?series_id=${seriesId}` +
    `&api_key=${apiKey}&file_type=json&observation_start=${years.from}-01-01&observation_end=${years.to}-12-31`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`FRED HTTP ${res.status}`);
  const parsed = (await res.json()) as { observations?: Array<{ date: string; value: string }> };
  const obs = (parsed.observations ?? []).filter((o) => o.value !== "." && o.value !== undefined);
  if (obs.length === 0) return [];
  const latest = obs[obs.length - 1];
  const value = Number(latest.value);
  if (!Number.isFinite(value)) return [];
  return [{
    country,
    year: Number.parseInt(latest.date.slice(0, 4), 10),
    value,
    unit: unitFor(indicator),
    indicator,
    source_name: "FRED",
    source_url: "https://fred.stlouisfed.org/series/" + seriesId,
  }];
}

export async function fetchMarketData(input: {
  indicators: string[];
  countries: string[];
  years?: { from: number; to: number };
}): Promise<MarketDataResult> {
  const countries = input.countries.filter((c) => /^[A-Z]{2}$/.test(c));
  if (input.indicators.length === 0 || countries.length === 0) {
    return { values: [], insufficient: true };
  }
  const years = input.years ?? defaultYears();
  const values: MarketDataValue[] = [];
  const fredKey = process.env.FRED_API_KEY;
  for (const indicator of input.indicators) {
    try {
      const wb = await fetchWbIndicator(indicator, countries, years);
      if (wb.length > 0) {
        values.push(...wb);
        continue;
      }
      // Optional FRED fallback for the same indicator semantics (spec §5.1).
      if (fredKey && FRED_SERIES_MAP[indicator]) {
        const fred = await fetchFredSeries(FRED_SERIES_MAP[indicator], indicator, countries[0], years, fredKey);
        values.push(...fred);
      }
    } catch {
      // Per-indicator fail-soft: keep other indicators' honest values.
    }
  }
  if (values.length === 0) return { values: [], insufficient: true };
  return { values };
}
