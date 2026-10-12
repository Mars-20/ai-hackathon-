// apps/web/src/lib/open-discovery.ts (Wikidata half)
import { MENA_ISO, deriveScope } from "@/lib/mena-geo";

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
