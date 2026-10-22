import * as fc from "fast-check";
import { describe, expect, it } from "vitest";

import {
  analyzeHealth,
  schedulePeriodicReport,
  type BusinessHealthDataPort,
  type ConnectedMetric,
  type HealthReport,
  type HealthSchedule,
  type HealthSchedulePort,
  type HealthThreshold,
} from "@/lib/packs/business-health/health-analyzer";

const METRIC_NAMES = [
  "churn_rate",
  "mrr",
  "active_users",
  "conversion_rate",
  "nps",
] as const;

const THRESHOLD_METRICS = [...METRIC_NAMES] as const;

const FIXED_NOW = new Date("2026-10-21T00:00:00.000Z");

function randomToken(): fc.Arbitrary<string> {
  const chars = "abcdefghijklmnopqrstuvwxyz0123456789";
  return fc
    .array(fc.constantFrom(...chars.split("")), { minLength: 1, maxLength: 8 })
    .map((letters) => letters.join(""));
}

function randomValue(): fc.Arbitrary<number> {
  return fc.integer({ min: -100000, max: 100000 }).map((value) => value / 100);
}

const connectedMetricArb: fc.Arbitrary<ConnectedMetric> = fc
  .record({
    name: fc.constantFrom(...METRIC_NAMES),
    value: randomValue(),
    unit: fc.constantFrom("percent", "usd", "count", "score"),
    source_reference: fc
      .tuple(randomToken(), randomToken())
      .map(([slug, id]) => `https://data.example/${slug}/${id}`),
    source_type: fc.constant<"connected_data">("connected_data"),
  });

const unusableMetricArb: fc.Arbitrary<ConnectedMetric> = fc.oneof(
  fc
    .record({
      name: fc.constantFrom(...METRIC_NAMES),
      value: randomValue(),
      unit: fc.constantFrom("percent", "usd", "count"),
      source_reference: fc.constantFrom("", "   "),
      source_type: fc.constant<"connected_data">("connected_data"),
    }),
  fc
    .record({
      name: fc.constantFrom(...METRIC_NAMES),
      value: randomValue(),
      unit: fc.constantFrom("percent", "usd", "count"),
      source_reference: fc
        .tuple(randomToken(), randomToken())
        .map(([slug, id]) => `https://data.example/${slug}/${id}`),
      source_type: fc.constant<"estimated">("estimated"),
    })
);

const thresholdArb: fc.Arbitrary<HealthThreshold> = fc.record({
  metric: fc.constantFrom(...THRESHOLD_METRICS),
  threshold: randomValue(),
  comparison: fc.constantFrom<"below" | "above">("below", "above"),
});

class FakeDataPort implements BusinessHealthDataPort {
  constructor(private readonly metrics: ConnectedMetric[]) {}

  async readConnectedMetrics(): Promise<ConnectedMetric[]> {
    return this.metrics;
  }
}

class FakeSchedulePort implements HealthSchedulePort {
  readonly calls: { workspaceId: string; frequency: string; nextRunAt: Date }[] = [];

  async schedule(
    workspaceId: string,
    frequency: HealthSchedule["frequency"],
    nextRunAt: Date
  ): Promise<HealthSchedule> {
    this.calls.push({ workspaceId, frequency, nextRunAt });
    return {
      workspaceId,
      frequency,
      nextRunAt: nextRunAt.toISOString(),
    };
  }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function collectNumericObjects(value: unknown, found: Record<string, unknown>[] = []): Record<string, unknown>[] {
  if (Array.isArray(value)) {
    for (const item of value) collectNumericObjects(item, found);
    return found;
  }
  if (!isPlainObject(value)) return found;
  const hasNumber = Object.values(value).some((entry) => typeof entry === "number");
  if (hasNumber) found.push(value);
  for (const entry of Object.values(value)) {
    if (isPlainObject(entry) || Array.isArray(entry)) collectNumericObjects(entry, found);
  }
  return found;
}

describe("business health analyzer", () => {
  it("Property 20: every numeric value in a health report carries a source reference", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(connectedMetricArb, { minLength: 1, maxLength: 6 }),
        fc.array(thresholdArb, { maxLength: 5 }),
        async (metrics, thresholds) => {
          const report = await analyzeHealth("ws-1", {
            data: new FakeDataPort(metrics),
            thresholds,
            now: FIXED_NOW,
          });

          const numericObjects = collectNumericObjects(report);
          expect(numericObjects.length).toBeGreaterThan(0);
          for (const object of numericObjects) {
            const reference = object.source_reference;
            expect(typeof reference).toBe("string");
            expect((reference as string).trim().length).toBeGreaterThan(0);
          }
        }
      ),
      { numRuns: 200 }
    );
  });

  it("Property 20: metrics without a usable source are reported as insufficient evidence", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(fc.oneof(connectedMetricArb, unusableMetricArb), {
          minLength: 1,
          maxLength: 6,
        }),
        async (metrics) => {
          const report = await analyzeHealth("ws-1", {
            data: new FakeDataPort(metrics),
            thresholds: [],
            now: FIXED_NOW,
          });

          const usable = metrics.filter(
            (metric) =>
              metric.source_reference.trim().length > 0 &&
              metric.source_type === "connected_data"
          );
          const unusable = metrics.filter(
            (metric) =>
              metric.source_reference.trim().length === 0 ||
              metric.source_type === "estimated"
          );

          expect(report.metrics).toHaveLength(usable.length);
          for (const metric of report.metrics) {
            expect(metric.source_reference.trim().length).toBeGreaterThan(0);
            expect(metric.source_type).toBe("connected_data");
          }
          for (const metric of unusable) {
            expect(report.insufficient_evidence).toContain(metric.name);
          }
        }
      ),
      { numRuns: 200 }
    );
  });

  it("Property 20: attention items are ordered by impact and keep the metric source", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(connectedMetricArb, { minLength: 1, maxLength: 6 }),
        fc.array(thresholdArb, { minLength: 1, maxLength: 5 }),
        async (metrics, thresholds) => {
          const report = await analyzeHealth("ws-1", {
            data: new FakeDataPort(metrics),
            thresholds,
            now: FIXED_NOW,
          });

          const rank = { high: 0, medium: 1, low: 2 } as const;
          for (let index = 1; index < report.needs_attention.length; index += 1) {
            const previous = report.needs_attention[index - 1];
            const current = report.needs_attention[index];
            expect(rank[previous.impact]).toBeLessThanOrEqual(rank[current.impact]);
          }

          for (const item of report.needs_attention) {
            const source = metrics.find((metric) => metric.name === item.metric);
            expect(source).toBeDefined();
            expect(item.source_reference).toBe(source?.source_reference);
            expect(item.next_experiment.length).toBeGreaterThan(0);
            expect(item.delegated_pack).toBe("validation-copilot");
            expect(item.reason).toContain(item.metric);
          }
        }
      ),
      { numRuns: 200 }
    );
  });

  it("schedules a weekly report by default and honours daily and monthly", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.constantFrom<"daily" | "weekly" | "monthly">("daily", "weekly", "monthly"),
        async (frequency) => {
          const schedules = new FakeSchedulePort();
          const schedule = await schedulePeriodicReport("ws-1", {
            schedules,
            now: FIXED_NOW,
            frequency,
          });

          expect(schedule.frequency).toBe(frequency);
          expect(schedules.calls).toHaveLength(1);
          const next = schedules.calls[0].nextRunAt;
          if (frequency === "daily") {
            expect(next.getTime() - FIXED_NOW.getTime()).toBe(24 * 60 * 60 * 1000);
          } else if (frequency === "weekly") {
            expect(next.getTime() - FIXED_NOW.getTime()).toBe(7 * 24 * 60 * 60 * 1000);
          } else {
            expect(next.getUTCFullYear()).toBe(2026);
            expect(next.getUTCMonth()).toBe(10);
            expect(next.getUTCDate()).toBe(21);
          }
        }
      ),
      { numRuns: 50 }
    );
  });

  it("defaults the report cadence to weekly", async () => {
    const report = await analyzeHealth("ws-1", {
      data: new FakeDataPort([
        {
          name: "churn_rate",
          value: 0.4,
          unit: "percent",
          source_reference: "https://data.example/churn/latest",
          source_type: "connected_data",
        },
      ]),
      thresholds: [{ metric: "churn_rate", threshold: 0.2, comparison: "above" }],
      now: FIXED_NOW,
    });

    expect(report.period.cadence).toBe("weekly");
    expect(report.needs_attention).toHaveLength(1);
    expect(report.needs_attention[0].value).toBe(0.4);
    expect(report.needs_attention[0].threshold).toBe(0.2);
    expect(report.needs_attention[0].source_reference).toBe(
      "https://data.example/churn/latest"
    );
  });
});
