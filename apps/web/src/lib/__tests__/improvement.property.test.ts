import * as fc from "fast-check";
import { describe, expect, it } from "vitest";

import {
  REGRESSION_DROP_THRESHOLD_POINTS,
  SelfImprovementService,
  type AcceptanceCriteria,
  type DateRange,
  type ImprovementSignal,
  type ManualReviewRequest,
  type OwnerRegressionNotice,
  type PlaybookUpdate,
  type PlaybookVersion,
  type StoredImprovementSignal,
  type WeeklyReport,
} from "@/lib/improvement/self-improvement-pipeline";

const PACK_IDS = [
  "validation-copilot",
  "business-health",
  "brand-identity",
  "customer-communication",
] as const;

const CRITERION_IDS = ["AC-01", "AC-02", "AC-03", "AC-04"] as const;
const UNKNOWN_CRITERION_ID = "AC-99";

/** A string that must never survive into the stored signal. */
const SECRET = "patient-notes-and-private-conversation";

class FakeSignalStore {
  readonly rows: StoredImprovementSignal[] = [];

  async insert(signal: StoredImprovementSignal): Promise<void> {
    this.rows.push(signal);
  }

  async listByWorkspace(
    workspaceId: string,
    range: DateRange
  ): Promise<StoredImprovementSignal[]> {
    return this.rows.filter(
      (row) =>
        row.workspaceId === workspaceId &&
        row.createdAt >= range.start &&
        row.createdAt <= range.end
    );
  }

  async listByPack(
    packId: string,
    range: DateRange,
    workspaceId?: string
  ): Promise<StoredImprovementSignal[]> {
    return this.rows.filter(
      (row) =>
        row.packId === packId &&
        (workspaceId === undefined || row.workspaceId === workspaceId) &&
        row.createdAt >= range.start &&
        row.createdAt <= range.end
    );
  }
}

class FakePlaybookStore {
  readonly rows: PlaybookVersion[] = [];

  async insert(version: PlaybookVersion): Promise<void> {
    this.rows.push(version);
  }

  async get(packId: string, version: string): Promise<PlaybookVersion | null> {
    return (
      this.rows.find(
        (row) => row.packId === packId && row.version === version
      ) ?? null
    );
  }

  async getLatest(packId: string): Promise<PlaybookVersion | null> {
    const own = this.rows.filter((row) => row.packId === packId);
    if (own.length === 0) return null;
    return own[own.length - 1];
  }

  async list(packId: string): Promise<PlaybookVersion[]> {
    return this.rows.filter((row) => row.packId === packId);
  }
}

class FakeCriteriaStore {
  constructor(private readonly _criteria: AcceptanceCriteria | null) {}

  async load(_packId: string): Promise<AcceptanceCriteria | null> {
    void _packId;
    return this._criteria;
  }
}

class FakeReviewSink {
  readonly requests: ManualReviewRequest[] = [];

  async request(request: ManualReviewRequest): Promise<void> {
    this.requests.push(request);
  }
}

class FakeNotifier {
  readonly notices: OwnerRegressionNotice[] = [];

  async notifyRegression(notice: OwnerRegressionNotice): Promise<void> {
    this.notices.push(notice);
  }
}

class FakeReportStore {
  readonly reports: WeeklyReport[] = [];

  async save(report: WeeklyReport): Promise<void> {
    this.reports.push(report);
  }
}

function buildService(criteria: AcceptanceCriteria | null = null): {
  service: SelfImprovementService;
  signals: FakeSignalStore;
  playbooks: FakePlaybookStore;
  reviews: FakeReviewSink;
  notifier: FakeNotifier;
  reports: FakeReportStore;
} {
  const signals = new FakeSignalStore();
  const playbooks = new FakePlaybookStore();
  const reviews = new FakeReviewSink();
  const notifier = new FakeNotifier();
  const reports = new FakeReportStore();
  const service = new SelfImprovementService({
    signals,
    playbooks,
    criteria: new FakeCriteriaStore(criteria),
    reviews,
    notifier,
    reports,
    clock: () => new Date("2026-10-19T00:00:00.000Z"),
    idFactory: (() => {
      let counter = 0;
      return () => `imp-${(counter += 1)}`;
    })(),
  });
  return { service, signals, playbooks, reviews, notifier, reports };
}

/** Approved criteria without a critical entry, so a plain update applies. */
function validCriteria(packId: string): AcceptanceCriteria {
  return {
    packId,
    version: "1.0.0",
    apiVersion: "1.0.0",
    description: "approved criteria",
    criteria: [
      {
        id: "AC-01",
        requirement: "1.3",
        statement: "the pack keeps its promise",
        check: "playbook isolation test",
        critical: false,
      },
    ],
  };
}

const signalArb: fc.Arbitrary<ImprovementSignal> = fc.record({
  id: fc.uuid(),
  workspaceId: fc.uuid(),
  packId: fc.constantFrom(...PACK_IDS),
  toolName: fc.string({ minLength: 1, maxLength: 24 }),
  sessionId: fc.uuid(),
  outcome: fc.constantFrom("success", "failure", "partial"),
  userRating: fc.option(
    fc.constantFrom("positive" as const, "negative" as const),
    { nil: undefined }
  ),
  verifierAccepted: fc.boolean(),
  latencyMs: fc.integer({ min: 0, max: 60_000 }),
  costUsd: fc.double({ min: 0, max: 5, noNaN: true }),
  createdAt: fc.date(),
});

const criteriaArb: fc.Arbitrary<AcceptanceCriteria> = fc.record({
  packId: fc.constantFrom(...PACK_IDS),
  version: fc.constantFrom("1.0.0", "1.1.0"),
  apiVersion: fc.constantFrom("1.0.0", "2.0.0"),
  description: fc.constant("generated criteria"),
  criteria: fc.array(
    fc.record({
      id: fc.constantFrom(...CRITERION_IDS),
      requirement: fc.constantFrom("1.3", "2.1", "4.2"),
      statement: fc.constant("the pack keeps its promise"),
      check: fc.constant("playbook isolation test"),
      critical: fc.boolean(),
    }),
    { minLength: 1, maxLength: 4 }
  ),
});

/** An independent re-implementation of the conflict rules of the spec. */
function expectedConflicts(
  criteria: AcceptanceCriteria,
  update: PlaybookUpdate
): string[] {
  const known = new Set(criteria.criteria.map((criterion) => criterion.id));
  const affected = new Set(update.affectedCriterionIds);
  const validated = new Set(update.validatedCriterionIds);
  const conflicts: string[] = [];
  for (const id of affected) {
    if (!known.has(id)) {
      conflicts.push(`unknown criterion ${id}`);
    }
  }
  for (const criterion of criteria.criteria) {
    if (!criterion.critical) continue;
    if (!affected.has(criterion.id)) continue;
    if (!validated.has(criterion.id)) {
      conflicts.push(`critical criterion ${criterion.id} is not re-validated`);
    }
  }
  return conflicts;
}

describe("Property 13 - the signal ledger never holds conversation content", () => {
  it("stores the outcome metadata and drops any smuggled conversation", async () => {
    await fc.assert(
      fc.asyncProperty(signalArb, async (signal) => {
        const { service, signals } = buildService();
        const smuggled = {
          ...signal,
          conversationText: SECRET,
          userMessage: SECRET,
          messages: [SECRET],
        } as unknown as ImprovementSignal;

        const stored = await service.recordSignal(smuggled);

        expect(signals.rows).toHaveLength(1);
        const row = signals.rows[0];
        expect(row.packId).toBe(signal.packId);
        expect(row.toolName).toBe(signal.toolName);
        expect(row.outcome).toBe(signal.outcome);
        expect(row.verifierAccepted).toBe(signal.verifierAccepted);
        expect(row.workspaceId).toBe(signal.workspaceId);
        expect(stored.id).toBe(signal.id);
        expect(JSON.stringify(row)).not.toContain(SECRET);
      }),
      { numRuns: 60 }
    );
  });

  it("records the negative feedback with its context but without the text", async () => {
    await fc.assert(
      fc.asyncProperty(signalArb, async (signal) => {
        const { service, signals } = buildService();
        await service.recordNegativeFeedback(signal.sessionId, {
          workspaceId: signal.workspaceId,
          packId: signal.packId,
          toolName: signal.toolName,
          verifierAccepted: signal.verifierAccepted,
        });

        expect(signals.rows).toHaveLength(1);
        const row = signals.rows[0];
        expect(row.userRating).toBe("negative");
        expect(row.outcome).toBe("failure");
        expect(row.packId).toBe(signal.packId);
        expect(row.toolName).toBe(signal.toolName);
        expect(JSON.stringify(row)).not.toContain(SECRET);
      }),
      { numRuns: 40 }
    );
  });
});

describe("Property 14 - an update that conflicts with the criteria is rejected", () => {
  it("rejects every conflicting update and asks for a manual review", async () => {
    await fc.assert(
      fc.asyncProperty(
        criteriaArb,
        fc.array(fc.constantFrom(...CRITERION_IDS, UNKNOWN_CRITERION_ID), {
          maxLength: 3,
        }),
        fc.array(fc.constantFrom(...CRITERION_IDS), { maxLength: 3 }),
        async (criteria, affected, validated) => {
          const { service, playbooks, reviews } = buildService(criteria);
          const update: PlaybookUpdate = {
            packId: criteria.packId,
            version: "2.0.0",
            content: "# improved playbook",
            rationale: "aggregated signals",
            affectedCriterionIds: affected,
            validatedCriterionIds: validated,
          };

          const conflicts = expectedConflicts(criteria, update);
          const result = await service.applyAutoUpdate(criteria.packId, update);

          if (conflicts.length > 0) {
            expect(result.applied).toBe(false);
            expect(result.rejected).toBe(true);
            expect(result.reviewRequested).toBe(true);
            expect(result.version).toBeNull();
            expect(result.conflicts).toEqual(conflicts);
            expect(reviews.requests).toHaveLength(1);
            expect(reviews.requests[0].packId).toBe(criteria.packId);
            expect(reviews.requests[0].conflicts).toEqual(conflicts);
            const record = playbooks.rows[playbooks.rows.length - 1];
            expect(record.acceptanceCriteriaValidated).toBe(false);
            expect(record.changeSource).toBe("auto_improvement");
          } else {
            expect(result.applied).toBe(true);
            expect(result.rejected).toBe(false);
            expect(result.reviewRequested).toBe(false);
            expect(result.conflicts).toEqual([]);
            expect(reviews.requests).toHaveLength(0);
            const record = playbooks.rows[playbooks.rows.length - 1];
            expect(record.acceptanceCriteriaValidated).toBe(true);
          }
        }
      ),
      { numRuns: 60 }
    );
  });

  it("fails closed when the pack has no approved criteria", async () => {
    const { service, reviews, playbooks } = buildService(null);
    const result = await service.applyAutoUpdate("validation-copilot", {
      packId: "validation-copilot",
      version: "2.0.0",
      content: "# improved playbook",
      affectedCriterionIds: [],
      validatedCriterionIds: [],
    });
    expect(result.applied).toBe(false);
    expect(result.rejected).toBe(true);
    expect(result.conflicts.length).toBeGreaterThan(0);
    expect(reviews.requests).toHaveLength(1);
    expect(playbooks.rows[playbooks.rows.length - 1].acceptanceCriteriaValidated).toBe(
      false
    );
  });
});

describe("Property 15 - a rollback restores the target version exactly", () => {
  it("restores the content character for character", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(
          fc
            .string({ minLength: 1, maxLength: 200 })
            .map((value) => (value.trim().length > 0 ? value : "content")),
          {
            minLength: 2,
            maxLength: 6,
          }
        ),
        fc.nat({ max: 100000 }),
        async (contents, targetIndex) => {
          const packId = "validation-copilot";
          const { service, playbooks } = buildService(validCriteria(packId));
          for (let index = 0; index < contents.length; index += 1) {
            const applied = await service.applyAutoUpdate(packId, {
              packId,
              version: `v${index}`,
              content: contents[index],
              affectedCriterionIds: [],
              validatedCriterionIds: [],
            });
            expect(applied.applied).toBe(true);
          }

          const targetVersion = `v${targetIndex % contents.length}`;
          const target = await playbooks.get(packId, targetVersion);
          expect(target).not.toBeNull();

          const restored = await service.rollback(packId, targetVersion);
          expect(restored.content).toBe(target?.content);
          expect(restored.content.length).toBe((target?.content ?? "").length);
          expect(restored.rollbackOf).toBe(target?.id);
          expect(restored.acceptanceCriteriaValidated).toBe(true);
          expect(restored.changeSource).toBe("auto_improvement");
          expect(restored.version).toContain(targetVersion);
        }
      ),
      { numRuns: 50 }
    );
  });

  it("refuses to roll back to a version that never passed the criteria", async () => {
    const { service, playbooks } = buildService();
    await service.applyAutoUpdate("business-health", {
      packId: "business-health",
      version: "v1",
      content: "# rejected playbook",
      affectedCriterionIds: ["AC-01"],
      validatedCriterionIds: [],
    });
    expect(playbooks.rows).toHaveLength(1);
    expect(playbooks.rows[0].acceptanceCriteriaValidated).toBe(false);
    await expect(service.rollback("business-health", "v1")).rejects.toThrow(
      /never validated/
    );
  });
});

describe("the weekly analysis and the regression notice", () => {
  it("summarises the failure points, the slow tools and the rejected claims", async () => {
    const { service, signals, reports } = buildService();
    const workspaceId = "11111111-1111-4111-8111-111111111111";
    const base = new Date("2026-10-19T00:00:00.000Z").getTime();
    const at = (offsetDays: number) =>
      new Date(base - offsetDays * 24 * 60 * 60 * 1000);

    await service.recordSignal({
      id: "s1",
      workspaceId,
      packId: "validation-copilot",
      toolName: "verifier",
      sessionId: "sess-1",
      outcome: "failure",
      userRating: "negative",
      verifierAccepted: false,
      latencyMs: 900,
      costUsd: 0.2,
      createdAt: at(1),
    });
    await service.recordSignal({
      id: "s2",
      workspaceId,
      packId: "validation-copilot",
      toolName: "verifier",
      sessionId: "sess-2",
      outcome: "failure",
      verifierAccepted: false,
      latencyMs: 300,
      costUsd: 0.1,
      createdAt: at(2),
    });
    await service.recordSignal({
      id: "s3",
      workspaceId,
      packId: "validation-copilot",
      toolName: "planner",
      sessionId: "sess-3",
      outcome: "success",
      verifierAccepted: true,
      latencyMs: 100,
      costUsd: 0.05,
      createdAt: at(3),
    });

    const report = await service.runWeeklyAnalysis(workspaceId);
    expect(report.totalSignals).toBe(3);
    expect(report.failureCount).toBe(2);
    expect(report.successCount).toBe(1);
    expect(report.negativeFeedbackCount).toBe(1);
    expect(report.mostFrequentFailurePoints[0].toolName).toBe("verifier");
    expect(report.mostFrequentFailurePoints[0].count).toBe(2);
    expect(report.slowestTools[0].toolName).toBe("verifier");
    expect(report.mostRejectedClaims[0].count).toBe(2);
    expect(reports.reports).toHaveLength(1);
    expect(signals.rows).toHaveLength(3);
  });

  it("notifies the owner only when the drop is bigger than ten points", async () => {
    const { service, signals, notifier } = buildService();
    const workspaceId = "22222222-2222-4222-8222-222222222222";
    const packId = "brand-identity";
    const now = new Date();
    const currentWeek: DateRange = {
      start: new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000),
      end: now,
    };
    const prevWeek: DateRange = {
      start: new Date(now.getTime() - 14 * 24 * 60 * 60 * 1000),
      end: currentWeek.start,
    };

    for (let index = 0; index < 10; index += 1) {
      signals.rows.push({
        id: `old-${index}`,
        workspaceId,
        packId,
        toolName: "planner",
        sessionId: "old",
        messageId: null,
        outcome: "success",
        userRating: null,
        verifierAccepted: true,
        latencyMs: 10,
        costUsd: 0,
        createdAt: new Date(prevWeek.start.getTime() + 1000),
      });
    }
    for (let index = 0; index < 10; index += 1) {
      signals.rows.push({
        id: `new-${index}`,
        workspaceId,
        packId,
        toolName: "planner",
        sessionId: "new",
        messageId: null,
        outcome: index < 5 ? "success" : "failure",
        userRating: null,
        verifierAccepted: true,
        latencyMs: 10,
        costUsd: 0,
        createdAt: new Date(currentWeek.start.getTime() + 1000),
      });
    }

    const diff = await service.comparePerformance(
      packId,
      currentWeek,
      prevWeek,
      workspaceId
    );
    expect(diff.currentSamples).toBe(10);
    expect(diff.previousSamples).toBe(10);
    expect(diff.dropPoints).toBe(50);
    expect(diff.regressed).toBe(true);
    expect(notifier.notices).toHaveLength(1);
    expect(notifier.notices[0].packId).toBe(packId);
    expect(notifier.notices[0].dropPoints).toBe(50);
    expect(REGRESSION_DROP_THRESHOLD_POINTS).toBe(10);
  });
});
