// Unified Tools Gateway — analysis executors (spec v3 §4).
// Pure logic fns (db: GuardDb, userId: string, args) — NO @/ imports, NO
// call sites here (http.ts branches that CALL these land in Task 6a).
//
// Task-7 red depends on ABSENCE here: NO empty-ids early return, NO
// partitionRowsByStartup, NO clampDepth, NO ANALYSIS_CONTEXT_CAP — Task 7
// owns all four and extends this module.
import type { GuardDb } from "./tool-guard.ts";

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
  if (workspaceIds.length === 0) return { summary_text: "", citations: [] };

  const { data: startupData, error: startupError } = await db
    .from("startups")
    .select("id,name,stage,updated_at")
    .in("workspace_id", workspaceIds)
    .order("updated_at", { ascending: false })
    .all();
  if (startupError) throw startupError;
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
  return {
    summary_text: briefs.length > 0 ? `Portfolio status: ${summary_text}` : "",
    citations,
  };
}
