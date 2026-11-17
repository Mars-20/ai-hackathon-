// Unified Tools Gateway — analysis executors (spec v3 §4).
// Pure logic fns (db: GuardDb, userId: string, args) — NO @/ imports, NO
// call sites here (http.ts branches that CALL these land in Task 6a).
//
// Task 7 owns: empty-ids early return, partitionRowsByStartup, clampDepth,
// utcDayKey/bucketRowsByUtcDay, ANALYSIS_CONTEXT_CAP + truncateAnalysisContext.
import type { GuardDb } from "./tool-guard.ts";
import {
  PORTFOLIO_STARTUP_LIMIT,
  ReportToolError,
} from "./reporting.ts";

/**
 * Market-line predicate (spec §4 grounding): market-pattern lines MUST pass
 * URL-support against evidence-only rows. NOTE on the spec text: §4 writes
 * the pattern as /$|%|million|billion|market worth|http/ — a bare /$/ is a
 * zero-width end-anchor that matches EVERY line, which would block all
 * grounded claims. The gateway implements the evident intent (a literal
 * dollar sign, /\$|%|.../) per Ruling 11 (behavior wins over a stale
 * literal); the critic would otherwise refuse all output.
 */
export function isMarketLine(line: string): boolean {
  const stripped = line.replace(/\[[SAEDM]\d+\]/g, " ");
  return /\$|%|million|billion|market worth|http/i.test(stripped);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

// ── Market research evidence quality helpers ──────────────────────────────────

/** Source tiers as defined in market-research playbook §3. */
export type SourceTier = "T1" | "T2" | "T3";

/**
 * Classifies a source URL into the three evidence tiers.
 * T1 = government / official / academic; T2 = established research;
 * T3 = unverifiable aggregators and blog posts.
 *
 * Rules are allowlist-first: a URL not matching any T1/T2 pattern falls to T3.
 * Adding a new trusted domain: extend T1_DOMAINS or T2_DOMAINS only.
 */
export function classifySourceTier(sourceUrl: string): SourceTier {
  let host: string;
  try {
    host = new URL(sourceUrl).hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return "T3";
  }

  const T1_DOMAINS = new Set([
    "capmas.gov.eg",
    "data.worldbank.org",
    "api.worldbank.org",
    "imf.org",
    "data.imf.org",
    "fred.stlouisfed.org",
    "data.gov.eg",
    "oecd.org",
    "data.oecd.org",
    "census.gov",
    "eurostat.ec.europa.eu",
  ]);

  const T2_DOMAINS = new Set([
    "statista.com",
    "grandviewresearch.com",
    "marketsandmarkets.com",
    "idc.com",
    "gartner.com",
    "forrester.com",
    "magnitt.com",
    "wamda.com",
    "arabnet.me",
    "mckinsey.com",
    "deloitte.com",
    "pwc.com",
    "kpmg.com",
  ]);

  if (T1_DOMAINS.has(host)) return "T1";
  if (T2_DOMAINS.has(host)) return "T2";
  return "T3";
}

/**
 * Returns whether a source published_at date is within the freshness window.
 *
 * Freshness windows (market-research playbook §2 Rule 2):
 *   ≤ 24 months   → fresh
 *   25–36 months  → stale (warn, still cite)
 *   > 36 months   → expired (do not cite as current data)
 */
export type SourceFreshness = "fresh" | "stale" | "expired" | "unknown";

export function classifySourceFreshness(publishedAt: string | null | undefined): SourceFreshness {
  if (!publishedAt || publishedAt === "date unknown") return "unknown";
  const pubTime = new Date(publishedAt).getTime();
  if (Number.isNaN(pubTime)) return "unknown";
  const monthsAgo = (Date.now() - pubTime) / (1000 * 60 * 60 * 24 * 30.44);
  if (monthsAgo <= 24) return "fresh";
  if (monthsAgo <= 36) return "stale";
  return "expired";
}

/**
 * Returns true when an evidence row may back a numeric market claim.
 *
 * A row is citable for numbers when ALL of:
 *   1. grounding_status is "grounded" (not "unverified" or "quarantined")
 *   2. source_tier is T1 or T2 (not T3)
 *   3. source_freshness is "fresh" or "stale" (not "expired" or "unknown")
 *
 * T3 sources and expired sources may appear as narrative context only —
 * they cannot back a numeric market-line claim.
 */
export function isNumericallyCitable(row: {
  grounding_status: string | null | undefined;
  source_url: string | null | undefined;
  published_at: string | null | undefined;
}): boolean {
  if (row.grounding_status !== "grounded") return false;
  if (!row.source_url) return false;
  if (classifySourceTier(row.source_url) === "T3") return false;
  const freshness = classifySourceFreshness(row.published_at);
  return freshness === "fresh" || freshness === "stale";
}

function strField(row: Record<string, unknown>, key: string): string | null {
  const v = row[key];
  return typeof v === "string" ? v : null;
}

export interface EvidenceRow {
  startup_id: string;
  table: "decisions" | "assumptions" | "evidence" | "experiments";
  id: string;
  claim: string;
  source_url?: string | null;
}

/** Max tool-result context chars (spec §4). Overflow keeps the wire shape —
 * the caller suffixes result_summary with "[truncated]" and emits
 * trace(verification:{context_truncated:true}). */
export const ANALYSIS_CONTEXT_CAP = 60_000;

/** Explicit deep-ask signal (spec §4): raw user message must match. */
const DEEP_ASK_RE = /بعمق|deeply|مقارنة معمقة/i;

export type CompareDepth = "quick" | "deep";

/**
 * Server-side depth clamp (spec §4): defaults quick; deep ONLY when
 * args.depth==deep AND the raw user message carries an explicit deep ask
 * AND ids.length<=10. Otherwise quick. NOTE: every clamp (requested deep,
 * resolved quick) MUST emit trace(verification:{depth_clamped:true}) at the
 * call site (Task 6a http.ts) — this pure helper returns the depth only.
 */
export function clampDepth(
  args: { startup_ids: string[]; depth?: CompareDepth },
  rawMessage: string
): CompareDepth {
  if (
    args.depth === "deep" &&
    DEEP_ASK_RE.test(rawMessage) &&
    args.startup_ids.length <= 10
  ) {
    return "deep";
  }
  return "quick";
}

/**
 * In-memory per-startup partition: keep rows whose startup is in ids,
 * preserving input order. Foreign/missing rows are dropped (the caller
 * reports them via excluded_count only — never foreign uuids outward).
 */
export function partitionRowsByStartup(rows: EvidenceRow[], ids: string[]): EvidenceRow[] {
  const keep = new Set(ids);
  return rows.filter((row) => keep.has(row.startup_id));
}

/**
 * UTC calendar-day key (YYYY-MM-DD). Wall-clock-independent: toISOString is
 * always UTC, so DST transitions and local timezones cannot shift buckets.
 * Fail-closed (M1): unparseable timestamps throw ReportToolError instead of
 * leaking a raw RangeError from toISOString.
 */
export function utcDayKey(value: string | Date | number): string {
  const time = new Date(value).getTime();
  if (Number.isNaN(time)) {
    throw new ReportToolError(
      "INVALID_INPUT",
      "invalid timestamp for UTC day bucket (expected ISO string, Date, or epoch ms)"
    );
  }
  return new Date(time).toISOString().slice(0, 10);
}

/**
 * Bucket rows by UTC day via a timestamp accessor. Seeds straddling midnight
 * UTC land in different buckets; same-UTC-day seeds share one bucket even
 * across DST transitions.
 */
export function bucketRowsByUtcDay<T>(
  rows: T[],
  getTimestamp: (row: T) => string | Date | number
): Record<string, T[]> {
  const buckets: Record<string, T[]> = {};
  for (const row of rows) {
    const day = utcDayKey(getTimestamp(row));
    const list = buckets[day];
    if (list) list.push(row);
    else buckets[day] = [row];
  }
  return buckets;
}

export interface TruncatedSummary {
  result_summary: string;
  context_truncated: boolean;
}

/**
 * 60k cap enforcement: overflow truncates to ANALYSIS_CONTEXT_CAP chars with
 * a "[truncated]" suffix and flags context_truncated (caller traces
 * verification:{context_truncated:true}); at-or-under-cap passes through.
 */
export function truncateAnalysisContext(summary: string): TruncatedSummary {
  if (summary.length <= ANALYSIS_CONTEXT_CAP) {
    return { result_summary: summary, context_truncated: false };
  }
  return {
    result_summary: `${summary.slice(0, ANALYSIS_CONTEXT_CAP)}[truncated]`,
    context_truncated: true,
  };
}

export interface CollectedEvidence {
  rows: EvidenceRow[];
  excluded_count: number;
}

/** Claim text per source table (decisions→rationale, assumptions→statement,
 * evidence→claim, experiments→type/status line). */
function claimFor(table: EvidenceRow["table"], row: Record<string, unknown>): string {
  switch (table) {
    case "decisions":
      return strField(row, "rationale") ?? "";
    case "assumptions":
      return strField(row, "statement") ?? "";
    case "evidence":
      return strField(row, "claim") ?? "";
    case "experiments": {
      const type = strField(row, "type") ?? "experiment";
      const status = strField(row, "status") ?? "";
      return status.length > 0 ? `${type} (${status})` : type;
    }
  }
}

/**
 * compare_projects evidence read: single IN(startup_ids) query per table
 * (never N round-trips). Foreign/missing ids are EXCLUDED with
 * excluded_count ONLY — never foreign uuids in cards or trace (no oracle).
 * [S#] numbering is over included-only ids in input order (caller-side).
 */
export async function collectReportEvidence(
  db: GuardDb,
  userId: string,
  args: { startup_ids: string[] }
): Promise<CollectedEvidence> {
  if (args.startup_ids.length === 0) return { rows: [], excluded_count: 0 };
  const requested = args.startup_ids;

  const { data: memberships, error: memberError } = await db
    .from("workspace_members")
    .select("workspace_id")
    .eq("user_id", userId)
    .all();
  if (memberError) throw memberError;
  const mine: string[] = [];
  if (Array.isArray(memberships)) {
    for (const m of memberships) {
      if (isRecord(m) && typeof m.workspace_id === "string") mine.push(m.workspace_id);
    }
  }

  const { data: startupData, error: startupError } = await db
    .from("startups")
    .select("id,workspace_id")
    .in("id", requested)
    .all();
  if (startupError) throw startupError;
  const included: string[] = [];
  if (Array.isArray(startupData)) {
    for (const s of startupData) {
      if (
        isRecord(s) &&
        typeof s.id === "string" &&
        typeof s.workspace_id === "string" &&
        requested.includes(s.id) &&
        mine.includes(s.workspace_id)
      ) {
        included.push(s.id);
      }
    }
  }
  const excluded_count = requested.length - included.length;
  // C2: all-foreign ids → included=[] → PostgREST `in=()` is a 400 (surfaces
  // as a 500 to chat). Early-return the empty shape; excluded_count carries
  // the denial, and no child-table IN () read is ever emitted.
  if (included.length === 0) return { rows: [], excluded_count };

  async function inRows(
    table: EvidenceRow["table"],
    columns: string
  ): Promise<EvidenceRow[]> {
    // C1: evidence has NO created_at column (schema 0000:89-101) — only
    // collected_at. Order per table so live PostgREST reads succeed.
    const orderColumn = table === "evidence" ? "collected_at" : "created_at";
    const { data, error } = await db
      .from(table)
      .select(columns)
      .in("startup_id", included)
      .order(orderColumn, { ascending: false })
      .all();
    if (error) throw error;
    const out: EvidenceRow[] = [];
    if (Array.isArray(data)) {
      for (const row of data) {
        if (!isRecord(row)) continue;
        const sid = strField(row, "startup_id");
        const id = strField(row, "id");
        if (sid === null || id === null) continue;
        if (!included.includes(sid)) continue;
        out.push({
          startup_id: sid,
          table,
          id,
          claim: claimFor(table, row),
          source_url: table === "evidence" ? strField(row, "source_url") : null,
        });
      }
    }
    return out;
  }

  const [decisions, assumptions, evidence, experiments] = await Promise.all([
    inRows("decisions", "id,startup_id,rationale,created_at"),
    inRows("assumptions", "id,startup_id,statement,created_at"),
    inRows("evidence", "id,startup_id,claim,source_url,collected_at"),
    inRows("experiments", "id,startup_id,type,status,created_at"),
  ]);
  return { rows: [...decisions, ...assumptions, ...evidence, ...experiments], excluded_count };
}

export interface PortfolioStatus {
  summary_text: string;
  citations: Array<{ kind: string; id: string; label: string }>;
  /** All matched startups across workspaces (ignores LIMIT 50). */
  total_count: number;
  /** returned < total_count only — set when the 50-row cap dropped workspaces. */
  truncated: boolean;
}

/**
 * get_portfolio_status: workspace-gated read (NOT chat owner_id prefilter —
 * split documented in spec §4). Prose + [S#] citations over included
 * startups; grounding/critic application lands in Task 6a/6c.
 */
export async function getPortfolioStatus(
  db: GuardDb,
  userId: string
): Promise<PortfolioStatus> {
  const { data: memberships, error: memberError } = await db
    .from("workspace_members")
    .select("workspace_id")
    .eq("user_id", userId)
    .all();
  if (memberError) throw memberError;
  const workspaceIds: string[] = [];
  if (Array.isArray(memberships)) {
    for (const m of memberships) {
      if (isRecord(m) && typeof m.workspace_id === "string") workspaceIds.push(m.workspace_id);
    }
  }
  if (workspaceIds.length === 0) return { summary_text: "", citations: [], total_count: 0, truncated: false };

  const { data: startupData, error: startupError } = await db
    .from("startups")
    .select("id,name,stage,updated_at")
    .in("workspace_id", workspaceIds)
    .order("updated_at", { ascending: false })
    .limit(PORTFOLIO_STARTUP_LIMIT)
    .all();
  if (startupError) throw startupError;

  // total_count counts ALL matched startups beyond LIMIT 50 via a separate
  // count query (same gate, no limit/order), so `truncated` is reachable.
  const { data: countData, error: countError } = await db
    .from("startups")
    .select("id")
    .in("workspace_id", workspaceIds)
    .all();
  if (countError) throw countError;
  const total_count = Array.isArray(countData) ? countData.length : 0;
  const briefs: Array<{ id: string; name: string; stage: string }> = [];
  if (Array.isArray(startupData)) {
    for (const s of startupData) {
      if (isRecord(s) && typeof s.id === "string") {
        briefs.push({
          id: s.id,
          name: typeof s.name === "string" ? s.name : "",
          stage: typeof s.stage === "string" ? s.stage : "",
        });
      }
    }
  }
  const citations = briefs.map((b, i) => ({ kind: "S", id: b.id, label: `S${i + 1}` }));
  const summary_text = briefs
    .map((b, i) => `[S${i + 1}] ${b.name} (${b.stage || "unknown stage"})`)
    .join("; ");
  const returned = briefs.length;
  return {
    summary_text: briefs.length > 0 ? `Portfolio status: ${summary_text}` : "",
    citations,
    total_count,
    truncated: returned < total_count,
  };
}
