// apps/web/src/lib/lead-merge.ts (Task 8: merge/dedupe + trace-safe payload builders)
import type { RawDiscovery } from "@/lib/open-discovery";

// eTLD+1 helper moved here from lead-gate.ts (Task 8 Step 3); the gate
// re-exports it. Behavior is intentionally unchanged: naive last-two-labels,
// so multi-level public suffixes (e.g. co.uk) keep their current grouping.
// Task 8 owns future hardening decisions — do not redesign it here.
export function etld1(host: string): string | undefined {
  const parts = host.toLowerCase().replace(/^www\./, "").split(".");
  if (parts.length < 2) return undefined;
  return parts.slice(-2).join(".");
}

// Local redaction stub with regexes identical to redactPii in
// apps/web/src/lib/assistant/http.ts. Task 10 replaces this import with the
// shared redactPii (zero behavior change); kept separately exported so the
// swap is a clean import change. Pinned by the brief's PII test.
export function redactChannels(s: string): string {
  return s
    .replace(
      /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi,
      "[redacted-email]"
    )
    .replace(/\+?\d[\d\s-]{7,}\d/g, "[redacted-phone]");
}

export type MergedLead = {
  company: string;
  country: string;
  email?: string;
  linkedin_url?: string;
  phone?: string;
  website?: string;
  source: "wikidata" | "osm" | "apollo" | "snov";
  enriched: boolean;
  evidenceTier: "unverified";
};

export type DomainEnrichmentInput = {
  domain: string;
  emails: { email: string; name?: string; title?: string }[];
};

function domainKeyOfWebsite(website: string | undefined): string | undefined {
  if (!website) return undefined;
  try {
    const host = new URL(website).hostname;
    return etld1(host);
  } catch {
    return undefined;
  }
}

// Caller-awareness notes from the Task 6 review (BINDING for Task 9 readers):
// (1) An enrichDomains `exhausted` flag means "the run stopped — do not retry
// the same run", NOT strictly "out of credits": it is also true on empty-stop
// (first domain returns zero emails, free, remaining domains skipped) and when
// no credential pairs are configured. Never reinterpret exhausted=true as
// proof of spend.
// (2) For cross-batch safety, treat `creditsUsed >= OPEN_DISCOVERY_SPEND_CAP`
// as exhausted even when the flag is false: a non-exhausted batch that hit the
// cap must not trigger another batch in the same run. enrichDomains itself is
// unchanged — this interpretation lives with the caller (Task 9).
// Merge contract: union channels per eTLD+1 key, never clobber a discovery
// phone with an enrichment email (phones only ever come from discovery;
// emails only ever fill an empty slot). Orphan enrichments with no matching
// discovery group are ignored (no company/country to build a lead from).
export function mergeLeads(
  discovered: RawDiscovery[],
  enriched: DomainEnrichmentInput[]
): { leads: MergedLead[]; deduped: number } {
  const enrichmentByDomain = new Map<string, DomainEnrichmentInput>();
  for (const e of enriched) {
    enrichmentByDomain.set(e.domain.toLowerCase(), e);
  }
  const groups = new Map<string, RawDiscovery[]>();
  const keyOf = (row: RawDiscovery): string => {
    const dk = domainKeyOfWebsite(row.website);
    if (dk) return `d:${dk.toLowerCase()}`;
    return `n:${row.name.toLowerCase().trim()}|${row.country.toLowerCase().trim()}`;
  };
  for (const row of discovered) {
    const k = keyOf(row);
    const g = groups.get(k);
    if (g) g.push(row);
    else groups.set(k, [row]);
  }
  const leads: MergedLead[] = [];
  for (const [key, rows] of groups) {
    const first = rows[0];
    const company = rows.find((r) => r.name.trim() !== "")?.name ?? first.name;
    const country = rows.find((r) => r.country.trim() !== "")?.country ?? first.country;
    // Union: first non-empty value wins per channel; phone is never cleared
    // or overwritten by enrichment (enrichment only supplies email).
    const website = rows.find((r) => r.website)?.website;
    const phone = rows.find((r) => r.phone)?.phone;
    const linkedin_url = rows.map((r) => r.linkedin).find((v) => v !== undefined);
    let email: string | undefined;
    let wasEnriched = false;
    if (key.startsWith("d:")) {
      const hit = enrichmentByDomain.get(key.slice(2));
      const firstEmail = hit?.emails.find((e) => e.email)?.email;
      if (firstEmail) {
        email = firstEmail;
        wasEnriched = true;
      }
    }
    leads.push({
      company,
      country,
      ...(email !== undefined ? { email } : {}),
      ...(linkedin_url !== undefined ? { linkedin_url } : {}),
      ...(phone !== undefined ? { phone } : {}),
      ...(website !== undefined ? { website } : {}),
      source: first.source,
      enriched: wasEnriched,
      // Global constraint: discovery-sourced leads are always "unverified".
      evidenceTier: "unverified",
    });
  }
  return { leads, deduped: discovered.length - leads.length };
}

const STAGE_ALLOWLIST: Record<string, readonly string[]> = {
  discovery: ["count", "rawCount", "sources", "cities", "countries", "latencyMs", "cached", "scope"],
  gate: ["passed", "rejected", "count", "reasons", "aiAssisted", "latencyMs"],
  enrichment: ["domains", "domainCount", "channelsFound", "creditsUsed", "exhausted", "latencyMs"],
  merged: ["count", "deduped", "enrichedCount", "domains", "latencyMs"],
};

function sanitizeValue(value: unknown): unknown {
  if (typeof value === "string") return redactChannels(value);
  if (typeof value === "number" || typeof value === "boolean" || value === null || value === undefined)
    return value;
  if (Array.isArray(value)) return value.map(sanitizeValue);
  if (typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = sanitizeValue(v);
    }
    return out;
  }
  return undefined;
}

// Trace-safe payload builder: only allowlisted keys per stage are copied
// (counts / latencies / domains / redacted placeholders); any unexpected key
// — including raw channels such as emails, phones, or sample PII — is dropped,
// never passed through. Allowlisted string values are additionally passed
// through redactChannels, so raw channels can never leak via payloads
// (domains/counts only).
export function buildStagePayload(
  stage: "discovery" | "gate" | "enrichment" | "merged",
  data: Record<string, unknown>
): Record<string, unknown> {
  const allowed = STAGE_ALLOWLIST[stage] ?? [];
  const out: Record<string, unknown> = { stage };
  for (const key of allowed) {
    if (!(key in data)) continue;
    const sanitized = sanitizeValue(data[key]);
    if (sanitized !== undefined) out[key] = sanitized;
  }
  return out;
}
