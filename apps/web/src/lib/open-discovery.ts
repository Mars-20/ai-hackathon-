// apps/web/src/lib/open-discovery.ts (Wikidata half)
import { CITY_GAZETTEER, MENA_ISO, deriveScope } from "@/lib/mena-geo";

export type RawDiscovery = {
  name: string; country: string; website?: string; phone?: string;
  linkedin?: string; source: "wikidata" | "osm";
};

// === Wikidata section ===

const WD_ENDPOINT = "https://query.wikidata.org/sparql";
const WD_CAP = 25;

export function buildWikidataQuery(isoList: string[]): string {
  const safe = isoList.filter((c): c is (typeof MENA_ISO)[number] =>
    (MENA_ISO as readonly string[]).includes(c)
  );
  const values = safe.map((c) => `"${c}"`).join(" ");
  return `SELECT ?itemLabel ?countryLabel ?website WHERE {
    VALUES ?iso { ${values} }
    ?item wdt:P17 ?country; wdt:P856 ?website.
    ?country wdt:P297 ?iso.
    SERVICE wikibase:label { bd:serviceParam wikibase:language "en,ar". }
  } LIMIT ${WD_CAP}`;
}

export async function searchWikidata(audience: string, fetchImpl: typeof fetch = fetch): Promise<RawDiscovery[]> {
  const scope = deriveScope(audience);
  if (!scope.inMena) return [];
  const url = `${WD_ENDPOINT}?format=json&query=${encodeURIComponent(buildWikidataQuery(scope.countries))}`;
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 12_000);
  try {
    const res = await fetchImpl(url, { signal: ctl.signal, headers: { "User-Agent": "Ai_OS/1.0 (contact)" } });
    if (!res.ok) return [];
    const data = (await res.json()) as { results?: { bindings?: Array<Record<string, { value?: string }>> } };
    const out: RawDiscovery[] = [];
    for (const b of data.results?.bindings ?? []) {
      const name = b.itemLabel?.value?.trim();
      const website = b.website?.value?.trim();
      if (!name || !website || !/^https?:\/\//i.test(website)) continue;
      out.push({ name, country: b.countryLabel?.value ?? "", website, source: "wikidata" });
      if (out.length >= WD_CAP) break;
    }
    return out;
  } catch { return []; } finally { clearTimeout(timer); }
}

// === OSM section (Task 3 appends here) ===

export const OSM_MIRRORS = [
  "https://overpass-api.de/api/interpreter",
  "https://overpass.kumi.systems/api/interpreter",
];
const OSM_PER_QUERY_MS = 10_000;
const OSM_VENUE_CAP = 30;
const OSM_MAX_BYTES = 2_000_000;
const OSM_CACHE_TTL_MS = 24 * 3600 * 1000;

function osmQuery(s: number, w: number, n: number, e: number): string {
  return `[out:json][timeout:10][maxsize:536870912];(node["shop"](${s},${w},${n},${e});node["amenity"~"restaurant|cafe"](${s},${w},${n},${e}););out tags ${OSM_VENUE_CAP};`;
}

export async function searchOsm(
  audience: string,
  opts: { fetchImpl?: typeof fetch; cache?: Map<string, { at: number; rows: RawDiscovery[] }> } = {}
): Promise<RawDiscovery[]> {
  const { fetchImpl = fetch, cache } = opts;
  const scope = deriveScope(audience);
  const cities = scope.cities.length > 0 ? scope.cities : ["Riyadh", "Dubai", "Cairo"];
  const out: RawDiscovery[] = [];
  await Promise.all(cities.slice(0, 3).map(async (city) => {
    const g = CITY_GAZETTEER[city as keyof typeof CITY_GAZETTEER];
    if (!g || g.iso !== undefined && !scope.countries.includes(g.iso) && scope.cities.length > 0) return;
    const key = `osm:${city}`;
    const hit = cache?.get(key);
    if (hit && Date.now() - hit.at < OSM_CACHE_TTL_MS) { out.push(...hit.rows); return; }
    const q = osmQuery(...g.bbox);
    for (const base of OSM_MIRRORS) {
      const ctl = new AbortController();
      const timer = setTimeout(() => ctl.abort(), OSM_PER_QUERY_MS);
      try {
        const res = await fetchImpl(`${base}?data=${encodeURIComponent(q)}`, {
          signal: ctl.signal, headers: { "User-Agent": "Ai_OS/1.0 (contact)" },
        });
        if (!res.ok) continue;
        const len = Number(res.headers.get("content-length") ?? "0");
        if (len > OSM_MAX_BYTES) break;
        const text = await res.text();
        if (text.length > OSM_MAX_BYTES) break;
        const data = JSON.parse(text) as { elements?: Array<{ tags?: Record<string, string> }> };
        const rows: RawDiscovery[] = [];
        for (const el of (data.elements ?? []).slice(0, OSM_VENUE_CAP)) {
          const t = el.tags ?? {};
          const name = (t.name ?? "").trim();
          const website = (t.website ?? t["contact:website"] ?? "").trim();
          const phone = (t.phone ?? t["contact:phone"] ?? "").trim();
          if (!name || (!website && !phone)) continue;
          rows.push({ name, country: city, website: website || undefined, phone: phone || undefined, source: "osm" });
        }
        cache?.set(key, { at: Date.now(), rows });
        out.push(...rows);
        break;
      } catch { continue; } finally { clearTimeout(timer); }
    }
  }));
  return out.slice(0, OSM_VENUE_CAP);
}
