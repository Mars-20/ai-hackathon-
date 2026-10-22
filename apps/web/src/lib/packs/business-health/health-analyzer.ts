/**
 * Business Health pack core logic.
 *
 * Req 8.1 - 8.5, Property 20.
 *
 * Pure domain core: every number that leaves this module carries a
 * `source_reference` pointing at a connected data source. Nothing here
 * estimates, extrapolates or infers a value.
 */

export type ReportFrequency = "daily" | "weekly" | "monthly";

export type MetricSourceType = "connected_data" | "estimated";

export interface DateRange {
  start: Date;
  end: Date;
}

export interface ConnectedMetric {
  name: string;
  value: number;
  unit: string;
  source_reference: string;
  source_type?: MetricSourceType;
}

export interface HealthThreshold {
  metric: string;
  threshold: number;
  comparison: "below" | "above";
}

export interface HealthMetric {
  name: string;
  value: number;
  unit: string;
  source_reference: string;
  source_type: "connected_data";
}

export type ImpactLevel = "high" | "medium" | "low";

export interface AttentionItem {
  metric: string;
  value: number;
  threshold: number;
  comparison: "below" | "above";
  impact: ImpactLevel;
  breach_ratio: number;
  source_reference: string;
  reason: string;
  next_experiment: string;
  delegated_pack: "validation-copilot";
}

export interface HealthReport {
  workspaceId: string;
  generated_at: string;
  period: { from: string; to: string; cadence: ReportFrequency };
  metrics: HealthMetric[];
  needs_attention: AttentionItem[];
  insufficient_evidence: string[];
}

export interface BusinessHealthDataPort {
  readConnectedMetrics(workspaceId: string, range: DateRange): Promise<ConnectedMetric[]>;
}

export interface HealthSchedule {
  workspaceId: string;
  frequency: ReportFrequency;
  nextRunAt: string;
}

export interface HealthSchedulePort {
  schedule(workspaceId: string, frequency: ReportFrequency, nextRunAt: Date): Promise<HealthSchedule>;
}

export interface AnalyzeHealthOptions {
  data: BusinessHealthDataPort;
  thresholds?: HealthThreshold[];
  range?: DateRange;
  now?: Date;
  cadence?: ReportFrequency;
}

export interface SchedulePeriodicReportOptions {
  schedules: HealthSchedulePort;
  now?: Date;
  frequency?: ReportFrequency;
}

const DEFAULT_FREQUENCY: ReportFrequency = "weekly";
const DAY_MS = 86_400_000;
const HIGH_BREACH = 0.2;
const MEDIUM_BREACH = 0.1;
const IMPACT_RANK: Record<ImpactLevel, number> = { high: 0, medium: 1, low: 2 };

function impactFor(breach: number): ImpactLevel {
  if (breach >= HIGH_BREACH) return "high";
  if (breach >= MEDIUM_BREACH) return "medium";
  return "low";
}

function breachRatio(
  value: number,
  threshold: number,
  comparison: "below" | "above"
): number {
  const breach = comparison === "below" ? threshold - value : value - threshold;
  if (breach <= 0) return 0;
  const scale = Math.abs(threshold);
  if (scale === 0) return breach;
  return breach / scale;
}

function cheapestExperiment(metric: string): string {
  const key = metric.toLowerCase();
  if (key.includes("churn") || key.includes("cancellation")) {
    return "Interview recently churned customers, then run a cancellation flow smoke test to validate the risk.";
  }
  if (key.includes("sale") || key.includes("revenue") || key.includes("conversion")) {
    return "Run a checkout flow smoke test with a small ad budget to validate the sales dip.";
  }
  if (key.includes("engage") || key.includes("activation") || key.includes("retention")) {
    return "Run an onboarding smoke test with new accounts to validate the engagement drop.";
  }
  return "Run a smoke test on the flow behind this metric to validate the risk.";
}

function reasonFor(
  metric: string,
  value: number,
  threshold: number,
  comparison: "below" | "above"
): string {
  const direction = comparison === "below" ? "below" : "above";
  return `${metric} is ${value}, which is ${direction} the defined threshold of ${threshold}.`;
}

function isUsableMetric(metric: ConnectedMetric): boolean {
  if (typeof metric.source_reference !== "string") return false;
  if (metric.source_reference.trim().length === 0) return false;
  if (metric.source_type !== undefined && metric.source_type !== "connected_data") return false;
  return Number.isFinite(metric.value);
}

function compareAttention(a: AttentionItem, b: AttentionItem): number {
  const byImpact = IMPACT_RANK[a.impact] - IMPACT_RANK[b.impact];
  if (byImpact !== 0) return byImpact;
  if (a.breach_ratio !== b.breach_ratio) return b.breach_ratio - a.breach_ratio;
  return a.metric.localeCompare(b.metric);
}

function addMonths(date: Date, months: number): Date {
  const next = new Date(date.getTime());
  const day = next.getDate();
  next.setDate(1);
  next.setMonth(next.getMonth() + months);
  const lastDay = new Date(next.getFullYear(), next.getMonth() + 1, 0).getDate();
  next.setDate(Math.min(day, lastDay));
  return next;
}

function nextRunAt(now: Date, frequency: ReportFrequency): Date {
  if (frequency === "daily") return new Date(now.getTime() + DAY_MS);
  if (frequency === "monthly") return addMonths(now, 1);
  return new Date(now.getTime() + 7 * DAY_MS);
}

/**
 * Builds a business health report from connected data only.
 *
 * Metrics without a usable `source_reference`, and metrics flagged as
 * estimated, are reported as insufficient evidence instead of being used.
 */
export async function analyzeHealth(
  workspaceId: string,
  options: AnalyzeHealthOptions
): Promise<HealthReport> {
  const now = options.now ?? new Date();
  const range = options.range ?? {
    start: new Date(now.getTime() - 7 * DAY_MS),
    end: now,
  };
  const cadence = options.cadence ?? DEFAULT_FREQUENCY;

  const raw = await options.data.readConnectedMetrics(workspaceId, range);

  const metrics: HealthMetric[] = [];
  const insufficient = new Set<string>();
  for (const metric of raw) {
    if (!isUsableMetric(metric)) {
      insufficient.add(metric.name);
      continue;
    }
    metrics.push({
      name: metric.name,
      value: metric.value,
      unit: metric.unit,
      source_reference: metric.source_reference,
      source_type: "connected_data",
    });
  }

  const items: AttentionItem[] = [];
  for (const threshold of options.thresholds ?? []) {
    const metric = metrics.find((candidate) => candidate.name === threshold.metric);
    if (!metric) {
      insufficient.add(threshold.metric);
      continue;
    }
    const ratio = breachRatio(metric.value, threshold.threshold, threshold.comparison);
    if (ratio <= 0) continue;
    items.push({
      metric: metric.name,
      value: metric.value,
      threshold: threshold.threshold,
      comparison: threshold.comparison,
      impact: impactFor(ratio),
      breach_ratio: ratio,
      source_reference: metric.source_reference,
      reason: reasonFor(
        metric.name,
        metric.value,
        threshold.threshold,
        threshold.comparison
      ),
      next_experiment: cheapestExperiment(metric.name),
      delegated_pack: "validation-copilot",
    });
  }
  items.sort(compareAttention);

  return {
    workspaceId,
    generated_at: now.toISOString(),
    period: {
      from: range.start.toISOString(),
      to: range.end.toISOString(),
      cadence,
    },
    metrics,
    needs_attention: items,
    insufficient_evidence: [...insufficient].sort(),
  };
}

/**
 * Schedules the next periodic health report. Weekly by default, configurable
 * from daily to monthly.
 */
export async function schedulePeriodicReport(
  workspaceId: string,
  options: SchedulePeriodicReportOptions
): Promise<HealthSchedule> {
  const now = options.now ?? new Date();
  const frequency = options.frequency ?? DEFAULT_FREQUENCY;
  const runAt = nextRunAt(now, frequency);
  return options.schedules.schedule(workspaceId, frequency, runAt);
}
