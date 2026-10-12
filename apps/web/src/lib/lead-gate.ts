// apps/web/src/lib/lead-gate.ts (hygiene half; match added in Task 5)
export const DOMAIN_BLOCKLIST = [
  "facebook.com", "instagram.com", "linkedin.com", "tiktok.com", "x.com",
  "whatsapp.com", "amazon.ae", "amazon.sa", "noon.com",
  "bit.ly", "tinyurl.com", "goo.gl", "linktr.ee",
] as const;

const PARKED_HINTS = ["parked", "sedo", "godaddy", "buy this domain", "domain for sale"];

export function etld1(host: string): string | undefined {
  const parts = host.toLowerCase().replace(/^www\./, "").split(".");
  if (parts.length < 2) return undefined;
  return parts.slice(-2).join(".");
}

const E164 = /^\+[1-9]\d{7,14}$/;

export async function checkDomainHygiene(
  website: string,
  phone: string | undefined,
  dnsImpl: { mx: (d: string) => Promise<boolean> } = { mx: async () => true },
  httpImpl: { head: (url: string) => Promise<boolean> } = { head: async () => true },
): Promise<{ ok: boolean; domain?: string; reason?: string }> {
  let url: URL;
  try { url = new URL(website); } catch { return { ok: false, reason: "bad-url" }; }
  if (url.protocol !== "http:" && url.protocol !== "https:") return { ok: false, reason: "bad-scheme" };
  const domain = etld1(url.hostname);
  if (!domain) return { ok: false, reason: "bad-host" };
  if (DOMAIN_BLOCKLIST.some((b) => domain === b || domain.endsWith(`.${b}`))) return { ok: false, reason: "blocklisted" };
  if (PARKED_HINTS.some((h) => url.hostname.includes(h))) return { ok: false, reason: "parked" };
  if (!(await dnsImpl.mx(domain))) return { ok: false, reason: "no-mx" };
  if (!(await httpImpl.head(website))) return { ok: false, reason: "dead-site" };
  if (phone && phone.trim() !== "") {
    const digits = phone.replace(/[\s-]/g, "");
    if (!E164.test(digits)) return { ok: false, reason: "bad-phone" };
  }
  return { ok: true, domain };
}

// append to apps/web/src/lib/lead-gate.ts
import type { RawDiscovery } from "@/lib/open-discovery";

const GENERIC_CATEGORIES = ["restaurant", "cafe", "shop", "store", "office", "مطعم", "مقهى", "محل"];

function tokens(s: string): string[] {
  return s.toLowerCase().split(/[^a-z\u0600-\u06FF0-9]+/g).filter((t) => t.length > 2);
}

// Naive singular stem so plural ICPs ("restaurants") match singular
// index tokens ("restaurant"). Only strips a trailing "s" on longer
// tokens; Arabic tokens are unaffected.
function stem(t: string): string {
  return t.length > 4 && t.endsWith("s") ? t.slice(0, -1) : t;
}

export async function rankCandidates(
  rows: RawDiscovery[],
  audience: string,
  aiJudge?: (batch: string) => Promise<string[]>,
  aiTimeoutMs = 15_000
): Promise<{ passed: RawDiscovery[]; rejected: { row: RawDiscovery; reason: string }[]; aiAssisted: boolean }> {
  const aud = new Set(tokens(audience).map(stem));
  const genericStems = new Set(GENERIC_CATEGORIES.map((g) => stem(g.toLowerCase())));
  const passed: RawDiscovery[] = [];
  const rejected: { row: RawDiscovery; reason: string }[] = [];
  const undecided: RawDiscovery[] = [];
  for (const row of rows) {
    const nameStems = new Set(tokens(row.name).map(stem));
    const countryStems = new Set(tokens(row.country).map(stem));
    const hay = new Set([...nameStems, ...countryStems]);
    // Location tokens from the row's own country field are scope, not
    // activity evidence: a city/country word-match alone must never pass
    // the gate (brief impl did, so "Cairo Cafe" passed via "cairo").
    const activityAud = [...aud].filter((t) => !countryStems.has(t) && !genericStems.has(t));
    const overlap = activityAud.filter((t) => nameStems.has(t) && !genericStems.has(t));
    const genericOnly = [...aud].some((t) => hay.has(t)) && overlap.length === 0;
    if (genericOnly) { rejected.push({ row, reason: "generic-category" }); continue; }
    // Direct pass only on full activity coverage: every non-location
    // audience token must appear in the row name. A partial match (e.g.
    // "fintech" of "fintech startups") stays undecided for the AI judge,
    // so the fail-closed timeout contract is actually reachable.
    if (activityAud.length > 0 && overlap.length === activityAud.length) { passed.push(row); continue; }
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
    const capped = undecided.slice(0, 15);
    const wellFormed =
      Array.isArray(verdicts) &&
      verdicts.length === capped.length &&
      verdicts.every((v) => v === "pass" || v === "drop");
    if (!wellFormed) {
      for (const row of undecided) rejected.push({ row, reason: "ai-malformed-closed" });
      return { passed, rejected, aiAssisted: false };
    }
    capped.forEach((row, i) => {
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
