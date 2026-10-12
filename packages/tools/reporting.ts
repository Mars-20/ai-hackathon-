// Unified Tools Gateway — reporting executors (spec v3 §3).
// Pure logic fns (db: GuardDb, userId: string, args) — NO @/ imports, NO
// call sites here (http.ts branches that CALL these land in Task 6a).
//
// Return shapes per spec §3: link/CSV fns return {url}; portfolio summary
// returns {summary_text, table, total, returned, truncated} with
// total = matched startups, returned = included startups,
// truncated = returned<total ONLY (GW4: the dead row-cap clause is gone).
import type { GuardDb } from "./tool-guard.ts";

/** Caps live ONLY here (spec §3): 50 startups, 5000 CSV rows total. */
export const PORTFOLIO_STARTUP_LIMIT = 50;
export const PORTFOLIO_ROW_CAP = 5000;

/** Per-startup child-query caps (evidence 10/id × 10 ids fits global 100). */
export const PER_STARTUP_CAPS = {
  decisions: 5,
  assumptions: 10,
  evidence: 10,
  experiments: 10,
} as const;

export type ReportToolCode = "NOT_FOUND" | "INVALID_INPUT";

/** Deterministic tool failure (foreign/missing id): caller renders a
 * deterministic error card (NOT_FOUND), never a dead link. */
export class ReportToolError extends Error {
  readonly code: ReportToolCode;
  constructor(code: ReportToolCode, message: string) {
    super(message);
    this.name = "ReportToolError";
    this.code = code;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function strField(row: Record<string, unknown>, key: string): string | null {
  const v = row[key];
  return typeof v === "string" ? v : null;
}

/**
 * Existence + ownership check (spec §3: foreign/missing → NOT_FOUND, no dead
 * link). Reads via the workspace gate (route.ts:234-243 precedent): the row
 * must belong to a workspace the caller joins. NULL-workspace rows are
 * excluded (no NULL-inclusion divergence — needs a migration first).
 */
async function assertReadableStartup(
  db: GuardDb,
  userId: string,
  startupId: string
): Promise<{ id: string; workspace_id: string }> {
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
  const { data, error } = await db
    .from("startups")
    .select("id,owner_id,workspace_id")
    .eq("id", startupId)
    .maybeSingle();
  if (error) throw error;
  if (
    isRecord(data) &&
    typeof data.id === "string" &&
    typeof data.workspace_id === "string" &&
    mine.includes(data.workspace_id)
  ) {
    return { id: data.id, workspace_id: data.workspace_id };
  }
  throw new ReportToolError("NOT_FOUND", `startup not found: ${startupId}`);
}

/**
 * get_report_link: unprefixed URL (ActionCards `withLocale` prepends the
 * locale; a prefixed return would double to /en/ar/... 404). Regression:
 * returned URL never starts with /en/ or /ar/ (pinned by test).
 */
export async function getReportLink(
  db: GuardDb,
  userId: string,
  args: { startup_id: string }
): Promise<{ url: string }> {
  const row = await assertReadableStartup(db, userId, args.startup_id);
  return { url: `/reports/${row.id}` };
}

/**
 * export_startup_csv: deep link to the thin export route (Content-Disposition
 * filename travels via the route header, never via a `filename` card field).
 */
export async function exportStartupCsv(
  db: GuardDb,
  userId: string,
  args: { startup_id: string }
): Promise<{ url: string }> {
  const row = await assertReadableStartup(db, userId, args.startup_id);
  return { url: `/api/reports/${row.id}/export?format=csv` };
}

/** Workspace ids for the portfolio gate (route.ts:234-243 precedent). */
async function workspaceIdsFor(db: GuardDb, userId: string): Promise<string[]> {
  const { data, error } = await db
    .from("workspace_members")
    .select("workspace_id")
    .eq("user_id", userId)
    .all();
  if (error) throw error;
  const ids: string[] = [];
  if (Array.isArray(data)) {
    for (const m of data) {
      if (isRecord(m) && typeof m.workspace_id === "string") ids.push(m.workspace_id);
    }
  }
  return ids;
}

export interface PortfolioTable {
  columns: string[];
  rows: string[][];
}

export interface PortfolioSummary {
  summary_text: string;
  table: PortfolioTable;
  total: number;
  returned: number;
  truncated: boolean;
}

interface StartupBrief {
  id: string;
  name: string;
  stage: string;
}

/**
 * get_portfolio_summary: 1 limited startups query (ORDER BY updated_at DESC
 * LIMIT 50) + 1 unbounded count query (total matched) + 4 batched IN queries,
 * never per-startup N+1. Text carries [S#] per claim
 * over included-only startups in read order.
 */
export async function getPortfolioSummary(
  db: GuardDb,
  userId: string
): Promise<PortfolioSummary> {
  const empty: PortfolioSummary = {
    summary_text: "",
    table: { columns: ["name", "stage", "verdict", "confidence", "evidence", "experiments"], rows: [] },
    total: 0,
    returned: 0,
    truncated: false,
  };
  const workspaceIds = await workspaceIdsFor(db, userId);
  if (workspaceIds.length === 0) return empty;

  const { data: startupData, error: startupError } = await db
    .from("startups")
    .select("id,name,stage,updated_at")
    .in("workspace_id", workspaceIds)
    .order("updated_at", { ascending: false })
    .limit(PORTFOLIO_STARTUP_LIMIT)
    .all();
  if (startupError) throw startupError;
  // I1: total counts ALL matched startups beyond LIMIT 50 via a separate
  // count query (same gate, no limit/order), so `truncated` is reachable.
  // Extra read (2 startups queries + 4 batched IN) is the review-approved
  // cost of real total/truncated semantics per spec §3.
  const { data: countData, error: countError } = await db
    .from("startups")
    .select("id")
    .in("workspace_id", workspaceIds)
    .all();
  if (countError) throw countError;
  const total = Array.isArray(countData) ? countData.length : 0;
  const briefs: StartupBrief[] = [];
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
  if (briefs.length === 0) return { ...empty, total };
  const ids = briefs.map((b) => b.id);

  async function inRows(table: string, columns: string): Promise<Record<string, unknown>[]> {
    // C1: evidence has NO created_at column (schema 0000:89-101) — only
    // collected_at. Order/select per table so live PostgREST reads succeed.
    const orderColumn = table === "evidence" ? "collected_at" : "created_at";
    const { data, error } = await db
      .from(table)
      .select(columns)
      .in("startup_id", ids)
      .order(orderColumn, { ascending: false })
      .all();
    if (error) throw error;
    if (!Array.isArray(data)) return [];
    return data.filter(isRecord);
  }

  const [decisions, evidence, experiments] = await Promise.all([
    inRows("decisions", "id,startup_id,verdict,confidence,created_at"),
    inRows("evidence", "id,startup_id,collected_at"),
    inRows("experiments", "id,startup_id,status,created_at"),
  ]);

  const latestVerdict = new Map<string, { verdict: string; confidence: string }>();
  for (const d of decisions) {
    const sid = strField(d, "startup_id");
    if (sid !== null && !latestVerdict.has(sid)) {
      latestVerdict.set(sid, {
        verdict: strField(d, "verdict") ?? "",
        confidence: strField(d, "confidence") ?? "",
      });
    }
  }
  const evidenceCount = new Map<string, number>();
  for (const e of evidence) {
    const sid = strField(e, "startup_id");
    if (sid !== null) evidenceCount.set(sid, (evidenceCount.get(sid) ?? 0) + 1);
  }
  const experimentCount = new Map<string, number>();
  for (const x of experiments) {
    const sid = strField(x, "startup_id");
    if (sid !== null) experimentCount.set(sid, (experimentCount.get(sid) ?? 0) + 1);
  }

  const columns = ["name", "stage", "verdict", "confidence", "evidence", "experiments"];
  const rows: string[][] = [];
  const claims: string[] = [];
  briefs.forEach((b, i) => {
    const marker = `[S${i + 1}]`;
    const v = latestVerdict.get(b.id) ?? { verdict: "", confidence: "" };
    rows.push([
      b.name,
      b.stage,
      v.verdict,
      v.confidence,
      String(evidenceCount.get(b.id) ?? 0),
      String(experimentCount.get(b.id) ?? 0),
    ]);
    claims.push(`${marker} ${b.name} (${b.stage || "unknown stage"})`);
  });

  const returned = briefs.length;
  // GW4: truncated = returned < total ONLY. The `rows.length >=
  // PORTFOLIO_ROW_CAP` disjunct was dead (rows == briefs <= LIMIT 50, never
  // near the 5000 CSV cap) and is deleted; the suite pins the semantics.
  const truncated = returned < total;
  return {
    summary_text: `Portfolio: ${returned} project${returned === 1 ? "" : "s"} — ${claims.join("; ")}`,
    table: { columns, rows },
    total,
    returned,
    truncated,
  };
}

/**
 * export_portfolio_csv: deep link to the static portfolio route (static
 * `portfolio` segment takes precedence over [startupId]; NOT
 * /api/reports/export which would 400 as startupId="export").
 */
export async function exportPortfolioCsv(
  _db: GuardDb,
  _userId: string
): Promise<{ url: string }> {
  return { url: "/api/reports/portfolio/export?scope=all&format=csv" };
}
