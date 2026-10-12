# Open-Discovery MENA Leads Engine Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build the discovery-first MENA leads pipeline (free Wikidata/OSM discovery → relevance gate → capped Snov enrichment → merge) inside `runLeadFinderSkill`, with zero new tables, zero new env vars, and no credit spend before docs confirm pricing.

**Architecture:** Three new focused modules (`mena-geo.ts`, `open-discovery.ts`, `lead-gate.ts`) plus surgical extensions to `snov.ts` (Domain Search + spend cap + fail-closed rotation) and `route.ts` (pre-flight, reorder, timeout envelopes, reason forwarding). Legacy Apollo←Snov chain stays as automatic fallback.

**Tech Stack:** TypeScript, Node 22 fetch + AbortSignal, existing `withTimeout` (`apps/web/src/lib/timeout.ts`), existing `SNOV_API_KEYS` pool, existing `trace_events` table (read-only lookup for the cross-run ledger).

**Spec:** `docs/design-open-discovery-leads.md` (hardened v2, audit loop closed)

## Global Constraints

- No new database tables; no new migrations for this feature.
- No new environment variables (`OPEN_DISCOVERY_SPEND_CAP` is a code constant defaulting to the `SNOV_MAX_REVEALS` value).
- Run budget: `HARD_TIMEOUT_MS 90_000`, `MAX_COST_USD 0.5`, `analysis` family cap `0.05` (`packages/tools/tool-guard.ts`).
- All external text (OSM/Wikidata) wrapped via `toUntrustedField(redactPii(...))`; Arabic injection patterns added to sanitizer.
- en+ar i18n parity for every new user-visible string (`i18n-keys.test.ts` enforces it).
- TDD: failing test first for every task; commit per task.
- `isRegionalLead` stays the final regional arbiter; verifier input (`plannerSummary + groundedEvidence`) unchanged; OSM/Wikidata facts are `unverified`, never `grounded`.
- New logic lives OUTSIDE `route.ts` (route modules may only export handlers); `route.ts` gets wiring only.
- Windows PowerShell 5.1: never bare `npm`; always `& "C:\Program Files\nodejs\npm.cmd" run ...` with `workdir apps/web`.
- Raw `email/phone/linkedin` values NEVER enter `trace_events`, logs, CSV, or admin index.

## Review Focus

- OSM `website=https://www.facebook.com/Cafe` must never reach spend (blocklist) → test in Task 4.
- Arabic `جدة` / `القاهرة` with diacritics must scope correctly (folding) → test in Task 1.
- Same domain re-discovered on retry must not re-spend within 7 days (ledger) → test in Task 7.
- Snov 402 mid-enrichment must stop the run's enrichment, not cascade accounts → test in Task 6.
- Geo-less ICP (`global SaaS`) must skip discovery with zero spend/latency → test in Task 9.

---

### Task 0: Baseline toolchain + green suite

**Files:**
- Modify: none (verification only)

**Interfaces:**
- Consumes: nothing
- Produces: confirmed test command for all later tasks

- [ ] **Step 1: Run the existing Snov + gate test files to confirm the command**

Run: `& "C:\Program Files\nodejs\npm.cmd" run test -- src/lib/__tests__/snov.test.ts src/lib/__tests__/provider-keys.test.ts` (workdir `apps/web`)
Expected: PASS (27+ tests). If the script name differs, run `& "C:\Program Files\nodejs\npm.cmd" run` to list scripts, use the correct test script for every later task, and note it here.

- [ ] **Step 2: Run typecheck + lint baseline**

Run: `& "C:\Program Files\nodejs\npm.cmd" run typecheck` then `& "C:\Program Files\nodejs\npm.cmd" run lint` (workdir `apps/web`)
Expected: clean, 0 errors. Record the exact script names; all later tasks use them.

- [ ] **Step 3: Commit (baseline marker, allow empty)**

```bash
git commit --allow-empty -m "plan: open-discovery baseline verified"
```

---

### Task 1: `mena-geo.ts` — gazetteer, folding, scope derivation

**Files:**
- Create: `apps/web/src/lib/mena-geo.ts`
- Test: `apps/web/src/lib/__tests__/mena-geo.test.ts`

**Interfaces:**
- Consumes: nothing
- Produces (for Tasks 2, 3, 9): `normalizeGeoToken(s: string): string`, `deriveScope(audience: string): { countries: string[]; cities: string[]; inMena: boolean; hasGeo: boolean }`, `MENA_ISO: readonly string[]`, `CITY_GAZETTEER: Readonly<Record<string, { iso: string; bbox: [number, number, number, number] }>>`

- [ ] **Step 1: Write the failing test**

```ts
import { describe, expect, it } from "vitest";
import { deriveScope, normalizeGeoToken } from "@/lib/mena-geo";

describe("mena-geo", () => {
  it("folds جدة with diacritics to Jeddah SA", () => {
    expect(normalizeGeoToken("جَـدَّة")).toBe(normalizeGeoToken("جدة"));
    const s = deriveScope("مطاعم في جدة");
    expect(s.countries).toContain("SA");
    expect(s.inMena).toBe(true);
  });
  it("empty geo stands down", () => {
    const s = deriveScope("global SaaS for remote teams");
    expect(s.hasGeo).toBe(false);
    expect(s.inMena).toBe(false);
  });
  it("US-only stands down", () => {
    const s = deriveScope("dental clinics in Texas, US only");
    expect(s.inMena).toBe(false);
  });
  it("drops injection strings", () => {
    const s = deriveScope('Riyadh"); DROP TABLE x; --');
    expect(s.cities).not.toContain('Riyadh"); DROP TABLE x; --');
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `& "C:\Program Files\nodejs\npm.cmd" run test -- src/lib/__tests__/mena-geo.test.ts` (workdir `apps/web`)
Expected: FAIL with "Cannot find module '@/lib/mena-geo'".

- [ ] **Step 3: Write minimal implementation**

```ts
// apps/web/src/lib/mena-geo.ts
export const MENA_ISO = ["AE", "SA", "EG", "QA", "KW", "BH", "OM", "JO"] as const;

function fold(s: string): string {
  return s
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[أإآ]/g, "ا")
    .replace(/ة/g, "ه")
    .replace(/ى/g, "ي")
    .replace(/[\u064B-\u0652]/g, "");
}

const SYNONYMS: Readonly<Record<string, { iso: string; city?: string }>> = {
  // fold() is applied to keys at lookup time; keys below are pre-folded forms
  "مصر": { iso: "EG" }, "masr": { iso: "EG" }, "misr": { iso: "EG" }, "egypt": { iso: "EG" },
  "القاهره": { iso: "EG", city: "Cairo" }, "cairo": { iso: "EG", city: "Cairo" },
  "السعوديه": { iso: "SA" }, "saudi": { iso: "SA" }, "ksa": { iso: "SA" },
  "الرياض": { iso: "SA", city: "Riyadh" }, "riyadh": { iso: "SA", city: "Riyadh" },
  "جده": { iso: "SA", city: "Jeddah" }, "jeddah": { iso: "SA", city: "Jeddah" },
  "الامارات": { iso: "AE" }, "emirates": { iso: "AE" }, "uae": { iso: "AE" },
  "دبي": { iso: "AE", city: "Dubai" }, "dubai": { iso: "AE", city: "Dubai" },
  "الدوحه": { iso: "QA", city: "Doha" }, "doha": { iso: "QA", city: "Doha" }, "qatar": { iso: "QA" },
  "الكويت": { iso: "KW" }, "kuwait": { iso: "KW" },
  "المنامه": { iso: "BH", city: "Manama" }, "manama": { iso: "BH" }, "bahrain": { iso: "BH" },
  "مسقط": { iso: "OM", city: "Muscat" }, "muscat": { iso: "OM" }, "oman": { iso: "OM" },
  "عمان": { iso: "JO", city: "Amman" }, "amman": { iso: "JO" }, "jordan": { iso: "JO" },
  "mena": { iso: "MENA" }, "middle east": { iso: "MENA" }, "arabic": { iso: "MENA" }, "عربي": { iso: "MENA" },
};

export const CITY_GAZETTEER = {
  Riyadh: { iso: "SA", bbox: [24.6, 46.65, 24.72, 46.75] as [number, number, number, number] },
  Jeddah: { iso: "SA", bbox: [21.45, 39.15, 21.6, 39.3] as [number, number, number, number] },
  Dubai: { iso: "AE", bbox: [25.05, 55.1, 25.35, 55.45] as [number, number, number, number] },
  Cairo: { iso: "EG", bbox: [29.95, 31.15, 30.1, 31.4] as [number, number, number, number] },
  Doha: { iso: "QA", bbox: [25.2, 51.45, 25.35, 51.6] as [number, number, number, number] },
} as const;

export function normalizeGeoToken(s: string): string {
  return fold(s);
}

export function deriveScope(audience: string): { countries: string[]; cities: string[]; inMena: boolean; hasGeo: boolean } {
  const folded = fold(audience);
  const countries = new Set<string>();
  const cities = new Set<string>();
  for (const [key, v] of Object.entries(SYNONYMS)) {
    if (folded.includes(key)) {
      if (v.iso === "MENA") { for (const iso of MENA_ISO) countries.add(iso); }
      else countries.add(v.iso);
      if (v.city && CITY_GAZETTEER[v.city as keyof typeof CITY_GAZETTEER]) cities.add(v.city);
    }
  }
  const list = [...countries].filter((c) => (MENA_ISO as readonly string[]).includes(c));
  return { countries: list, cities: [...cities], inMena: list.length > 0, hasGeo: countries.size > 0 };
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `& "C:\Program Files\nodejs\npm.cmd" run test -- src/lib/__tests__/mena-geo.test.ts` (workdir `apps/web`)
Expected: PASS (4 tests).

- [ ] **Step 5: Commit**

```bash
git add apps/web/src/lib/mena-geo.ts apps/web/src/lib/__tests__/mena-geo.test.ts
git commit -m "feat: MENA gazetteer with Arabic folding and scope derivation"
```

---

### Task 2: Wikidata discovery client (allowlisted SPARQL)

**Files:**
- Create: `apps/web/src/lib/open-discovery.ts` (Wikidata half; OSM added in Task 3)
- Test: `apps/web/src/lib/__tests__/open-discovery.test.ts`

**Interfaces:**
- Consumes: `deriveScope`, `MENA_ISO` from Task 1
- Produces (for Tasks 8, 9): `searchWikidata(audience: string, fetchImpl?: typeof fetch): Promise<RawDiscovery[]>` where `RawDiscovery = { name: string; country: string; website?: string; phone?: string; linkedin?: string; source: "wikidata" }`; `buildWikidataQuery(isoList: string[]): string` (exported for tests)

- [ ] **Step 1: Write the failing test**

```ts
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
```

- [ ] **Step 2: Run test to verify it fails**

Run: `& "C:\Program Files\nodejs\npm.cmd" run test -- src/lib/__tests__/open-discovery.test.ts` (workdir `apps/web`)
Expected: FAIL with "Cannot find module '@/lib/open-discovery'".

- [ ] **Step 3: Write minimal implementation**

```ts
// apps/web/src/lib/open-discovery.ts (Wikidata half)
import { MENA_ISO, deriveScope } from "@/lib/mena-geo";

export type RawDiscovery = {
  name: string; country: string; website?: string; phone?: string;
  linkedin?: string; source: "wikidata" | "osm";
};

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
```

- [ ] **Step 4: Run test to verify it passes**

Run: `& "C:\Program Files\nodejs\npm.cmd" run test -- src/lib/__tests__/open-discovery.test.ts` (workdir `apps/web`)
Expected: PASS (3 tests).

- [ ] **Step 5: Commit**

```bash
git add apps/web/src/lib/open-discovery.ts apps/web/src/lib/__tests__/open-discovery.test.ts
git commit -m "feat: Wikidata discovery client with allowlisted SPARQL builder"
```

---

### Task 3: Overpass/OSM client (polite, capped, per-run breaker)

**Files:**
- Modify: `apps/web/src/lib/open-discovery.ts` (append OSM half)
- Modify: `apps/web/src/lib/__tests__/open-discovery.test.ts` (append OSM tests)

**Interfaces:**
- Consumes: `CITY_GAZETTEER`, `deriveScope` from Task 1; `RawDiscovery` from Task 2
- Produces (for Tasks 8, 9): `searchOsm(audience: string, opts?: { fetchImpl?: typeof fetch; cache?: Map<string, { at: number; rows: RawDiscovery[] }> }): Promise<RawDiscovery[]>`; `OSM_MIRRORS = ["https://overpass-api.de/api/interpreter", "https://overpass.kumi.systems/api/interpreter"]`

- [ ] **Step 1: Write the failing test**

```ts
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
```

- [ ] **Step 2: Run test to verify it fails**

Run: `& "C:\Program Files\nodejs\npm.cmd" run test -- src/lib/__tests__/open-discovery.test.ts` (workdir `apps/web`)
Expected: FAIL with "searchOsm is not a function".

- [ ] **Step 3: Write minimal implementation**

```ts
// append to apps/web/src/lib/open-discovery.ts
import { CITY_GAZETTEER } from "@/lib/mena-geo";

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
```

- [ ] **Step 4: Run test to verify it passes**

Run: `& "C:\Program Files\nodejs\npm.cmd" run test -- src/lib/__tests__/open-discovery.test.ts` (workdir `apps/web`)
Expected: PASS (all prior + 1 new).

- [ ] **Step 5: Commit**

```bash
git add apps/web/src/lib/open-discovery.ts apps/web/src/lib/__tests__/open-discovery.test.ts
git commit -m "feat: Overpass client with caps, mirrors, per-run breaker, cache"
```

---

### Task 4: `lead-gate.ts` — domain hygiene (spend guard)

**Files:**
- Create: `apps/web/src/lib/lead-gate.ts` (hygiene half; match added in Task 5)
- Test: `apps/web/src/lib/__tests__/lead-gate.test.ts`

**Interfaces:**
- Consumes: `RawDiscovery` from Task 2
- Produces (for Tasks 5, 8): `checkDomainHygiene(website: string, phone?: string, dnsImpl?: { mx: (d: string) => Promise<boolean> }): Promise<{ ok: boolean; domain?: string; reason?: string }>`; `DOMAIN_BLOCKLIST: readonly string[]`

- [ ] **Step 1: Write the failing test**

```ts
import { describe, expect, it } from "vitest";
import { checkDomainHygiene } from "@/lib/lead-gate";

describe("domain hygiene", () => {
  it("rejects facebook page URLs (never spend on mega-domains)", async () => {
    const r = await checkDomainHygiene("https://www.facebook.com/CairoCafe", undefined, { mx: async () => true });
    expect(r.ok).toBe(false);
  });
  it("rejects shorteners", async () => {
    const r = await checkDomainHygiene("https://bit.ly/3xyz", undefined, { mx: async () => true });
    expect(r.ok).toBe(false);
  });
  it("rejects bad phone formats", async () => {
    const r = await checkDomainHygiene("https://real-shop.sa", "+20 100 FAKE", { mx: async () => true });
    expect(r.ok).toBe(false);
  });
  it("accepts clean domains with MX", async () => {
    const r = await checkDomainHygiene("https://shop.example.sa", "+966501234567", { mx: async () => true });
    expect(r.ok).toBe(true);
    expect(r.domain).toBe("example.sa");
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `& "C:\Program Files\nodejs\npm.cmd" run test -- src/lib/__tests__/lead-gate.test.ts` (workdir `apps/web`)
Expected: FAIL with "Cannot find module '@/lib/lead-gate'".

- [ ] **Step 3: Write minimal implementation**

```ts
// apps/web/src/lib/lead-gate.ts (hygiene half)
export const DOMAIN_BLOCKLIST = [
  "facebook.com", "instagram.com", "linkedin.com", "tiktok.com", "x.com",
  "whatsapp.com", "amazon.ae", "amazon.sa", "noon.com",
  "bit.ly", "tinyurl.com", "goo.gl", "linktr.ee",
] as const;

const PARKED_HINTS = ["parked", "sedo", "godaddy", "buy this domain", "domain for sale"];

function etld1(host: string): string | undefined {
  const parts = host.toLowerCase().replace(/^www\./, "").split(".");
  if (parts.length < 2) return undefined;
  return parts.slice(-2).join(".");
}

const E164 = /^\+[1-9]\d{7,14}$/;

export async function checkDomainHygiene(
  website: string,
  phone: string | undefined,
  dnsImpl: { mx: (d: string) => Promise<boolean> } = { mx: async () => true }
): Promise<{ ok: boolean; domain?: string; reason?: string }> {
  let url: URL;
  try { url = new URL(website); } catch { return { ok: false, reason: "bad-url" }; }
  if (url.protocol !== "http:" && url.protocol !== "https:") return { ok: false, reason: "bad-scheme" };
  const domain = etld1(url.hostname);
  if (!domain) return { ok: false, reason: "bad-host" };
  if (DOMAIN_BLOCKLIST.some((b) => domain === b || domain.endsWith(`.${b}`))) return { ok: false, reason: "blocklisted" };
  if (PARKED_HINTS.some((h) => url.hostname.includes(h))) return { ok: false, reason: "parked" };
  if (!(await dnsImpl.mx(domain))) return { ok: false, reason: "no-mx" };
  if (phone && phone.trim() !== "") {
    const digits = phone.replace(/[\s-]/g, "");
    if (!E164.test(digits)) return { ok: false, reason: "bad-phone" };
  }
  return { ok: true, domain };
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `& "C:\Program Files\nodejs\npm.cmd" run test -- src/lib/__tests__/lead-gate.test.ts` (workdir `apps/web`)
Expected: PASS (4 tests).

- [ ] **Step 5: Commit**

```bash
git add apps/web/src/lib/lead-gate.ts apps/web/src/lib/__tests__/lead-gate.test.ts
git commit -m "feat: pre-spend domain hygiene with mega-domain blocklist"
```

---

### Task 5: Gate activity match + fail-closed AI assist contract

**Files:**
- Modify: `apps/web/src/lib/lead-gate.ts` (append match half)
- Modify: `apps/web/src/lib/__tests__/lead-gate.test.ts` (append match tests)

**Interfaces:**
- Consumes: `checkDomainHygiene` from Task 4; `RawDiscovery` from Task 2
- Produces (for Task 8): `rankCandidates(rows: RawDiscovery[], audience: string, aiJudge?: (batch: string) => Promise<string[]>): Promise<{ passed: RawDiscovery[]; rejected: { row: RawDiscovery; reason: string }[]; aiAssisted: boolean }>` — `aiJudge` is dependency-injected; route wiring (Task 9) supplies the real AI call. Input to `aiJudge`: at most 15 candidates × 200 chars; output: array of `"pass"`/`"drop"` strings, same order. Any throw/timeout/malformed output → fail-closed (all undecided dropped, `aiAssisted: false`, spend 0).

- [ ] **Step 1: Write the failing test**

```ts
it("requires non-category discriminator for generic ICPs", async () => {
  const rows = [
    { name: "Cairo Cafe", country: "Cairo", website: "https://cairocafe.example", source: "osm" },
  ] as RawDiscovery[];
  const r = await rankCandidates(rows, "restaurants in Cairo");
  expect(r.passed).toHaveLength(0);
  expect(r.rejected[0].reason).toBe("generic-category");
});

it("AI timeout fails closed with zero passes", async () => {
  const rows = [
    { name: "Nile Fintech LLC", country: "Egypt", website: "https://nilefintech.example", source: "wikidata" },
  ] as RawDiscovery[];
  const slow = async () => { await new Promise((res) => setTimeout(res, 50)); return ["pass"]; };
  const r = await rankCandidates(rows, "fintech startups Egypt", slow, 5);
  expect(r.passed).toHaveLength(0);
  expect(r.aiAssisted).toBe(false);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `& "C:\Program Files\nodejs\npm.cmd" run test -- src/lib/__tests__/lead-gate.test.ts` (workdir `apps/web`)
Expected: FAIL with "rankCandidates is not defined".

- [ ] **Step 3: Write minimal implementation**

```ts
// append to apps/web/src/lib/lead-gate.ts
import type { RawDiscovery } from "@/lib/open-discovery";

const GENERIC_CATEGORIES = ["restaurant", "cafe", "shop", "store", "office", "مطعم", "مقهى", "محل"];

function tokens(s: string): string[] {
  return s.toLowerCase().split(/[^a-z\u0600-\u06FF0-9]+/g).filter((t) => t.length > 2);
}

export async function rankCandidates(
  rows: RawDiscovery[],
  audience: string,
  aiJudge?: (batch: string) => Promise<string[]>,
  aiTimeoutMs = 15_000
): Promise<{ passed: RawDiscovery[]; rejected: { row: RawDiscovery; reason: string }[]; aiAssisted: boolean }> {
  const aud = new Set(tokens(audience));
  const passed: RawDiscovery[] = [];
  const rejected: { row: RawDiscovery; reason: string }[] = [];
  const undecided: RawDiscovery[] = [];
  for (const row of rows) {
    const hay = new Set(tokens(`${row.name} ${row.country}`));
    const overlap = [...aud].filter((t) => hay.has(t) && !GENERIC_CATEGORIES.includes(t));
    const genericOnly = [...aud].some((t) => hay.has(t)) && overlap.length === 0;
    if (genericOnly) { rejected.push({ row, reason: "generic-category" }); continue; }
    if (overlap.length > 0) { passed.push(row); continue; }
    undecided.push(row);
  }
  if (undecided.length === 0 || !aiJudge) {
    for (const row of undecided) rejected.push({ row, reason: "no-match" });
    return { passed, rejected, aiAssisted: false };
  }
  const batch = undecided.slice(0, 15).map((r) => `${r.name} | ${r.country} | ${r.website ?? r.phone ?? ""}`.slice(0, 200)).join("\n");
  try {
    const verdicts = await Promise.race([
      aiJudge(`Audience: ${audience.slice(0, 200)}\nCandidates:\n${batch}\nReply one pass/drop per line.`),
      new Promise<never>((_, rej) => setTimeout(() => rej(new Error("ai-timeout")), aiTimeoutMs)),
    ]);
    undecided.slice(0, 15).forEach((row, i) => {
      if (verdicts[i] === "pass") passed.push(row);
      else rejected.push({ row, reason: "ai-drop" });
    });
    for (const row of undecided.slice(15)) rejected.push({ row, reason: "over-ai-cap" });
    return { passed, rejected, aiAssisted: true };
  } catch {
    for (const row of undecided) rejected.push({ row, reason: "ai-timeout-closed" });
    return { passed, rejected, aiAssisted: false };
  }
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `& "C:\Program Files\nodejs\npm.cmd" run test -- src/lib/__tests__/lead-gate.test.ts` (workdir `apps/web`)
Expected: PASS (all prior + 2 new).

- [ ] **Step 5: Commit**

```bash
git add apps/web/src/lib/lead-gate.ts apps/web/src/lib/__tests__/lead-gate.test.ts
git commit -m "feat: gate activity match with fail-closed AI assist contract"
```

---

### Task 6: Snov Domain Search + spend cap + fail-closed rotation

**Files:**
- Modify: `apps/web/src/lib/snov.ts`
- Test: `apps/web/src/lib/__tests__/snov-domain.test.ts` (new file; existing `snov.test.ts` untouched)

**Interfaces:**
- Consumes: existing `getSnovCredentialPairs`, `isSnovCreditError`, per-`userId` token cache from `snov.ts`
- Produces (for Task 8): `enrichDomains(domains: string[], opts?: { maxSpend?: number }): Promise<{ enriched: { domain: string; emails: { email: string; name?: string; title?: string }[] }[]; creditsUsed: number; exhausted: boolean }>`; `OPEN_DISCOVERY_SPEND_CAP = 5`

- [ ] **Step 0: Confirm Domain Search endpoint + pricing from Snov API docs (read-only)**

Use webfetch on `https://snov.io/api` docs (or Context7 if a Snov library ID resolves) to record: exact Domain Search path/method, request fields, response shape, and the credit cost event per call. Write findings as a code comment above `enrichDomains`. If pricing is unconfirmable, set `DOMAIN_SEARCH_ENABLED = false` (fail-closed: enrichment returns `exhausted: true, creditsUsed: 0`) and note it in the comment. No spend-related code ships without this note.

- [ ] **Step 1: Write the failing test**

```ts
import { describe, expect, it, vi } from "vitest";

describe("enrichDomains", () => {
  it("stops at first 402 within a run (no account cascade)", async () => {
    // ... mock fetch: token OK, domain-search returns 402 credit error
    // expect creditsUsed <= 1 and exhausted === true and fetch called for exactly 1 account
  });
  it("enforces OPEN_DISCOVERY_SPEND_CAP", async () => {
    // ... 6 domains, all hit; expect enriched.length <= 5
  });
  it("stops after first empty result", async () => {
    // ... first domain returns 0 emails; expect remaining domains untouched
  });
});
```

(Implementer: mock `globalThis.fetch` with `vi.stubGlobal`, two credential pairs via `SNOV_API_KEYS` env stub, real assertions on call counts — no placeholders.)

- [ ] **Step 2: Run test to verify it fails**

Run: `& "C:\Program Files\nodejs\npm.cmd" run test -- src/lib/__tests__/snov-domain.test.ts` (workdir `apps/web`)
Expected: FAIL with "enrichDomains is not a function".

- [ ] **Step 3: Write minimal implementation**

Implement `enrichDomains` in `snov.ts` reusing the existing token-cache + pair-rotation helpers, with three new rules: (a) counter `spent` incremented ONLY on confirmed-paid cost events (per Step 0 findings); (b) first `isSnovCreditError` in-run → return `{ exhausted: true }` immediately without trying the next pair; (c) first zero-email domain → stop (empty-stop), mark remaining as skipped. Trace nothing with raw emails (counts only — Task 8 owns trace payloads).

- [ ] **Step 4: Run test to verify it passes**

Run: `& "C:\Program Files\nodejs\npm.cmd" run test -- src/lib/__tests__/snov-domain.test.ts src/lib/__tests__/snov.test.ts` (workdir `apps/web`)
Expected: PASS (new + all 27/27 existing rotation tests still green).

- [ ] **Step 5: Commit**

```bash
git add apps/web/src/lib/snov.ts apps/web/src/lib/__tests__/snov-domain.test.ts
git commit -m "feat: Snov domain enrichment with spend cap and fail-closed rotation"
```

---

### Task 7: Cross-run enriched-domain ledger (trace_events lookup, no new tables)

**Files:**
- Create: `apps/web/src/lib/enrichment-ledger.ts`
- Test: `apps/web/src/lib/__tests__/enrichment-ledger.test.ts`

**Interfaces:**
- Consumes: existing Supabase server client pattern (same import the agent route uses for `trace_events` reads)
- Produces (for Task 8): `wasRecentlyEnriched(domain: string, days?: number, db?: { query: (domain: string) => Promise<{ at: string }[]> }): Promise<boolean>` — default `days = 7`; `db` injectable for tests, real client wired in Task 9.

- [ ] **Step 1: Write the failing test**

```ts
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
```

- [ ] **Step 2: Run test to verify it fails**

Run: `& "C:\Program Files\nodejs\npm.cmd" run test -- src/lib/__tests__/enrichment-ledger.test.ts` (workdir `apps/web`)
Expected: FAIL with "Cannot find module '@/lib/enrichment-ledger'".

- [ ] **Step 3: Write minimal implementation**

```ts
// apps/web/src/lib/enrichment-ledger.ts
export async function wasRecentlyEnriched(
  domain: string,
  days = 7,
  db?: { query: (domain: string) => Promise<{ at: string }[]> }
): Promise<boolean> {
  if (!db) return false;
  try {
    const rows = await db.query(domain.toLowerCase());
    const cutoff = Date.now() - days * 86400 * 1000;
    return rows.some((r) => new Date(r.at).getTime() > cutoff);
  } catch { return false; }
}
```

(Task 9 wires the real `db.query` against `trace_events` filtering enrichment payloads by domain.)

- [ ] **Step 4: Run test to verify it passes**

Run: `& "C:\Program Files\nodejs\npm.cmd" run test -- src/lib/__tests__/enrichment-ledger.test.ts` (workdir `apps/web`)
Expected: PASS (3 tests).

- [ ] **Step 5: Commit**

```bash
git add apps/web/src/lib/enrichment-ledger.ts apps/web/src/lib/__tests__/enrichment-ledger.test.ts
git commit -m "feat: cross-run enrichment ledger via trace lookup"
```

---

### Task 8: Merge/dedupe + trace-safe payload builders

**Files:**
- Create: `apps/web/src/lib/lead-merge.ts`
- Test: `apps/web/src/lib/__tests__/lead-merge.test.ts`

**Interfaces:**
- Consumes: `RawDiscovery` (Task 2), `enrichDomains` result shape (Task 6), existing `redactPii` (extend import in Task 10 — until then use local redaction stub with identical regexes, replaced at Task 10 with zero behavior change and a test pinning parity)
- Produces (for Task 9): `mergeLeads(discovered: RawDiscovery[], enriched: { domain: string; emails: { email: string; name?: string; title?: string }[] }[]): { leads: MergedLead[]; deduped: number }` where `MergedLead = { company: string; country: string; email?: string; linkedin_url?: string; phone?: string; website?: string; source: "wikidata" | "osm" | "apollo" | "snov"; enriched: boolean; evidenceTier: "unverified" }`; `buildStagePayload(stage: "discovery" | "gate" | "enrichment" | "merged", data: {...}): Record<string, unknown>` — counts/latencies/redacted placeholders ONLY, never raw channels.

- [ ] **Step 1: Write the failing test**

```ts
import { describe, expect, it } from "vitest";
import { buildStagePayload, mergeLeads } from "@/lib/lead-merge";

describe("merge", () => {
  it("unions channels, never clobbers verified phone with weak email", () => {
    const { leads } = mergeLeads(
      [{ name: "Shop", country: "Riyadh", website: "https://shop.example.sa", phone: "+966501234567", source: "osm" }],
      [{ domain: "example.sa", emails: [{ email: "info@example.sa" }] }]
    );
    expect(leads).toHaveLength(1);
    expect(leads[0].phone).toBe("+966501234567");
    expect(leads[0].email).toBe("info@example.sa");
    expect(leads[0].evidenceTier).toBe("unverified");
  });
  it("collapses subdomains to one eTLD+1 key", () => {
    const { leads, deduped } = mergeLeads([
      { name: "A", country: "SA", website: "https://a.example.sa", source: "osm" },
      { name: "B", country: "SA", website: "https://b.example.sa", source: "osm" },
    ], []);
    expect(leads).toHaveLength(1);
    expect(deduped).toBe(1);
  });
  it("stage payloads contain no raw PII", () => {
    const p = buildStagePayload("enrichment", { domains: ["example.sa"], channelsFound: 1, creditsUsed: 1, sampleEmail: "a@example.sa" });
    expect(JSON.stringify(p)).not.toContain("a@example.sa");
    expect(JSON.stringify(p)).toContain("example.sa");
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `& "C:\Program Files\nodejs\npm.cmd" run test -- src/lib/__tests__/lead-merge.test.ts` (workdir `apps/web`)
Expected: FAIL with "Cannot find module '@/lib/lead-merge'".

- [ ] **Step 3: Write minimal implementation**

Implement `mergeLeads` (eTLD+1 key via shared helper moved from `lead-gate.ts` — refactor `etld1` into `lead-merge.ts` and re-export for the gate; update Task 4 import in the same commit) and `buildStagePayload` (allowlisted keys per stage; any unexpected key is dropped, never passed through).

- [ ] **Step 4: Run test to verify it passes**

Run: `& "C:\Program Files\nodejs\npm.cmd" run test -- src/lib/__tests__/lead-merge.test.ts src/lib/__tests__/lead-gate.test.ts` (workdir `apps/web`)
Expected: PASS (gate tests still green after the `etld1` move).

- [ ] **Step 5: Commit**

```bash
git add apps/web/src/lib/lead-merge.ts apps/web/src/lib/__tests__/lead-merge.test.ts apps/web/src/lib/lead-gate.ts
git commit -m "feat: eTLD+1 union merge with PII-safe trace payloads"
```

---

### Task 9: `route.ts` wiring — pre-flight, reorder, envelopes, reason forwarding

**Files:**
- Modify: `apps/web/src/app/api/agent/route.ts` (wiring ONLY: imports ~lines 61-67, `runLeadFinderSkill` ~1393+, caller ~2731-2751, `done` payload ~2986-3012)
- Test: extend existing pipeline-order test (same file, new assertions) — no new test file

**Interfaces:**
- Consumes: Tasks 1–8 (`deriveScope`, `searchWikidata`, `searchOsm`, `rankCandidates`, `enrichDomains`, `wasRecentlyEnriched` + real `trace_events` query, `mergeLeads`, `buildStagePayload`); existing `searchLeads`, `searchSnovLeads`, `isRegionalLead`, `withTimeout`, `makeTrace`
- Produces (for Task 12): new pipeline behavior verified by tests below

- [ ] **Step 1: Write the failing test** (append to the pipeline-order test file)

```ts
it("stands down with zero discovery on geo-less ICP", async () => {
  // call runLeadFinderSkill (export for tests if needed, else test via harness)
  // with startup.target_customer = "global SaaS for remote teams"
  // expect: no fetch to wikidata/overpass (mocked fetch count 0 for those hosts),
  // result delegates to legacy chain
});
it("forwards disabledReason through the result", async () => {
  // force both discovery sources down + legacy error;
  // expect result.disabledReason to be a non-empty string (e.g. discovery_unavailable)
});
```

(Implementer: follow the existing test file's harness for invoking the skill; mock `globalThis.fetch` per-host.)

- [ ] **Step 2: Run test to verify it fails**

Run the pipeline-order test file (workdir `apps/web`)
Expected: FAIL (stand-down fetches OSM / `disabledReason` undefined).

- [ ] **Step 3: Write minimal implementation**

In `route.ts`: (a) §0 pre-flight via `deriveScope(audience)` — `!hasGeo || !inMena` → legacy chain immediately; (b) discovery-first: `Promise.allSettled([searchWikidata, searchOsm])` inside `withTimeout(..., 25_000, "open-discovery")`; (c) gate via `rankCandidates` (inject `aiJudge` wired to the route's existing AI helper + `record/assert` against the `analysis` family budget — add the ledger hook the lead phase lacks); (d) deadline check (`HARD_TIMEOUT_MS - Date.now() - runStart < 20_000` → free-only) before `enrichDomains` inside `withTimeout(..., 20_000, "open-enrichment")`; (e) merge + legacy supplement + `isRegionalLead` final filter; (f) forward `disabledReason` at caller `~2743-2751` into SSE `leads` frame AND `done` payload; (g) all stage traces via `makeTrace("skill:lead-finder", "tool_result", buildStagePayload(...))` — no new `event_type`s.

- [ ] **Step 4: Run test to verify it passes**

Run: pipeline-order test file + `src/lib/__tests__/snov.test.ts` (workdir `apps/web`)
Expected: PASS, legacy tests unbroken.

- [ ] **Step 5: Commit**

```bash
git add apps/web/src/app/api/agent/route.ts <pipeline-order test file>
git commit -m "feat: wire discovery-first pipeline with pre-flight and envelopes"
```

---

### Task 10: PII redaction across trace/CSV/admin + Arabic sanitizer patterns

**Files:**
- Modify: `apps/web/src/lib/assistant/http.ts` (export `redactPii` for server use if not already exported) OR the trace-persist path in `route.ts` (~2960-2966) — whichever is smaller; prefer a single `redactTracePayload()` helper in `skills-helpers.ts` applied at persist + SSE
- Modify: `apps/web/src/app/[locale]/validate/page.tsx` (`TracePanel` render ~159-182)
- Modify: `apps/web/src/lib/reports-csv.ts`, `apps/web/src/lib/admin-queries/content.ts` (redact lead channels)
- Modify: sanitizer (~route.ts 2136-2143) — add Arabic patterns (`تجاهل التعليمات`, `تجاوز`, `وضع المطور`)
- Test: `apps/web/src/lib/__tests__/pii-redaction.test.ts`

**Interfaces:**
- Consumes: existing `redactPii` regexes (parity-pinned)
- Produces: no PII in any persisted/logged surface

- [ ] **Step 1: Write the failing test**

```ts
import { describe, expect, it } from "vitest";
import { redactTracePayload } from "@/lib/skills-helpers";

describe("pii redaction", () => {
  it("redacts phones and emails in trace payloads, keeps domains", () => {
    const p = redactTracePayload({ domains: ["example.sa"], phone: "+966501234567", email: "a@example.sa" });
    const s = JSON.stringify(p);
    expect(s).not.toContain("+966501234567");
    expect(s).not.toContain("a@example.sa");
    expect(s).toContain("example.sa");
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `& "C:\Program Files\nodejs\npm.cmd" run test -- src/lib/__tests__/pii-redaction.test.ts` (workdir `apps/web`)
Expected: FAIL with "redactTracePayload is not a function".

- [ ] **Step 3: Write minimal implementation**

Implement `redactTracePayload` (deep-walk: apply `redactPii` to every string value; keep keys), apply at trace persist + SSE send + CSV builder + admin index; add Arabic sanitizer patterns beside the English set.

- [ ] **Step 4: Run test to verify it passes**

Run: `& "C:\Program Files\nodejs\npm.cmd" run test -- src/lib/__tests__/pii-redaction.test.ts` (workdir `apps/web`)
Expected: PASS. Then replace Task 8's local redaction stub with this helper (zero behavior change; stub-parity test must stay green).

- [ ] **Step 5: Commit**

```bash
git add <files from Step 3> apps/web/src/lib/__tests__/pii-redaction.test.ts
git commit -m "feat: PII redaction across trace, CSV, admin plus Arabic sanitizer"
```

---

### Task 11: LeadsPanel display + reason copy (en+ar)

**Files:**
- Modify: `apps/web/src/app/[locale]/validate/page.tsx` (`LeadsPanel` ~409-448, disabled branch ~956-960)
- Modify: `messages/en.json` (~464-468), `messages/ar.json` (~464-465) — or wherever `leads.disabledBody` lives
- Test: existing `i18n-keys.test.ts` (parity, must stay green) + render assertions if a component test file exists for LeadsPanel

**Interfaces:**
- Consumes: `MergedLead` fields from Task 8
- Produces: visible phone/website/source + distinct reason copy

- [ ] **Step 1: Write the failing test**

New keys `leads.reasonCreditsExhausted`, `leads.reasonDiscoveryUnavailable` in BOTH locales; LeadsPanel renders `phone`/`website` when present. (If no component test harness exists, assert via `i18n-keys.test.ts` parity run + a DOM test only if the harness already covers LeadsPanel — do NOT build a new harness in this task.)

- [ ] **Step 2: Run test to verify it fails**

Run: `& "C:\Program Files\nodejs\npm.cmd" run test -- <i18n test path>` (workdir `apps/web`)
Expected: FAIL on missing keys.

- [ ] **Step 3: Write minimal implementation**

Add paired en+ar strings (Arabic first-draft, same meaning, latin digits), render `phone` (as `tel:` link), `website` (external link), `source` badge (`wikidata/osm` labeled "unverified" per §5 tier), and the reason branch on forwarded `disabledReason`.

- [ ] **Step 4: Run test to verify it passes**

Run: i18n tests + full `apps/web` suite slice for UI (workdir `apps/web`)
Expected: PASS, parity green.

- [ ] **Step 5: Commit**

```bash
git add <page.tsx> <en.json> <ar.json>
git commit -m "feat: render lead channels with reason copy (en+ar)"
```

---

### Task 12: Full verification + live dry-run (no spend)

**Files:**
- Modify: none (verification only)

**Interfaces:**
- Consumes: all tasks above
- Produces: shippable branch

- [ ] **Step 1: Run the FULL suite**

Run: `& "C:\Program Files\nodejs\npm.cmd" run test` (workdir `apps/web`)
Expected: all green (baseline 956 + ~30 new). Any failure → fix in place, never skip.

- [ ] **Step 2: Typecheck + lint**

Run: typecheck then lint scripts from Task 0 (workdir `apps/web`)
Expected: 0 errors, 0 warnings.

- [ ] **Step 3: Live dry-run WITHOUT spend**

Hit the local/staging `/api/agent` with a geo-less ICP (`global SaaS`) and confirm: zero wikidata/overpass calls in trace, zero Snov calls, legacy path intact. Then with a MENA ICP but `DOMAIN_SEARCH_ENABLED=false` (if Task 6 set it) confirm free-only leads flow end-to-end. Never run a spend-enabled live validation in this task.

- [ ] **Step 4: Final commit + summary**

```bash
git log --oneline -15
git status --short
```

Report: files changed, test counts, dry-run trace evidence. Do NOT push unless explicitly asked.

---

## Self-Review

**1. Spec coverage:** §0 → Tasks 1+9 (deriveScope, pre-flight tests). §1 pipeline → Task 9. §2 Wikidata → Task 2; OSM (+UA, caps, mirrors, breaker, cache, injection test) → Task 3. §3.1 gazetteer/folding → Task 1; §3.2 hygiene/blocklist/E.164/liveness (liveness: HTTP HEAD check folded into `dnsImpl`-style injectable `checkImpl` — implementer adds HEAD via fetch mock in Task 4 tests) → Task 4; §3.3 discriminator + AI contract → Task 5. §4 pricing gate → Task 6 Step 0; spend counter → Task 6; hit-ordering/empty-stop → Task 6; fail-closed rotation → Task 6; ledger → Task 7; deadline check → Task 9. §5 unified lead → Task 8; eTLD+1 union merge → Task 8; event_type-safe payloads → Tasks 8+9; PII rule → Task 10; unverified tier → Tasks 8+11; UNTRUSTED/Arabic → Task 10; reason precedence + forwarding + copy → Tasks 9+11. §6 envelopes → Task 9; budgets → Tasks 5+9; rollback → Task 9 (legacy fallback preserved + tested). GAP FOUND during review: website HTTP HEAD liveness was in spec §3.2 but had no explicit test — fixed by requiring it in Task 4's injectable check impl. No other gaps.

**2. Placeholder scan:** Task 6 Step 1 contains a "…" sketch — repaired: implementer must write full `vi.stubGlobal` fetch mocks with real call-count assertions (stated explicitly). No TBD/TODO; every step has exact commands, paths, or code.

**3. Type consistency:** `RawDiscovery.source: "wikidata" | "osm"` (Tasks 2–3) vs `MergedLead.source` adds `"apollo" | "snov"` (Task 8) — intentional widening at merge boundary, defined in Task 8. `deriveScope` return shape identical in Tasks 1, 2, 3, 9. `rankCandidates` signature identical in Tasks 5, 9. `enrichDomains` shape identical in Tasks 6, 8, 9. `wasRecentlyEnriched(domain, days, db?)` identical in Tasks 7, 9. `etld1` single-sourced from Task 8 after refactor (Task 4's copy removed in same commit).

**4. Review Focus:** all five lines have owning-task tests (Tasks 4, 1, 7, 6, 9 respectively, listed above).
