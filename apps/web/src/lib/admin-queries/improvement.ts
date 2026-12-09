import "server-only";
import { scopedAdminQuery, type AdminQueryBuilder } from "@/lib/admin";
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
  message_id?: string | null;
}

interface FeedbackRow {
  workspace_id: string | null;
  message_id: string | null;
  rating: "positive" | "negative";
  updated_at: string;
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
}

export interface ImprovementOverview {
  kpis: ImprovementKpis;
  trends: ImprovementTrendPoint[];
  packs: PackTrend[];
  weeklyReports: WeeklyReportSummary[];
}

export interface WeeklyReportSummary {
  workspaceId: string | null;
  rangeStart: string;
  rangeEnd: string;
  generatedAt: string;
  totalSignals: number;
  successRate: number | null;
  negativeFeedback: number;
}

export interface ImprovementSignalDto {
  id: string;
  workspaceId: string | null;
  packId: string | null;
  toolName: string | null;
  messageId: string | null;
  outcome: string | null;
  userRating: string | null;
  verifierAccepted: boolean;
  latencyMs: number | null;
  costUsd: number | null;
  createdAt: string;
}

export interface ImprovementFeedbackDto {
  workspaceId: string | null;
  rating: "positive" | "negative";
  updatedAt: string;
}

export interface ImprovementExport {
  signals: ImprovementSignalDto[];
  feedback: ImprovementFeedbackDto[];
  truncated: boolean;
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
      message_id: typeof item["message_id"] === "string" ? item["message_id"] : null,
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
      latencySum: 0,
      latencyCount: 0,
    };
    bucket.total += 1;
    if (row.outcome === "success") bucket.successes += 1;
    if (row.outcome === "failure") bucket.failures += 1;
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
    }))
    .sort((a, b) => b.total - a.total);
}

function summarize(
  rows: SignalRow[],
  feedback: FeedbackRow[],
  weeklyReports: WeeklyReportSummary[],
): ImprovementOverview {
  const executionRows = rows.filter((row) => row.user_rating === null);
  const successes = executionRows.filter((r) => r.outcome === "success").length;
  const feedbackMessages = new Set(
    feedback.flatMap((row) => (row.message_id ? [row.message_id] : [])),
  );
  const legacyNegative = rows.filter(
    (row) => row.user_rating === "negative" &&
      (!row.message_id || !feedbackMessages.has(row.message_id)),
  ).length;
  const negative =
    feedback.filter((row) => row.rating === "negative").length + legacyNegative;
  const rejected = executionRows.filter((r) => r.verifier_accepted === false).length;
  const packs = buildPackTrends(executionRows);
  return {
    kpis: {
      totalSignals: executionRows.length,
      successRate:
        executionRows.length > 0 ? round2(successes / executionRows.length) : null,
      negativeFeedback: negative,
      rejectedClaims: rejected,
      packsTracked: packs.length,
    },
    trends: buildTrends(executionRows),
    packs,
    weeklyReports,
  };
}

const PAGE_SIZE = 1000;

async function readSignals(
  deps: AdminQueryDeps,
  since: string,
  limit = Number.POSITIVE_INFINITY,
  newestFirst = false,
  signalKind: "all" | "execution" | "feedback" = "all",
): Promise<SignalRow[]> {
  const { admin, userClient, service } = deps;
  const rows: SignalRow[] = [];
  for (let offset = 0; offset < limit; offset += PAGE_SIZE) {
    const count = Math.min(PAGE_SIZE, limit - offset);
    let page: unknown;
    if (admin.tier === "platform") {
      let query: AdminQueryBuilder = (service
        .from("improvement_signals")
        .select(
          "id,workspace_id,pack_id,tool_name,session_id,message_id,outcome,user_rating,verifier_accepted,latency_ms,cost_usd,created_at",
        )
        .gte("created_at", since)
        .not("workspace_id", "is", null)
        .is("deleted_at", null)
        .order("created_at", { ascending: !newestFirst })
        .order("id", { ascending: !newestFirst })) as unknown as AdminQueryBuilder;
      if (signalKind === "execution") query = query.is("user_rating", null);
      if (signalKind === "feedback") query = query.not("user_rating", "is", null);
      const res = await (query.range(offset, offset + count - 1) as unknown as Promise<{
        data: unknown;
        error: unknown;
      }>);
      if (res.error) throw res.error;
      page = res.data;
    } else {
      page = await scopedAdminQuery(
        userClient,
        "improvement_signals",
        admin.workspaceIds,
        (base) => {
          let q = base
            .select(
              "id,workspace_id,pack_id,tool_name,session_id,message_id,outcome,user_rating,verifier_accepted,latency_ms,cost_usd,created_at",
            )
            .gte("created_at", since)
            .is("deleted_at", null)
            .order("created_at", { ascending: !newestFirst })
            .order("id", { ascending: !newestFirst });
          if (signalKind === "execution") q = q.is("user_rating", null);
          if (signalKind === "feedback") q = q.not("user_rating", "is", null);
          return q.range(offset, offset + count - 1);
        },
      );
    }
    const parsed = asSignalRows(page);
    rows.push(...parsed);
    if (parsed.length < count) break;
  }
  return rows;
}

async function readFeedback(
  deps: AdminQueryDeps,
  since: string,
  limit = Number.POSITIVE_INFINITY,
  newestFirst = false,
): Promise<FeedbackRow[]> {
  const { admin, userClient, service } = deps;
  const rows: FeedbackRow[] = [];
  for (let offset = 0; offset < limit; offset += PAGE_SIZE) {
    const count = Math.min(PAGE_SIZE, limit - offset);
    let page: unknown;
    if (admin.tier === "platform") {
      const res = await service
        .from("assistant_feedback")
        .select("workspace_id,rating,updated_at,message_id")
        .gte("updated_at", since)
        .is("deleted_at", null)
        .order("updated_at", { ascending: !newestFirst })
        .order("message_id", { ascending: !newestFirst })
        .range(offset, offset + count - 1);
      if (res.error) throw res.error;
      page = res.data;
    } else {
      page = await scopedAdminQuery(
        userClient,
        "assistant_feedback",
        admin.workspaceIds,
        (q) =>
          q
            .select("workspace_id,rating,updated_at,message_id")
            .gte("updated_at", since)
            .is("deleted_at", null)
            .order("updated_at", { ascending: !newestFirst })
            .order("message_id", { ascending: !newestFirst })
            .range(offset, offset + count - 1),
      );
    }
    if (!Array.isArray(page)) break;
    const parsed = page.filter((row): row is FeedbackRow => {
      if (!isRecord(row)) return false;
      return (
        (row["rating"] === "positive" || row["rating"] === "negative") &&
        typeof row["updated_at"] === "string" &&
        Number.isFinite(Date.parse(row["updated_at"])) &&
        (typeof row["workspace_id"] === "string" || row["workspace_id"] === null) &&
        (typeof row["message_id"] === "string" || row["message_id"] === null)
      );
    }).map((row) => ({
      workspace_id: typeof row["workspace_id"] === "string" ? row["workspace_id"] : null,
      message_id: row["message_id"],
      rating: row["rating"] as "positive" | "negative",
      updated_at: row["updated_at"] as string,
    }));
    rows.push(...parsed);
    if (page.length < count) break;
  }
  return rows;
}

function asWeeklyReports(value: unknown): WeeklyReportSummary[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((candidate) => {
    if (!isRecord(candidate)) return [];
    const rangeStart = candidate["range_start"];
    const rangeEnd = candidate["range_end"];
    const generatedAt = candidate["generated_at"];
    const totalSignals = toNumber(candidate["total_signals"]);
    if (
      typeof rangeStart !== "string" || !Number.isFinite(Date.parse(rangeStart)) ||
      typeof rangeEnd !== "string" || !Number.isFinite(Date.parse(rangeEnd)) ||
      typeof generatedAt !== "string" || !Number.isFinite(Date.parse(generatedAt)) ||
      totalSignals === null
    ) return [];
    const report = isRecord(candidate["report"]) ? candidate["report"] : {};
    const storedRate = toNumber(candidate["success_rate"]);
    return [{
      workspaceId: typeof candidate["workspace_id"] === "string" ? candidate["workspace_id"] : null,
      rangeStart,
      rangeEnd,
      generatedAt,
      totalSignals,
      successRate:
        storedRate === null ? null : storedRate > 1 ? storedRate / 100 : storedRate,
      negativeFeedback: toNumber(report["negativeFeedbackCount"]) ?? 0,
    }];
  });
}

async function readWeeklyReports(deps: AdminQueryDeps): Promise<WeeklyReportSummary[]> {
  const { admin, userClient, service } = deps;
  const columns = "workspace_id,range_start,range_end,generated_at,total_signals,success_rate,report";
  if (admin.tier === "platform") {
    const { data, error } = await service
      .from("improvement_weekly_reports")
      .select(columns)
      .is("deleted_at", null)
      .order("generated_at", { ascending: false })
      .limit(12);
    if (error) throw error;
    return asWeeklyReports(data);
  }
  const data = await scopedAdminQuery(
    userClient,
    "improvement_weekly_reports",
    admin.workspaceIds,
    (q) => q
      .select(columns)
      .is("deleted_at", null)
      .order("generated_at", { ascending: false })
      .limit(12),
  );
  return asWeeklyReports(data);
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
  const [rows, feedback, weeklyReports] = await Promise.all([
    readSignals(deps, since),
    readFeedback(deps, since),
    readWeeklyReports(deps),
  ]);
  return summarize(rows, feedback, weeklyReports);
}

/** The raw signal rows for the JSON download (Req 6.6). */
export async function queryImprovementSignals(
  deps: AdminQueryDeps,
  days: number,
  limit: number,
): Promise<ImprovementExport> {
  const windowDays =
    Number.isFinite(days) && days >= 1 ? Math.min(days, 90) : 7;
  const since = new Date(
    Date.now() - windowDays * 24 * 60 * 60 * 1000,
  ).toISOString();
  const max = Number.isFinite(limit) ? Math.min(Math.max(limit, 1), 5000) : 1000;
  const [executionRows, legacyRows, allFeedback] = await Promise.all([
    readSignals(deps, since, max + 1, true, "execution"),
    readSignals(deps, since, max + 1, true, "feedback"),
    readFeedback(deps, since, max + 1, true),
  ]);
  const currentFeedbackMessages = new Set(
    allFeedback.flatMap((row) => (row.message_id ? [row.message_id] : [])),
  );
  const feedback = [
    ...allFeedback,
    ...legacyRows.filter((row) =>
      (row.user_rating === "positive" || row.user_rating === "negative") &&
      (!row.message_id || !currentFeedbackMessages.has(row.message_id)),
    ).map((row) => ({
      workspace_id: row.workspace_id,
      message_id: row.message_id ?? null,
      rating: row.user_rating as "positive" | "negative",
      updated_at: row.created_at,
    })),
  ];
  return {
    signals: executionRows.slice(0, max).map((row) => ({
      id: row.id ?? "",
      workspaceId: row.workspace_id,
      packId: row.pack_id,
      toolName: row.tool_name,
      messageId: row.message_id ?? null,
      outcome: row.outcome,
      userRating: null,
      verifierAccepted: row.verifier_accepted === true,
      latencyMs: row.latency_ms,
      costUsd: toNumber(row.cost_usd),
      createdAt: row.created_at,
    })),
    feedback: feedback.slice(0, max).map((row) => ({
      workspaceId: row.workspace_id,
      rating: row.rating,
      updatedAt: row.updated_at,
    })),
    truncated: executionRows.length > max || feedback.length > max,
  };
}
