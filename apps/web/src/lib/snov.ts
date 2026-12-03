// ─────────────────────────────────────────────────────────────────────────────
// Snov.io API Service — Validation Copilot Lead Finder (fallback provider)
// Database Search API: prospect search is FREE; only the per-prospect email
// reveal costs 1 credit (trial balance: 50). Reveals are capped via
// SNOV_MAX_REVEALS (default 5) so one validation run cannot drain the trial.
// Probed 2026-10-05: token POST /v1/oauth/access_token is form-encoded;
// prospects/start accepts ONLY form-encoded filters
// (filters[prospect][job_titles][include][], filters[company][industries][include][]);
// JSON bodies 422 with "At least one filter must be provided."
// Docs: https://snov.io/knowledgebase/how-to-use-database-search-api
// Multi-account rotation: SNOV_API_KEYS (comma-separated userId:secret
// pairs) registers a credential pool; the legacy single SNOV_API_USER_ID /
// SNOV_API_SECRET still works as a one-pair pool. A pair that answers 402
// (out of credits) or 401 (invalid credentials) is skipped for the next
// pair; any other failure fails fast exactly as before.
// ─────────────────────────────────────────────────────────────────────────────

import type { ApolloLead } from "./apollo";
import { getSnovCredentialPairs, isSnovCreditError } from "./provider-keys";
import type { SnovCredentialPair } from "./provider-keys";

export interface SnovSearchResult {
  leads: ApolloLead[];
  total: number;
  provider: "snov" | "mock";
  error?: string;
}

const SNOV_BASE = "https://api.snov.io";
const TOKEN_TTL_MARGIN_MS = 60_000;
const DEFAULT_MAX_REVEALS = 5;

interface SnovSearchParams {
  targetCustomer: string;
  domain: string;
  limit?: number;
}

function getMaxReveals(env: Record<string, string | undefined> = process.env): number {
  const raw = Number.parseInt(env.SNOV_MAX_REVEALS ?? "", 10);
  if (Number.isFinite(raw) && raw > 0) return Math.min(raw, 20);
  return DEFAULT_MAX_REVEALS;
}

// ── Cached OAuth tokens (module-level; per serverless instance), keyed by
// account userId so pooled pairs never share each other's tokens.
let cachedTokens = new Map<string, { accessToken: string; expiresAt: number }>();

/** Test-only helper: clears the in-memory token cache between tests. */
export function __resetSnovTokenCache(): void {
  cachedTokens = new Map();
}

async function getSnovToken(creds: SnovCredentialPair): Promise<string> {
  const cached = cachedTokens.get(creds.userId);
  if (cached && cached.expiresAt > Date.now()) return cached.accessToken;
  const res = await fetch(`${SNOV_BASE}/v1/oauth/access_token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body:
      "grant_type=client_credentials" +
      "&client_id=" + encodeURIComponent(creds.userId) +
      "&client_secret=" + encodeURIComponent(creds.secret),
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) {
    const errText = await res.text().catch(() => "");
    throw new Error("Snov token error " + res.status + ": " + errText.slice(0, 200));
  }
  const data = (await res.json()) as { access_token?: string; expires_in?: number };
  if (!data.access_token) throw new Error("Snov token error: missing access_token");
  const ttlMs = (data.expires_in ?? 3600) * 1000 - TOKEN_TTL_MARGIN_MS;
  cachedTokens.set(creds.userId, { accessToken: data.access_token, expiresAt: Date.now() + Math.max(ttlMs, 0) });
  return data.access_token;
}

// ── Derive job titles from free-text target_customer description ─────────────
// Snov matches title variations ("CEO" also matches "Chief Executive Officer").
function titlesFromTargetCustomer(tc: string): string[] {
  if (/\bcto\b|chief tech/i.test(tc))           return ["CTO", "VP Engineering"];
  if (/\bceo\b|founder|co-founder/i.test(tc))   return ["CEO", "Founder"];
  if (/\bcmo\b|chief market/i.test(tc))         return ["CMO", "VP Marketing"];
  if (/product manager|pm\b/i.test(tc))         return ["Product Manager", "Head of Product"];
  if (/developer|engineer|software/i.test(tc))   return ["Software Engineer", "Engineering Manager"];
  if (/designer|ux\b|ui\b/i.test(tc))           return ["UX Designer", "Product Designer"];
  if (/hr\b|human resource|recruiter/i.test(tc)) return ["HR Manager", "Head of People"];
  if (/sales|bdr|sdr|business dev/i.test(tc))   return ["Sales Manager", "VP Sales"];
  if (/marketer|marketing/i.test(tc))           return ["Marketing Manager", "Growth Marketer"];
  return [];
}

// ── Map domain string to a Snov industry name ─────────────────────────────────
// Only values verified against the live API are returned; anything else omits
// the industry filter (titles-only search) rather than risk a 422.
// NOTE (taalam-polish Task 1): the broad titles-only fallback is NOT rendered
// globally — the caller (runLeadFinderSkill in route.ts) post-filters every
// result with isRegionalLead() and returns disabled instead of unrelated
// leads when industry==null (e.g. EdTech) yields zero regional match.
function industryFromDomain(domain: string): string | null {
  if (/saas|software|tech/i.test(domain)) return "Computer Software";
  return null;
}

function buildFilterForm(titles: string[], industry: string | null): URLSearchParams {
  const form = new URLSearchParams();
  const picks = titles.length > 0 ? titles.slice(0, 3) : ["CEO"];
  for (const t of picks) form.append("filters[prospect][job_titles][include][]", t);
  if (industry) form.append("filters[company][industries][include][]", industry);
  return form;
}

type SnovProspectRaw = {
  first_name?: string;
  last_name?: string;
  job_title?: string;
  location?: string;
  linkedin_url?: string;
  industry?: string;
  company?: { name?: string; domain?: string; location?: string; industry?: string; size?: string };
  email_and_hidden_info_reveal?: string;
};

type SnovRevealRaw = {
  first_name?: string;
  last_name?: string;
  linkedin_url?: string;
  email?: string;
  emails?: Array<{ email?: string }>;
  email_status?: string;
  position?: string;
  company?: { name?: string };
};

async function pollResult<T>(url: string, token: string, attempts = 6): Promise<T> {
  let last: T | null = null;
  for (let i = 0; i < attempts; i++) {
    const res = await fetch(url, {
      headers: { Authorization: "Bearer " + token },
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) {
      const errText = await res.text().catch(() => "");
      throw new Error("Snov result error " + res.status + ": " + errText.slice(0, 200));
    }
    last = (await res.json()) as T & { status?: string };
    const status = (last as { status?: string }).status;
    if (status === "completed" || status === "done" || status === undefined) return last;
    await new Promise((r) => setTimeout(r, 2000 * (i + 1)));
  }
  return last as T;
}

// ── Main search function ─────────────────────────────────────────────────────
// Free prospect search → capped email reveals → ApolloLead shape so the caller
// (runLeadFinderSkill) can use either provider interchangeably. Provider is
// "snov" on any real attempt; "mock" only when credentials are missing.
// Credential pairs are tried in order; a 402/401 pair rotates to the next,
// any other failure fails fast, and exhaustion returns the last error.
//
// ✅ FIX F-017: DEPRECATED for prospect discovery (use Apollo prospect_search per Spec §7)
// This function is now EMAIL ENRICHMENT ONLY. For ICP prospect discovery, use:
// - packages/tools/prospect_search.ts (Apollo API)
// Snov.io should only be called for domain enrichment (enrichDomains function below).
//
// @deprecated Use prospect_search (Apollo) for ICP discovery. Snov is enrichment-only.
export async function searchSnovLeads(params: {
  targetCustomer: string;
  domain: string;
  limit?: number;
}): Promise<SnovSearchResult> {
  const pairs = getSnovCredentialPairs();
  const limit = Math.min(params.limit ?? 10, 20);
  const maxReveals = Math.min(getMaxReveals(), limit);

  if (pairs.length === 0) {
    return { leads: [], total: 0, provider: "mock", error: "SNOV_API_KEYS (or legacy SNOV_API_USER_ID / SNOV_API_SECRET) not configured" };
  }

  let lastError = "Snov search failed: unknown error";
  let index = 0;
  for (const creds of pairs) {
    const isLast = index === pairs.length - 1;
    index++;
    try {
      return await attemptSnovSearch(creds, params, limit, maxReveals);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      lastError = /^Snov (token error|search error|result error|search failed)/.test(msg)
        ? msg
        : "Snov search failed: " + msg;
      if (!isLast && isSnovCreditError(err)) continue; // rotate to next pair
      return { leads: [], total: 0, provider: "snov", error: lastError };
    }
  }
  return { leads: [], total: 0, provider: "snov", error: lastError };
}

async function attemptSnovSearch(
  creds: SnovCredentialPair,
  params: SnovSearchParams,
  limit: number,
  maxReveals: number
): Promise<SnovSearchResult> {
    const token = await getSnovToken(creds);
    const titles = titlesFromTargetCustomer(params.targetCustomer);
    const industry = industryFromDomain(params.domain);

    const startRes = await fetch(`${SNOV_BASE}/v2/database-search/prospects/start`, {
      method: "POST",
      headers: { Authorization: "Bearer " + token },
      body: buildFilterForm(titles, industry),
      signal: AbortSignal.timeout(15_000),
    });
    if (!startRes.ok) {
      const errText = await startRes.text().catch(() => "");
      throw new Error("Snov search error " + startRes.status + ": " + errText.slice(0, 200));
    }
    const startData = (await startRes.json()) as { links?: { result?: string }; meta?: { task_hash?: string } };
    const resultUrl = startData.links?.result ??
      (startData.meta?.task_hash ? `${SNOV_BASE}/v2/database-search/prospects/result/${startData.meta.task_hash}` : null);
    if (!resultUrl) throw new Error("Snov search error: missing result URL");

    const result = await pollResult<{ status?: string; data?: { total?: number; prospects?: SnovProspectRaw[] } }>(resultUrl, token);
    const prospects = result.data?.prospects ?? [];
    const total = result.data?.total ?? prospects.length;

    const leads: ApolloLead[] = [];
    for (const p of prospects.slice(0, maxReveals)) {
      if (!p.email_and_hidden_info_reveal) continue;
      try {
        const revStart = await fetch(p.email_and_hidden_info_reveal, {
          method: "POST",
          headers: { Authorization: "Bearer " + token },
          signal: AbortSignal.timeout(15_000),
        });
        if (!revStart.ok) {
          // Out-of-credits mid-reveal: rotate the whole attempt to the next
          // pair (its search is free). Any other reveal failure stays
          // per-prospect fail-soft, exactly as before.
          if (revStart.status === 401 || revStart.status === 402) {
            const errText = await revStart.text().catch(() => "");
            throw new Error("Snov search error " + revStart.status + ": " + errText.slice(0, 200));
          }
          continue;
        }
        const revData = (await revStart.json()) as { links?: { result?: string }; meta?: { task_hash?: string } };
        const revUrl = revData.links?.result ??
          (revData.meta?.task_hash
            ? `${SNOV_BASE}/v2/database-search/prospects/search-emails/result/${revData.meta.task_hash}`
            : null);
        if (!revUrl) continue;
        const revealed = await pollResult<{ status?: string; data?: SnovRevealRaw }>(revUrl, token, 4);
        const d = revealed.data;
        const email = d?.email ?? d?.emails?.[0]?.email ?? null;
        if (!email) continue;
        const fullName = [d?.first_name ?? p.first_name ?? "", d?.last_name ?? ""].join(" ").trim() || "Unknown";
        leads.push({
          id: crypto.randomUUID(),
          name: fullName,
          title: d?.position ?? p.job_title ?? "",
          company: d?.company?.name ?? p.company?.name ?? "",
          email,
          linkedin_url: d?.linkedin_url ?? null,
          city: null,
          country: p.location ?? null,
          seniority: null,
          headline: null,
        });
      } catch (err) {
        // Per-prospect reveal polling stays fail-soft, EXCEPT credit/auth
        // failures (401/402) which rotate the whole attempt to the next pair.
        if (isSnovCreditError(err)) throw err;
        continue;
      }
    }

    return { leads, total, provider: "snov" };
}

// ── Open-discovery domain enrichment (Task 6) ───────────────────────────────
// Step 0 findings (read 2026-10-12 from https://snov.io/api, "POST Domain
// search" section) — quoted pricing:
//   "Company info, emails and prospect profile requests[:] 1 credit per each
//   POST request. You won't be charged if you get no results."
//   "Prospect profile emails[:] 1 credit for every prospect profile with an
//   email."
// Confirmed contract used below:
// - POST https://api.snov.io/v2/domain-search/domain-emails/start with form
//   field `domain` (+ Bearer token) → { meta.task_hash, links.result }.
// - GET links.result (+ Bearer) → { status, data: [{ email }],
//   meta.total_count }. Result GETs are free; the POST is the cost event.
// - Pricing WAS confirmable, so this ships metered (not DISABLED).
// Spend-safety derived from the quote: the counter `spent` increments ONLY
// on a confirmed-paid cost event = a domain POST whose result returns ≥1
// email. Empty results are free ("You won't be charged if you get no
// results") → counter untouched + empty-stop. This function NEVER calls the
// per-prospect search-emails reveal endpoints, so each domain costs at most
// 1 credit. Fail-closed rotation: unlike searchSnovLeads (which rotates
// pairs on 402/401), the FIRST credit error ends the run with
// { exhausted: true } — no next-pair attempt. Non-credit failures throw
// (fail fast, exactly as before). Raw emails are never traced/logged here
// (counts only); Task 8 owns trace payloads.
export const OPEN_DISCOVERY_SPEND_CAP = 5;

export interface DomainEnrichment {
  domain: string;
  emails: { email: string; name?: string; title?: string }[];
}

export interface DomainEnrichmentResult {
  enriched: DomainEnrichment[];
  creditsUsed: number;
  exhausted: boolean;
}

export async function enrichDomains(
  domains: string[],
  opts?: { maxSpend?: number }
): Promise<DomainEnrichmentResult> {
  const cap = opts?.maxSpend ?? OPEN_DISCOVERY_SPEND_CAP;
  const pairs = getSnovCredentialPairs();
  if (pairs.length === 0) return { enriched: [], creditsUsed: 0, exhausted: true };
  // Fail-closed rotation, stateless: the run's starting pair rotates by
  // day-index (no persistence, no new env), so one exhausted first account
  // cannot permanently kill enrichment. The FIRST in-run credit error still
  // ends the run with { exhausted: true } — no cascade to the next pair.
  const startIndex = Math.floor(Date.now() / 86_400_000) % pairs.length;
  const creds = pairs[startIndex];
  const enriched: DomainEnrichment[] = [];
  let spent = 0;
  for (const domain of domains) {
    if (spent >= cap) return { enriched, creditsUsed: spent, exhausted: true };
    let token: string;
    try {
      token = await getSnovToken(creds);
    } catch (err) {
      if (isSnovCreditError(err)) return { enriched, creditsUsed: spent, exhausted: true };
      throw err;
    }
    const form = new URLSearchParams();
    form.append("domain", domain);
    const startRes = await fetch(`${SNOV_BASE}/v2/domain-search/domain-emails/start`, {
      method: "POST",
      headers: { Authorization: "Bearer " + token },
      body: form,
      signal: AbortSignal.timeout(15_000),
    });
    if (!startRes.ok) {
      const errText = await startRes.text().catch(() => "");
      const err = new Error("Snov search error " + startRes.status + ": " + errText.slice(0, 200));
      if (isSnovCreditError(err)) return { enriched, creditsUsed: spent, exhausted: true };
      throw err;
    }
    const startData = (await startRes.json()) as { links?: { result?: string }; meta?: { task_hash?: string } };
    const resultUrl =
      startData.links?.result ??
      (startData.meta?.task_hash ? `${SNOV_BASE}/v2/domain-search/domain-emails/result/${startData.meta.task_hash}` : null);
    if (!resultUrl) throw new Error("Snov search error: missing result URL");
    let result: { status?: string; data?: { email?: string }[] };
    try {
      result = await pollResult<{ status?: string; data?: { email?: string }[] }>(resultUrl, token, 4);
    } catch (err) {
      if (isSnovCreditError(err)) return { enriched, creditsUsed: spent, exhausted: true };
      throw err;
    }
    const emails = (result.data ?? [])
      .filter((d): d is { email: string } => typeof d?.email === "string" && d.email.length > 0)
      .map((d) => ({ email: d.email }));
    // Empty-stop: free (no charge per Step 0 quote) → remaining domains skipped.
    if (emails.length === 0) return { enriched, creditsUsed: spent, exhausted: true };
    // Confirmed-paid cost event: non-empty result → exactly 1 credit charged.
    spent += 1;
    enriched.push({ domain, emails });
  }
  return { enriched, creditsUsed: spent, exhausted: false };
}
