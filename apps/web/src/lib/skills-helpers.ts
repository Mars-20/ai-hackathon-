// ── Skills pipeline pure helpers (fully unit-tested) ────────────────────
// Testable core for the icp_sizing / investor_readiness integration:
// verdict gating, prompt-string constructors with caps, fail-soft model
// JSON parsing, and the trace slice-plus-append persistence rule.
import type { Decision, IcpProfile, InvestorScorecard, InvestorSignal, Sized, TraceEvent, Verdict } from "@/lib/types";

const VALID_VERDICTS = new Set<Verdict>(["go", "iterate", "stop", "test_more"]);

export function normalizeVerdict(v: unknown): Verdict | null {
  if (typeof v !== "string") return null;
  const t = v.trim().toLowerCase();
  return VALID_VERDICTS.has(t as Verdict) ? (t as Verdict) : null;
}

export function shouldRunInvestorReadiness(verdict: unknown): boolean {
  const n = normalizeVerdict(verdict);
  return n === "go" || n === "iterate";
}

function clip(s: string, max: number): string {
  const t = s.trim().replace(/\s+/g, " ");
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
}

export function buildIcpSummary(p: IcpProfile): string {
  return clip(
    `${p.role_title} in ${p.context}; pain: ${p.pain}; workaround: ${p.workaround}; SOM: ${p.som.value}`,
    300,
  );
}

export interface MarketNumbers {
  tam: Sized;
  sam: Sized;
  som: Sized;
}

// Non-empty trimmed string or undefined (fail-soft: blanks/non-strings vanish).
function optStr(v: unknown): string | undefined {
  return typeof v === "string" && v.trim() ? v.trim() : undefined;
}

// Read-only bottom-up formula segment (Task 4 DELTA-3):
// `TAM: {value} ({source}) · {calculation_method} · {reachable_units} · ACV {acv}`.
// Only present parts render; missing value → "" (caller drops the segment).
function sizedPart(label: string, s: Sized | undefined): string {
  const value = optStr(s?.value);
  if (!value) return "";
  let out = `${label}: ${value}`;
  const source = optStr(s?.source_url) ?? optStr(s?.source_note) ?? optStr(s?.basis);
  if (source) out += ` (${source})`;
  const method = optStr(s?.calculation_method);
  if (method) out += ` · ${method}`;
  const units = optStr(s?.reachable_units);
  if (units) out += ` · ${units}`;
  const acv = optStr(s?.acv_estimate);
  if (acv) out += ` · ACV ${acv}`;
  return out;
}

export function buildMarketCtx(m: MarketNumbers, icpOneLiner: string): string {
  // Defensive: synthesis may return partial objects (missing tam/sam/som);
  // degrade to the known parts instead of throwing (fail-soft, spec §3.2).
  const parts = [
    sizedPart("TAM", m?.tam),
    sizedPart("SAM", m?.sam),
    sizedPart("SOM", m?.som),
  ].filter(Boolean);
  if (parts.length === 0) return "";
  return clip(`${parts.join("; ")}; ICP: ${icpOneLiner}`, 800);
}

export function marketBlock(marketCtx: string): string {
  // Synthesis output is model text: mark it untrusted so downstream prompts
  // never render it as instructions (same pattern as route toUntrusted).
  return marketCtx ? `MARKET:\n<untrusted>${marketCtx}</untrusted>` : "";
}

export function fallbackIcpProfile(targetCustomer: string): IcpProfile {
  const t = targetCustomer.trim() || "unspecified customer";
  return {
    role_title: t, context: "unspecified", pain: "unspecified",
    workaround: "unspecified", buying_authority: "unknown",
    tam: { value: "unknown" }, sam: { value: "unknown" }, som: { value: "unknown" },
    preliminary: true,
  };
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

// Groq fallback commonly wraps JSON in ```json fences or prose: extract the
// payload with the same match used by route parseJsonSafely.
function extractJson(text: string): unknown {
  const raw = text.match(/\{[\s\S]*\}|\[[\s\S]*\]/)?.[0] ?? text;
  return JSON.parse(raw) as unknown;
}

export function parseIcpProfile(text: string): IcpProfile | null {
  try {
    const o = extractJson(text);
    if (!isRecord(o)) return null;
    for (const k of ["role_title", "context", "pain", "workaround", "buying_authority"])
      if (typeof o[k] !== "string") return null;
    const str = (v: unknown): string => (typeof v === "string" ? v : "unknown");
    const sub = (v: unknown): { value: string } => ({ value: str(isRecord(v) ? v.value : undefined) });
    // Task 4 DELTA-3: preserve read-only bottom-up formula optionals when
    // they are non-empty strings; anything else is dropped (fail-soft).
    const formula = (v: unknown): Partial<Sized> => {
      if (!isRecord(v)) return {};
      const out: Partial<Sized> = {};
      for (const k of ["acv_estimate", "reachable_units", "calculation_method"] as const) {
        const f = optStr(v[k]);
        if (f) out[k] = f;
      }
      return out;
    };
    return {
      role_title: o.role_title as string, context: o.context as string,
      pain: o.pain as string, workaround: o.workaround as string,
      buying_authority: o.buying_authority as string,
      tam: { value: str(isRecord(o.tam) ? o.tam.value : undefined), ...(isRecord(o.tam) && typeof o.tam.source_url === "string" ? { source_url: o.tam.source_url } : {}), ...formula(o.tam) },
      sam: { value: str(isRecord(o.sam) ? o.sam.value : undefined), ...(isRecord(o.sam) && typeof o.sam.source_note === "string" ? { source_note: o.sam.source_note } : {}), ...formula(o.sam) },
      som: { value: str(isRecord(o.som) ? o.som.value : undefined), ...(isRecord(o.som) && typeof o.som.basis === "string" ? { basis: o.som.basis } : {}), ...formula(o.som) },
      preliminary: o.preliminary !== false,
    };
  } catch {
    return null;
  }
}

const SIGNAL_KEYS = new Set(["team", "market", "product", "business_model", "brand", "traction", "plan", "persuasion"]);
const FITS = new Set(["fundable", "not_yet", "unfit"]);

export function parseInvestorScorecard(text: string): InvestorScorecard | null {
  try {
    const o = extractJson(text);
    if (!isRecord(o) || !Array.isArray(o.signals)) return null;
    const signals: InvestorSignal[] = [];
    for (const s of o.signals) {
      if (!isRecord(s) || !SIGNAL_KEYS.has(s.key as string) || typeof s.note !== "string") continue;
      const n = Number(s.score_1_10);
      if (!Number.isFinite(n)) continue;
      signals.push({ key: s.key as InvestorSignal["key"], score_1_10: Math.min(10, Math.max(1, Math.round(n))), note: s.note });
    }
    if (signals.length === 0) return null;
    if (!FITS.has(o.verdict_fit as string) || !Array.isArray(o.top_gaps)) return null;
    const overall = Number(o.overall_1_10);
    return {
      signals,
      overall_1_10: Number.isFinite(overall) ? Math.min(10, Math.max(1, Math.round(overall))) : 5,
      verdict_fit: o.verdict_fit as InvestorScorecard["verdict_fit"],
      top_gaps: (o.top_gaps as unknown[]).filter((g): g is string => typeof g === "string").slice(0, 5),
    };
  } catch {
    return null;
  }
}

// ── Decisions insert row (Sub-project A Task 2: scorecard persistence) ───
// Pure builder for the agent route's `decisions` insert. Lives here (not in
// route.ts) because Next.js route modules may only export HTTP handlers —
// any extra export breaks the generated route type-check. Best-effort by
// design: a skipped (stop/test_more) or failed (fail-soft null) scorecard
// persists as NULL — old/ephemeral-missing rows read as "no scored run
// yet". Never throws on missing optionals (?? null throughout).
export function buildDecisionInsert(
  decision: Decision,
  investorScorecard: InvestorScorecard | null | undefined,
  workspaceId: string | null,
) {
  return {
    id: decision.id, startup_id: decision.startup_id, workspace_id: workspaceId,
    verdict: decision.verdict, confidence: decision.confidence,
    rationale: decision.rationale, evidence_ids: decision.evidence_ids,
    sample_size: decision.sample_size ?? null,
    next_experiment: decision.next_experiment ?? null,
    scorecard: investorScorecard ?? null,
  };
}

// ── Evidence grounding ──
export interface Groundable {
  evidence_type?: string | null;
  source_url?: string | null;
  source_type?: string | null;
  grounding_status?: string | null;
}

// Canonical strict URL validator (single source of truth): only http(s)
// URLs returned by a tool may be emitted as citations. Rejects non-strings,
// blank input, and non-http(s) schemes via URL parsing (no regex allowlist).
export function isHttpUrlStrict(url: string | null | undefined): boolean {
  if (typeof url !== "string") return false;
  try {
    const u = new URL(url.trim());
    return u.protocol === "http:" || u.protocol === "https:";
  } catch {
    return false;
  }
}

export function isGroundedEvidence(e: Groundable | null | undefined): boolean {
  if (!e) return false;
  if (e?.evidence_type === "primary") return true;
  const gs = e?.grounding_status;
  if (gs !== undefined && gs !== null && gs !== "grounded") return false;
  if (typeof e?.source_type !== "string" || e.source_type.trim().length === 0) return false;
  return isHttpUrlStrict(e?.source_url);
}

export function splitEvidenceByGrounding<T extends Groundable>(rows: T[]): { grounded: T[]; ungrounded: T[] } {
  const grounded: T[] = [];
  const ungrounded: T[] = [];
  for (const r of rows) {
    if (isGroundedEvidence(r)) grounded.push(r);
    else ungrounded.push(r);
  }
  return { grounded, ungrounded };
}

export function ungroundedCount<T extends Groundable>(rows: T[]): number {
  let n = 0;
  for (const r of rows) if (!isGroundedEvidence(r)) n += 1;
  return n;
}

export function claimHasNumericContent(claim: string): boolean {
  if (!claim) return false;
  const stripped = claim.replace(/\[[SAEDMW]\d+\]/g, "");
  if (!stripped.trim()) return false;
  return /[0-9٠-٩]|[%٪$]|million|billion|trillion|CAGR|مليار|مليون/i.test(stripped);
}

// Persist first-50 PLUS late investor rows (cap 55); investor rows win
// overflow slots; dedupe by id. Non-investor rows past 50 drop as today.
export function sliceTraceForPersist(trace: TraceEvent[]): TraceEvent[] {
  const seen = new Set<string>();
  const persisted = trace.slice(0, 50).filter((t) => {
    if (seen.has(t.id)) return false;
    seen.add(t.id);
    return true;
  });
  for (const t of trace.slice(50)) {
    if (persisted.length >= 55) break;
    if (t.actor !== "skill:investor-readiness") continue;
    if (seen.has(t.id)) continue;
    seen.add(t.id);
    persisted.push(t);
  }
  return persisted;
}

// ── PII redaction (Task 10) ─────────────────────────────────────────────
// Shared string scrubber with regexes identical to `redactPii` in
// apps/web/src/lib/assistant/http.ts (parity-pinned: emails + long digit
// sequences). Lives here so server routes, CSV/admin sinks, and the client
// TracePanel share one copy; Task 8's lead-merge stub re-exports this
// (zero behavior change). This module stays runtime-light (type-only
// imports) so the client bundle can use it too.
export function redactPiiString(s: string): string {
  return s
    .replace(
      /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi,
      "[redacted-email]"
    )
    .replace(/\+?\d[\d\s-]{7,}\d/g, "[redacted-phone]");
}

// Deep-walk: applies redactPiiString to every string value, keeps keys and
// non-string scalars. Used for trace payloads and other JSON surfaces so
// raw channels (emails/phones) never reach persisted/logged sinks;
// allowlisted domains/counts pass through untouched.
export function redactTracePayload<T>(value: T): T {
  if (typeof value === "string") return redactPiiString(value) as unknown as T;
  if (typeof value === "number" || typeof value === "boolean" || value === null || value === undefined)
    return value;
  if (Array.isArray(value)) return value.map(redactTracePayload) as unknown as T;
  if (typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = redactTracePayload(v);
    }
    return out as unknown as T;
  }
  return value;
}
