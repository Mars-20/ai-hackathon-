import "server-only";
import { scopedAdminQuery } from "@/lib/admin";
import type { AdminQueryDeps } from "./shared";

interface SignalRow {
  id: string | null;
  workspace_id: string | null;
  pack_id: string | null;
  tool_name: string | null;
  session_id: string | null;
  outcome: string | null;
  user_rating: string | null;
  verifier_accepted: boolean | null;
  latency_ms: number | null;
  cost_usd: number | string | null;
  created_at: string;
}

export interface ImprovementKpis {
  totalSignals: number;
  successRate: number | null;
  negativeFeedback: number;
  rejectedClaims: number;
  packsTracked: number;
}

export interface ImprovementTrendPoint {
  day: string;
  signals: number;
  successes: number;
  failures: number;
}

export interface PackTrend {
  packId: string;
  total: number;
  successRate: number | null;
  averageLatencyMs: number;
  failures: number;
  negativeFeedback: number;
}

export interface ImprovementOverview {
  kpis: ImprovementKpis;
  trends: ImprovementTrendPoint[];
  packs: PackTrend[];
}

export interface ImprovementSignalDto {
  id: string;
  workspaceId: string | null;
  packId: string | null;
  toolName: string | null;
  sessionId: string | null;
  outcome: string | null;
  userRating: string | null;
  verifierAccepted: boolean;
  latencyMs: number | null;
  costUsd: number | null;
  createdAt: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function toNumber(value: unknown): number | null {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value === "string") {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function asSignalRows(value: unknown): SignalRow[] {
  if (!Array.isArray(value)) return [];
  const out: SignalRow[] = [];
  for (const item of value) {
    if (!isRecord(item)) continue;
    const created = item["created_at"];
    if (typeof created !== "string") continue;
    // Drop malformed timestamps: the trend builder calls toISOString(),
    // which throws RangeError on an Invalid Date and would 500 the page.
    if (Number.isNaN(Date.parse(created))) continue;
    out.push({
      id: typeof item["id"] === "string" ? item["id"] : null,
      workspace_id:
        typeof item["workspace_id"] === "string" ? item["workspace_id"] : null,
      pack_id: typeof item["pack_id"] === "string" ? item["pack_id"] : null,
      tool_name:
        typeof item["tool_name"] === "string" ? item["tool_name"] : null,
      session_id:
        typeof item["session_id"] === "string" ? item["session_id"] : null,
      outcome: typeof item["outcome"] === "string" ? item["outcome"] : null,
      user_rating:
        typeof item["user_rating"] === "string" ? item["user_rating"] : null,
      verifier_accepted:
        typeof item["verifier_accepted"] === "boolean"
          ? item["verifier_accepted"]
          : null,
      latency_ms: toNumber(item["latency_ms"]),
      cost_usd: toNumber(item["cost_usd"]),
      created_at: created,
    });
  }
  return out;
}

function dayKey(iso: string): string {
  return new Date(iso).toISOString().slice(0, 10);
}

function round2(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function buildTrends(rows: SignalRow[]): ImprovementTrendPoint[] {
  const byDay = new Map<
    string,
    { signals: number; successes: number; failures: number }
  >();
  for (const row of rows) {
    const key = dayKey(row.created_at);
    const bucket = byDay.get(key) ?? {
      signals: 0,
      successes: 0,
      failures: 0,
    };
    bucket.signals += 1;
    if (row.outcome === "success") bucket.successes += 1;
    if (row.outcome === "failure") bucket.failures += 1;
    byDay.set(key, bucket);
  }
  return [...byDay.entries()]
    .map(([day, bucket]) => ({ day, ...bucket }))
    .sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : 0));
}

function buildPackTrends(rows: SignalRow[]): PackTrend[] {
  const byPack = new Map<
    string,
    {
      total: number;
      successes: number;
      failures: number;
      negative: number;
      latencySum: number;
      latencyCount: number;
    }
  >();
  for (const row of rows) {
    const packId = row.pack_id ?? "unknown";
    const bucket = byPack.get(packId) ?? {
      total: 0,
      successes: 0,
      failures: 0,
      negative: 0,
      latencySum: 0,
      latencyCount: 0,
    };
    bucket.total += 1;
    if (row.outcome === "success") bucket.successes += 1;
    if (row.outcome === "failure") bucket.failures += 1;
    if (row.user_rating === "negative") bucket.negative += 1;
    if (row.latency_ms !== null) {
      bucket.latencySum += row.latency_ms;
      bucket.latencyCount += 1;
    }
    byPack.set(packId, bucket);
  }
  return [...byPack.entries()]
    .map(([packId, bucket]) => ({
      packId,
      total: bucket.total,
      successRate:
        bucket.total > 0 ? round2(bucket.successes / bucket.total) : null,
      averageLatencyMs:
        bucket.latencyCount > 0
          ? Math.round(bucket.latencySum / bucket.latencyCount)
          : 0,
      failures: bucket.failures,
      negativeFeedback: bucket.negative,
    }))
    .sort((a, b) => b.total - a.total);
}

function summarize(rows: SignalRow[]): ImprovementOverview {
  const successes = rows.filter((r) => r.outcome === "success").length;
  const negative = rows.filter((r) => r.user_rating === "negative").length;
  const rejected = rows.filter((r) => r.verifier_accepted === false).length;
  const packs = buildPackTrends(rows);
  return {
    kpis: {
      totalSignals: rows.length,
      successRate: rows.length > 0 ? round2(successes / rows.length) : null,
      negativeFeedback: negative,
      rejectedClaims: rejected,
      packsTracked: packs.length,
    },
    trends: buildTrends(rows),
    packs,
  };
}

async function readSignals(
  deps: AdminQueryDeps,
  since: string,
  limit: number,
): Promise<SignalRow[]> {
  const { admin, userClient, service } = deps;
  if (admin.tier === "platform") {
    const res = await service
      .from("improvement_signals")
      .select(
        "id,workspace_id,pack_id,tool_name,session_id,outcome,user_rating,verifier_accepted,latency_ms,cost_usd,created_at",
      )
      .gte("created_at", since)
      // NULL workspace_id rows are never attributed to a workspace.
      .not("workspace_id", "is", null)
      .order("created_at", { ascending: true })
      .limit(limit);
    if (res.error) throw res.error;
    return asSignalRows(res.data);
  }
  const rowsUnknown: unknown = await scopedAdminQuery(
    userClient,
    "improvement_signals",
    admin.workspaceIds,
    (q) =>
      q
        .select(
          "id,workspace_id,pack_id,tool_name,session_id,outcome,user_rating,verifier_accepted,latency_ms,cost_usd,created_at",
        )
        .gte("created_at", since)
        .order("created_at", { ascending: true })
        .limit(limit),
  );
  return asSignalRows(rowsUnknown);
}

/**
 * GET /api/admin/improvement logic: the signal kpis, the daily trend and the
 * per pack performance over a trailing window (days clamped to 1..90,
 * default 7). The platform tier reads with the service-role client, the
 * workspace tier reads through the user client so RLS applies and only the
 * workspaces the admin belongs to are visible.
 */
export async function queryImprovementOverview(
  deps: AdminQueryDeps,
  days: number,
): Promise<ImprovementOverview> {
  const windowDays =
    Number.isFinite(days) && days >= 1 ? Math.min(days, 90) : 7;
  const since = new Date(
    Date.now() - windowDays * 24 * 60 * 60 * 1000,
  ).toISOString();
  const rows = await readSignals(deps, since, 10000);
  return summarize(rows);
}

/** The raw signal rows for the JSON download (Req 6.6). */
export async function queryImprovementSignals(
  deps: AdminQueryDeps,
  days: number,
  limit: number,
): Promise<ImprovementSignalDto[]> {
  const windowDays =
    Number.isFinite(days) && days >= 1 ? Math.min(days, 90) : 7;
  const since = new Date(
    Date.now() - windowDays * 24 * 60 * 60 * 1000,
  ).toISOString();
  const max = Number.isFinite(limit) ? Math.min(Math.max(limit, 1), 5000) : 1000;
  const rows = await readSignals(deps, since, max);
  return rows.map((row) => ({
    id: row.id ?? "",
    workspaceId: row.workspace_id,
    packId: row.pack_id,
    toolName: row.tool_name,
    sessionId: row.session_id,
    outcome: row.outcome,
    userRating: row.user_rating,
    verifierAccepted: row.verifier_accepted === true,
    latencyMs: row.latency_ms,
    costUsd: toNumber(row.cost_usd),
    createdAt: row.created_at,
  }));
}
