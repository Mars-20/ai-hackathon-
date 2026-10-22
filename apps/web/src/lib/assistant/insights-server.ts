// ── Assistant Mode — proactive insight and weekly summary adapters ───────────
// Spec: Professional AI Harness  |  Requirements: 5.3, 5.4, 5.6
//
// The Supabase side of the proactive insight detection and of the weekly
// summary. The rules themselves live in ./insights.ts — this file only reads
// the workspace data and writes the two artifacts:
//
//   • a proactive insight becomes an `owner_alerts` row of the kind
//     'proactive_insight' (the notification channel, Req 5.4);
//   • the weekly summary becomes a `continuity_memory` row of the memory type
//     'summary' (so the next session resumes with it, Req 5.6).

import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import {
  bucketResponsesPerDay,
  buildWeeklySummary,
  detectProactiveInsights,
  insightRefKey,
  type InsightAssumption,
  type InsightDecision,
  type InsightExperiment,
  type InsightSnapshot,
  type InsightSurvey,
  type ProactiveInsight,
  type WeeklySummary,
} from "@/lib/assistant/insights";

/** The kind of the owner alert a proactive insight produces. */
export const PROACTIVE_INSIGHT_ALERT_KIND = "proactive_insight";

/** How long an insight stays quiet after it was reported, in days. */
export const INSIGHT_QUIET_PERIOD_DAYS = 7;

interface SurveyRow {
  id: string;
  workspace_id: string | null;
  experiment_id: string | null;
  title: string | null;
  status: string | null;
  response_count: number | null;
  created_at: string;
}

interface ExperimentRow {
  id: string;
  workspace_id: string | null;
  design: unknown;
  status: string | null;
  assumption_id: string | null;
  created_at: string;
  approved_at: string | null;
}

interface AssumptionRow {
  id: string;
  workspace_id: string | null;
  statement: string | null;
  status: string | null;
  risk_level: string | null;
  created_at: string;
}

interface SurveyResponseRow {
  survey_id: string | null;
  created_at: string;
}

interface ContinuityRow {
  id: string;
  workspace_id: string | null;
  content: string | null;
  created_at: string;
}

interface OwnerAlertRow {
  ref_key: string | null;
  payload: unknown;
  created_at: string;
}

function targetSampleSizeOf(design: unknown): number | null {
  if (!design || typeof design !== "object") return null;
  const value = (design as { target_sample_size?: unknown }).target_sample_size;
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function asStatus<T extends string>(value: string | null, allowed: readonly T[], fallback: T): T {
  return allowed.includes(value as T) ? (value as T) : fallback;
}

async function readRows<T>(
  table: string,
  query: PromiseLike<{ data: unknown; error: { message: string } | null }>
): Promise<T[]> {
  const { data, error } = await query;
  if (error) {
    throw new Error(`Failed to read ${table}: ${error.message}`);
  }
  return (data ?? []) as unknown as T[];
}

/** The number of rows read per page when a table is walked. */
const INSIGHTS_PAGE_SIZE = 1000;

interface WorkspaceIdRow {
  workspace_id: string | null;
}

/**
 * Reads every workspace id of a table.
 *
 * The table is walked page by page: a single capped read would silently drop
 * the workspaces that fall behind the cap, and the cron would never look at
 * them.
 */
async function readAllWorkspaceIds(
  table: string,
  buildQuery: (
    from: number,
    to: number,
  ) => PromiseLike<{ data: unknown; error: { message: string } | null }>,
): Promise<string[]> {
  const ids: string[] = [];
  let from = 0;
  for (;;) {
    const rows = await readRows<WorkspaceIdRow>(
      table,
      buildQuery(from, from + INSIGHTS_PAGE_SIZE - 1),
    );
    for (const row of rows) {
      if (typeof row.workspace_id === "string" && row.workspace_id.length > 0) {
        ids.push(row.workspace_id);
      }
    }
    if (rows.length < INSIGHTS_PAGE_SIZE) {
      return ids;
    }
    from += INSIGHTS_PAGE_SIZE;
  }
}

/**
 * The workspaces that carry data the detectors look at.
 *
 * The union of the three tables keeps the cron from scanning an empty
 * workspace.
 */
export async function listWorkspacesForInsights(
  client: SupabaseClient
): Promise<string[]> {
  const [surveys, experiments, assumptions] = await Promise.all([
    readAllWorkspaceIds("surveys", (from, to) =>
      client
        .from("surveys")
        .select("workspace_id")
        .order("id", { ascending: true })
        .range(from, to),
    ),
    readAllWorkspaceIds("experiments", (from, to) =>
      client
        .from("experiments")
        .select("workspace_id")
        .order("id", { ascending: true })
        .range(from, to),
    ),
    readAllWorkspaceIds("assumptions", (from, to) =>
      client
        .from("assumptions")
        .select("workspace_id")
        .order("id", { ascending: true })
        .range(from, to),
    ),
  ]);
  const ids = new Set<string>();
  for (const id of [...surveys, ...experiments, ...assumptions]) {
    ids.add(id);
  }
  return [...ids];
}

/**
 * Reads the snapshot of one workspace the detectors look at.
 */
export async function loadInsightSnapshot(
  client: SupabaseClient,
  workspaceId: string,
  now: Date
): Promise<InsightSnapshot> {
  const [surveyRows, experimentRows, assumptionRows] = await Promise.all([
    readRows<SurveyRow>(
      "surveys",
      client
        .from("surveys")
        .select("id,workspace_id,experiment_id,title,status,response_count,created_at")
        .eq("workspace_id", workspaceId)
        .limit(500)
    ),
    readRows<ExperimentRow>(
      "experiments",
      client
        .from("experiments")
        .select("id,workspace_id,design,status,assumption_id,created_at,approved_at")
        .eq("workspace_id", workspaceId)
        .limit(500)
    ),
    readRows<AssumptionRow>(
      "assumptions",
      client
        .from("assumptions")
        .select("id,workspace_id,statement,status,risk_level,created_at")
        .eq("workspace_id", workspaceId)
        .limit(500)
    ),
  ]);

  const targetByExperiment = new Map<string, number | null>();
  for (const row of experimentRows) {
    targetByExperiment.set(row.id, targetSampleSizeOf(row.design));
  }

  const surveyIds = surveyRows.map((row) => row.id);
  const responsesBySurvey = new Map<string, string[]>();
  if (surveyIds.length > 0) {
    const responseRows = await readRows<SurveyResponseRow>(
      "survey_responses",
      client
        .from("survey_responses")
        .select("survey_id,created_at")
        .in("survey_id", surveyIds)
        .limit(20000)
    );
    for (const row of responseRows) {
      if (typeof row.survey_id !== "string") continue;
      const list = responsesBySurvey.get(row.survey_id) ?? [];
      list.push(row.created_at);
      responsesBySurvey.set(row.survey_id, list);
    }
  }

  const nowIso = now.toISOString();
  const surveys: InsightSurvey[] = surveyRows.map((row) => ({
    id: row.id,
    workspaceId: workspaceId,
    experimentId: row.experiment_id,
    title: row.title ?? row.id,
    status: asStatus(row.status, ["active", "paused", "closed"] as const, "active"),
    responseCount: row.response_count ?? 0,
    targetSampleSize: row.experiment_id
      ? (targetByExperiment.get(row.experiment_id) ?? null)
      : null,
    createdAt: row.created_at,
    responsesPerDay: bucketResponsesPerDay(
      responsesBySurvey.get(row.id) ?? [],
      nowIso
    ),
  }));

  const experiments: InsightExperiment[] = experimentRows.map((row) => ({
    id: row.id,
    workspaceId: workspaceId,
    title:
      row.design && typeof row.design === "object"
        ? ((row.design as { title?: unknown }).title as string | null) ?? null
        : null,
    status: asStatus(
      row.status,
      ["draft", "approved", "running", "completed"] as const,
      "draft"
    ),
    assumptionId: row.assumption_id,
    createdAt: row.created_at,
    approvedAt: row.approved_at,
  }));

  const assumptions: InsightAssumption[] = assumptionRows.map((row) => ({
    id: row.id,
    workspaceId: workspaceId,
    statement: row.statement ?? row.id,
    status: asStatus(
      row.status,
      ["untested", "testing", "validated", "invalidated"] as const,
      "untested"
    ),
    riskLevel: asStatus(
      row.risk_level,
      ["critical", "high", "medium", "low"] as const,
      "medium"
    ),
    createdAt: row.created_at,
  }));

  return { workspaceId, surveys, experiments, assumptions };
}

/**
 * The decisions of the workspace, as stored in the continuity memory.
 */
export async function loadWorkspaceDecisions(
  client: SupabaseClient,
  workspaceId: string,
  rangeStart: string,
  rangeEnd: string
): Promise<InsightDecision[]> {
  const rows = await readRows<ContinuityRow>(
    "continuity_memory",
    client
      .from("continuity_memory")
      .select("id,workspace_id,content,created_at")
      .eq("workspace_id", workspaceId)
      .eq("memory_type", "decision")
      .gte("created_at", rangeStart)
      .lte("created_at", rangeEnd)
      .limit(1000)
  );
  return rows.map((row) => ({
    id: row.id,
    workspaceId: workspaceId,
    content: row.content ?? "",
    createdAt: row.created_at,
  }));
}

/**
 * Reports a proactive insight to the owner.
 *
 * Returns `false` when the same insight was already reported inside the
 * quiet period — the daily cron must not repeat itself every morning.
 */
export async function saveProactiveInsight(
  client: SupabaseClient,
  insight: ProactiveInsight,
  now: Date
): Promise<boolean> {
  const refKey = insightRefKey(insight);
  const since = new Date(
    now.getTime() - INSIGHT_QUIET_PERIOD_DAYS * 86_400_000
  ).toISOString();
  const existing = await readRows<OwnerAlertRow>(
    "owner_alerts",
    client
      .from("owner_alerts")
      .select("ref_key,payload,created_at")
      .eq("kind", PROACTIVE_INSIGHT_ALERT_KIND)
      .eq("ref_key", refKey)
      .gte("created_at", since)
      .limit(5)
  );
  if (existing.length > 0) return false;

  const { error } = await client.from("owner_alerts").insert({
    kind: PROACTIVE_INSIGHT_ALERT_KIND,
    ref_key: refKey,
    ref_id: null,
    payload: {
      workspace_id: insight.workspaceId,
      insight_kind: insight.kind,
      priority: insight.priority,
      label_key: insight.labelKey,
      detail: insight.detail,
      facts: insight.facts,
      subject_id: insight.subjectId,
      detected_at: insight.detectedAt,
    },
  });
  if (error) {
    throw new Error(`Failed to save the proactive insight: ${error.message}`);
  }
  return true;
}

/**
 * Stores the weekly summary in the continuity memory.
 *
 * The summary is written as a memory of the type 'summary', so the next
 * session of the workspace resumes with it (Req 5.6).
 */
export async function saveWeeklySummary(
  client: SupabaseClient,
  summary: WeeklySummary
): Promise<void> {
  const { error } = await client.from("continuity_memory").insert({
    workspace_id: summary.workspaceId,
    content: summary.prose,
    memory_type: "summary",
    priority: "medium",
    tags: ["weekly-summary"],
    created_at: new Date().toISOString(),
  });
  if (error) {
    throw new Error(`Failed to save the weekly summary: ${error.message}`);
  }
}

/**
 * Runs the detection over one workspace and reports what it found.
 */
export async function detectAndReportInsights(
  client: SupabaseClient,
  workspaceId: string,
  now: Date
): Promise<{ detected: number; reported: number }> {
  const snapshot = await loadInsightSnapshot(client, workspaceId, now);
  const insights = detectProactiveInsights(snapshot, now.toISOString());
  let reported = 0;
  for (const insight of insights) {
    const saved = await saveProactiveInsight(client, insight, now);
    if (saved) reported += 1;
  }
  return { detected: insights.length, reported };
}

/**
 * Builds and stores the weekly summary of one workspace.
 */
export async function createWeeklySummary(
  client: SupabaseClient,
  workspaceId: string,
  rangeStart: string,
  rangeEnd: string
): Promise<WeeklySummary> {
  const snapshot = await loadInsightSnapshot(
    client,
    workspaceId,
    new Date(rangeEnd)
  );
  const decisions = await loadWorkspaceDecisions(
    client,
    workspaceId,
    rangeStart,
    rangeEnd
  );
  const summary = buildWeeklySummary({
    workspaceId,
    rangeStart,
    rangeEnd,
    assumptions: snapshot.assumptions,
    experiments: snapshot.experiments,
    surveys: snapshot.surveys,
    decisions,
  });
  await saveWeeklySummary(client, summary);
  return summary;
}
