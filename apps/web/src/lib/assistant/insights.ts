/**
 * Assistant Mode — proactive insights and the weekly summary.
 *
 * Spec: Professional AI Harness  |  Requirements: 5.3, 5.4, 5.6
 *
 * The rules that decide "is this worth interrupting the user for?" and the
 * composition of the weekly summary live here, away from the database, so they
 * can be tested with plain fixtures.
 *
 * Pure module: no `server-only` guard, no database access, no clock of its
 * own — every time reference is injected.
 */

// ── Snapshots of the workspace (what the detectors look at) ───────────────────

/** A survey that collects the responses of one experiment. */
export interface InsightSurvey {
  id: string;
  workspaceId: string;
  experimentId: string | null;
  title: string;
  status: "active" | "paused" | "closed";
  /** Total responses collected so far. */
  responseCount: number;
  /** The sample size the experiment asked for (`design.target_sample_size`). */
  targetSampleSize: number | null;
  createdAt: string;
  /** Responses collected per day over the observation window, oldest first. */
  responsesPerDay: number[];
}

/** An experiment of the workspace. */
export interface InsightExperiment {
  id: string;
  workspaceId: string;
  title: string | null;
  status: "draft" | "approved" | "running" | "completed";
  assumptionId: string | null;
  createdAt: string;
  approvedAt: string | null;
}

/** An assumption of the workspace. */
export interface InsightAssumption {
  id: string;
  workspaceId: string;
  statement: string;
  status: "untested" | "testing" | "validated" | "invalidated";
  riskLevel: "critical" | "high" | "medium" | "low";
  createdAt: string;
}

/** A decision of the workspace, as stored in the continuity memory. */
export interface InsightDecision {
  id: string;
  workspaceId: string;
  content: string;
  createdAt: string;
}

// ── Detection (Req 5.3, 5.4) ──────────────────────────────────────────────────

/**
 * The label keys of the insights and of the weekly summary.
 *
 * A label key is a next-intl key in the `insights` and `summary` namespaces of
 * `messages/en.json` and `messages/ar.json` — the client renders it in the
 * user's locale. The English text below is the same wording, used by the
 * server-side prose (the assistant reads that prose) and by the webhook
 * payload; the two are kept in step by `insights-i18n.test.ts`.
 */
export const INSIGHT_LABELS = {
  "insights.responseDrop": "Response rate dropped",
  "insights.stalled": "Experiment stalled",
  "insights.falsified": "Assumption falsified",
  "summary.assumptionValidated": "Assumption validated",
  "summary.assumptionFalsified": "Assumption falsified",
  "summary.reviseFalsified": "Falsified assumption needs revision",
  "summary.assumptionOpen": "Assumption still open",
  "summary.experimentCompleted": "Experiment completed",
  "summary.experimentOpen": "Experiment still running",
  "summary.decision": "Decision recorded",
  "summary.recommendRevise": "Revise the falsified assumption",
  "summary.recommendCollectResponses": "Collect more responses",
  "summary.recommendTestAssumption": "Test the open assumption",
  "summary.recommendKeepMomentum": "Keep the momentum",
  "summary.recommendStartExperiment": "Start the first experiment",
} as const;

/** The label key of an insight or of a summary line. */
export type InsightLabelKey = keyof typeof INSIGHT_LABELS;

/**
 * The English text of a label key — an unknown key is returned unchanged, so
 * a new key can never blank out a line.
 */
export function insightLabel(labelKey: string): string {
  return (INSIGHT_LABELS as Record<string, string>)[labelKey] ?? labelKey;
}

/**
 * The kinds of signal worth reporting proactively.
 */
export type ProactiveInsightKind =
  | "experiment_response_drop"
  | "experiment_stalled"
  | "assumption_falsified";

/** How urgent the signal is. */
export type ProactiveInsightPriority = "high" | "medium" | "low";

/** One signal the user should hear about without asking. */
export interface ProactiveInsight {
  kind: ProactiveInsightKind;
  priority: ProactiveInsightPriority;
  workspaceId: string;
  /** The row the signal is about (survey, experiment or assumption id). */
  subjectId: string;
  /** A locale-neutral label key — a next-intl key the client renders in the user's locale. */
  labelKey: InsightLabelKey;
  /** The English prose of the signal, for the LLM context and the webhook. */
  detail: string;
  /** The numbers behind the signal. */
  facts: Record<string, string | number>;
  /** ISO timestamp of the detection. */
  detectedAt: string;
}

/**
 * A second-half pace below this fraction of the first-half pace is a drop.
 */
export const RESPONSE_DROP_RATIO = 0.5;

/**
 * The first half must hold at least this many responses for a drop to mean
 * anything — a drop from one response to zero is noise, not a signal.
 */
export const RESPONSE_MIN_SAMPLE = 3;

/**
 * A survey that collected nothing for this many days is stalled.
 */
export const RESPONSE_STALL_DAYS = 7;

/**
 * The window the response-rate of a survey is judged on, in days.
 */
export const RESPONSE_WINDOW_DAYS = 14;

/**
 * Buckets response timestamps into one count per day, oldest first.
 *
 * The last bucket is today, the first one is the oldest day of the window.
 * Timestamps outside the window and unparsable timestamps are ignored — a
 * broken clock must not invent a response.
 */
export function bucketResponsesPerDay(
  timestamps: string[],
  now: string,
  days: number = RESPONSE_WINDOW_DAYS
): number[] {
  const buckets = new Array<number>(Math.max(0, days)).fill(0);
  const end = Date.parse(now);
  if (Number.isNaN(end) || buckets.length === 0) return buckets;
  for (const timestamp of timestamps) {
    const at = Date.parse(timestamp);
    if (Number.isNaN(at)) continue;
    const dayIndex = Math.floor((end - at) / 86_400_000);
    if (dayIndex < 0 || dayIndex >= buckets.length) continue;
    buckets[buckets.length - 1 - dayIndex] += 1;
  }
  return buckets;
}

/**
 * A survey whose responses stopped for this many days while it is still
 * running is a stalled experiment.
 */
export const EXPERIMENT_STALL_DAYS = 7;

/** The insight kinds that interrupt the user (Req 5.4). */
export const HIGH_PRIORITY_INSIGHT_KINDS: readonly ProactiveInsightKind[] = [
  "experiment_response_drop",
  "assumption_falsified",
];

/** The reference key of an insight — one alert per key and workspace. */
export function insightRefKey(
  insight: Pick<ProactiveInsight, "kind" | "subjectId">
): string {
  return `${insight.kind}:${insight.subjectId}`;
}

function average(values: number[]): number {
  if (values.length === 0) return 0;
  const sum = values.reduce((total, value) => total + value, 0);
  return sum / values.length;
}

function daysBetween(from: string, to: string): number {
  const start = Date.parse(from);
  const end = Date.parse(to);
  if (Number.isNaN(start) || Number.isNaN(end)) return 0;
  return Math.floor((end - start) / 86_400_000);
}

/**
 * The pace of the second half of the window compared to the first half.
 *
 * Returns `null` when the window is too short or the first half holds too few
 * responses to judge a drop.
 */
export function responsePaceRatio(dailyCounts: number[]): number | null {
  if (dailyCounts.length < 4) return null;
  const half = Math.floor(dailyCounts.length / 2);
  const first = dailyCounts.slice(0, half);
  const second = dailyCounts.slice(half);
  const firstTotal = first.reduce((total, value) => total + value, 0);
  if (firstTotal < RESPONSE_MIN_SAMPLE) return null;
  const firstAverage = average(first);
  if (firstAverage <= 0) return null;
  return average(second) / firstAverage;
}

/**
 * Detects a response-rate drop of a survey.
 *
 * The survey must still be running, must have collected enough responses for
 * the drop to be meaningful, and the pace of the second half of the window
 * must be below `RESPONSE_DROP_RATIO` of the first half.
 */
export function detectResponseDrop(
  survey: InsightSurvey,
  now: string
): ProactiveInsight | null {
  if (survey.status !== "active") return null;
  if (survey.responseCount < RESPONSE_MIN_SAMPLE) return null;
  const ratio = responsePaceRatio(survey.responsesPerDay);
  if (ratio === null || ratio >= RESPONSE_DROP_RATIO) return null;
  const target = survey.targetSampleSize;
  const facts: Record<string, string | number> = {
    responses: survey.responseCount,
    target: target ?? 0,
    paceRatio: Number(ratio.toFixed(3)),
    windowDays: survey.responsesPerDay.length,
  };
  return {
    kind: "experiment_response_drop",
    priority: target !== null && survey.responseCount < target / 2 ? "high" : "medium",
    workspaceId: survey.workspaceId,
    subjectId: survey.id,
    labelKey: "insights.responseDrop",
    detail:
      `The response rate of "${survey.title}" dropped: the second half of the ` +
      `observation window collected ${(ratio * 100).toFixed(0)}% of the pace of ` +
      `the first half (${survey.responseCount} responses` +
      (target ? ` of ${target} expected` : "") +
      `).`,
    facts,
    detectedAt: now,
  };
}

/**
 * Detects a survey that stopped collecting answers.
 */
export function detectStalledSurvey(
  survey: InsightSurvey,
  now: string
): ProactiveInsight | null {
  if (survey.status !== "active") return null;
  if (survey.responseCount === 0) return null;
  const window = survey.responsesPerDay.slice(-RESPONSE_STALL_DAYS);
  if (window.length < RESPONSE_STALL_DAYS) return null;
  const total = window.reduce((sum, value) => sum + value, 0);
  if (total > 0) return null;
  const age = daysBetween(survey.createdAt, now);
  if (age < EXPERIMENT_STALL_DAYS) return null;
  return {
    kind: "experiment_stalled",
    priority: "medium",
    workspaceId: survey.workspaceId,
    subjectId: survey.id,
    labelKey: "insights.stalled",
    detail:
      `"${survey.title}" has not collected a single response for the last ` +
      `${RESPONSE_STALL_DAYS} days, although it is still open.`,
    facts: {
      responses: survey.responseCount,
      idleDays: RESPONSE_STALL_DAYS,
      ageDays: age,
    },
    detectedAt: now,
  };
}

/**
 * Detects an assumption the evidence falsified.
 *
 * A falsified assumption is a high-priority signal on its own (Req 5.4) — the
 * plan it supported no longer holds.
 */
export function detectFalsifiedAssumption(
  assumption: InsightAssumption,
  now: string
): ProactiveInsight | null {
  if (assumption.status !== "invalidated") return null;
  const priority: ProactiveInsightPriority =
    assumption.riskLevel === "critical" || assumption.riskLevel === "high"
      ? "high"
      : "medium";
  return {
    kind: "assumption_falsified",
    priority,
    workspaceId: assumption.workspaceId,
    subjectId: assumption.id,
    labelKey: "insights.falsified",
    detail: `The assumption "${assumption.statement}" was falsified by the evidence.`,
    facts: { riskLevel: assumption.riskLevel },
    detectedAt: now,
  };
}

/** The workspace data the detectors look at. */
export interface InsightSnapshot {
  workspaceId: string;
  surveys: InsightSurvey[];
  experiments: InsightExperiment[];
  assumptions: InsightAssumption[];
}

/**
 * Runs every detector over a snapshot of the workspace.
 *
 * The most urgent signal of one subject wins: a survey that both dropped and
 * stalled is reported once, as the drop.
 */
export function detectProactiveInsights(
  snapshot: InsightSnapshot,
  now: string
): ProactiveInsight[] {
  const insights: ProactiveInsight[] = [];
  const claimed = new Set<string>();
  for (const survey of snapshot.surveys) {
    const drop = detectResponseDrop(survey, now);
    const stalled = detectStalledSurvey(survey, now);
    const winner = drop ?? stalled;
    if (!winner) continue;
    if (claimed.has(winner.subjectId)) continue;
    claimed.add(winner.subjectId);
    insights.push(winner);
  }
  for (const assumption of snapshot.assumptions) {
    const falsified = detectFalsifiedAssumption(assumption, now);
    if (!falsified) continue;
    insights.push(falsified);
  }
  return insights.sort((a, b) => {
    if (a.priority !== b.priority) return a.priority === "high" ? -1 : 1;
    return a.kind.localeCompare(b.kind);
  });
}

// ── Weekly summary (Req 5.6) ─────────────────────────────────────────────────

/**
 * One line of the weekly summary.
 *
 * The line is locale-neutral: `labelKey` names it, `facts` carries the
 * numbers, and `subjectId` points at the row it is about.
 */
export interface WeeklySummaryEntry {
  /** A next-intl key in the `summary` namespace — the client renders it in the user's locale. */
  labelKey: InsightLabelKey;
  subjectId: string | null;
  facts: Record<string, string | number>;
}

/** The weekly summary of one workspace. */
export interface WeeklySummary {
  workspaceId: string;
  /** ISO date of the first day of the week. */
  rangeStart: string;
  /** ISO date of the last day of the week. */
  rangeEnd: string;
  accomplished: WeeklySummaryEntry[];
  pending: WeeklySummaryEntry[];
  recommendation: WeeklySummaryEntry;
  /** The English prose of the summary — what the assistant reads. */
  prose: string;
}

/** The data the weekly summary is built from. */
export interface WeeklySummaryInput {
  workspaceId: string;
  rangeStart: string;
  rangeEnd: string;
  assumptions: InsightAssumption[];
  experiments: InsightExperiment[];
  surveys: InsightSurvey[];
  decisions: InsightDecision[];
}

function inRange(iso: string, rangeStart: string, rangeEnd: string): boolean {
  const at = Date.parse(iso);
  if (Number.isNaN(at)) return false;
  return at >= Date.parse(rangeStart) && at <= Date.parse(rangeEnd);
}

/**
 * Builds the weekly summary: what was accomplished, what is still pending and
 * the next recommendation.
 */
export function buildWeeklySummary(input: WeeklySummaryInput): WeeklySummary {
  const accomplished: WeeklySummaryEntry[] = [];
  const pending: WeeklySummaryEntry[] = [];

  for (const assumption of input.assumptions) {
    if (assumption.status === "validated") {
      accomplished.push({
        labelKey: "summary.assumptionValidated",
        subjectId: assumption.id,
        facts: { statement: assumption.statement, riskLevel: assumption.riskLevel },
      });
    }
    if (assumption.status === "invalidated") {
      accomplished.push({
        labelKey: "summary.assumptionFalsified",
        subjectId: assumption.id,
        facts: { statement: assumption.statement, riskLevel: assumption.riskLevel },
      });
      pending.push({
        labelKey: "summary.reviseFalsified",
        subjectId: assumption.id,
        facts: { statement: assumption.statement },
      });
    }
    if (assumption.status === "untested" || assumption.status === "testing") {
      pending.push({
        labelKey: "summary.assumptionOpen",
        subjectId: assumption.id,
        facts: { statement: assumption.statement, riskLevel: assumption.riskLevel },
      });
    }
  }

  for (const experiment of input.experiments) {
    if (experiment.status === "completed") {
      accomplished.push({
        labelKey: "summary.experimentCompleted",
        subjectId: experiment.id,
        facts: { title: experiment.title ?? experiment.id },
      });
    }
    if (experiment.status === "running" || experiment.status === "approved") {
      const survey = input.surveys.find(
        (candidate) => candidate.experimentId === experiment.id
      );
      pending.push({
        labelKey: "summary.experimentOpen",
        subjectId: experiment.id,
        facts: {
          title: experiment.title ?? experiment.id,
          responses: survey?.responseCount ?? 0,
          target: survey?.targetSampleSize ?? 0,
        },
      });
    }
  }

  for (const decision of input.decisions) {
    if (!inRange(decision.createdAt, input.rangeStart, input.rangeEnd)) continue;
    accomplished.push({
      labelKey: "summary.decision",
      subjectId: decision.id,
      facts: { content: decision.content },
    });
  }

  const recommendation = recommendNextStep(pending, accomplished);

  return {
    workspaceId: input.workspaceId,
    rangeStart: input.rangeStart,
    rangeEnd: input.rangeEnd,
    accomplished,
    pending,
    recommendation,
    prose: renderWeeklySummaryProse(input, accomplished, pending, recommendation),
  };
}

/**
 * The next recommendation of the week.
 *
 * The order is deliberate: a falsified assumption invalidates the plan it
 * supported, so it comes before an experiment that merely needs responses.
 */
export function recommendNextStep(
  pending: WeeklySummaryEntry[],
  accomplished: WeeklySummaryEntry[]
): WeeklySummaryEntry {
  const falsified = pending.find(
    (entry) => entry.labelKey === "summary.reviseFalsified"
  );
  if (falsified) {
    return {
      labelKey: "summary.recommendRevise",
      subjectId: falsified.subjectId,
      facts: { statement: String(falsified.facts.statement ?? "") },
    };
  }
  const openExperiment = pending.find(
    (entry) => entry.labelKey === "summary.experimentOpen"
  );
  if (openExperiment) {
    return {
      labelKey: "summary.recommendCollectResponses",
      subjectId: openExperiment.subjectId,
      facts: {
        title: String(openExperiment.facts.title ?? ""),
        responses: Number(openExperiment.facts.responses ?? 0),
        target: Number(openExperiment.facts.target ?? 0),
      },
    };
  }
  const openAssumption = pending.find(
    (entry) => entry.labelKey === "summary.assumptionOpen"
  );
  if (openAssumption) {
    return {
      labelKey: "summary.recommendTestAssumption",
      subjectId: openAssumption.subjectId,
      facts: { statement: String(openAssumption.facts.statement ?? "") },
    };
  }
  if (accomplished.length > 0) {
    return {
      labelKey: "summary.recommendKeepMomentum",
      subjectId: null,
      facts: { accomplished: accomplished.length },
    };
  }
  return {
    labelKey: "summary.recommendStartExperiment",
    subjectId: null,
    facts: {},
  };
}

/**
 * The English prose of the summary.
 *
 * The prose is what the assistant reads when the user asks "where are we?" —
 * the structured entries stay machine-readable.
 */
export function renderWeeklySummaryProse(
  input: WeeklySummaryInput,
  accomplished: WeeklySummaryEntry[],
  pending: WeeklySummaryEntry[],
  recommendation: WeeklySummaryEntry
): string {
  const lines: string[] = [];
  lines.push(
    `Weekly summary for ${input.rangeStart} to ${input.rangeEnd}.`
  );
  lines.push(`Accomplished (${accomplished.length}):`);
  for (const entry of accomplished) {
    lines.push(`- ${insightLabel(entry.labelKey)}: ${describeFacts(entry.facts)}`);
  }
  lines.push(`Still pending (${pending.length}):`);
  for (const entry of pending) {
    lines.push(`- ${insightLabel(entry.labelKey)}: ${describeFacts(entry.facts)}`);
  }
  lines.push(`Next recommendation: ${insightLabel(recommendation.labelKey)}.`);
  return lines.join("\n");
}

function describeFacts(facts: Record<string, string | number>): string {
  return Object.entries(facts)
    .map(([key, value]) => `${key}=${value}`)
    .join(", ");
}
