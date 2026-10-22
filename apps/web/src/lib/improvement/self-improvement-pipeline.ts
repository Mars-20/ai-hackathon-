// ── Self-improvement pipeline (Professional AI Harness, Phase 7) ──────────────
// Spec: Professional AI Harness  |  Requirements: 6.1 - 6.8
//
// The pipeline is the pure core of the self-improvement loop. It records
// interaction signals without ever keeping conversation content, produces the
// weekly performance report, compares two weeks of a pack, applies an
// automatic playbook update only when it does not conflict with the approved
// acceptance criteria, and rolls a pack back to a previous version.
//
// Every I/O path is a port so the module stays importable from unit tests; the
// Supabase implementations live in improvement-server.ts.

export type SignalOutcome = "success" | "failure" | "partial";
export type UserRating = "positive" | "negative";
export type ChangeSource = "manual" | "auto_improvement";

/** The outcome of a single recorded interaction. */
export interface ImprovementSignal {
  id: string;
  workspaceId: string;
  packId: string;
  toolName: string;
  sessionId: string;
  /** The message the signal belongs to, when it belongs to one. */
  messageId?: string | null;
  outcome: SignalOutcome;
  userRating?: UserRating;
  verifierAccepted: boolean;
  latencyMs: number;
  costUsd: number;
  createdAt: Date;
}

/** The context of a negative evaluation. It never carries conversation text. */
export interface FeedbackContext {
  workspaceId: string;
  packId: string;
  toolName: string;
  /** The rated message, when the rating belongs to one. */
  messageId?: string | null;
  verifierAccepted: boolean;
  latencyMs?: number;
  costUsd?: number;
}

/** The exact shape that reaches the store. Extra fields are dropped. */
export interface StoredImprovementSignal {
  id: string;
  workspaceId: string;
  packId: string;
  toolName: string;
  sessionId: string;
  messageId: string | null;
  outcome: SignalOutcome;
  userRating: UserRating | null;
  verifierAccepted: boolean;
  latencyMs: number;
  costUsd: number;
  createdAt: Date;
}

/** A half open interval [start, end). */
export interface DateRange {
  start: Date;
  end: Date;
}

export interface AcceptanceCriterion {
  id: string;
  requirement: string;
  statement: string;
  check: string;
  critical: boolean;
}

export interface AcceptanceCriteria {
  packId: string;
  version: string;
  apiVersion: string;
  description: string;
  criteria: AcceptanceCriterion[];
}

/** A proposed change to a pack playbook. */
export interface PlaybookUpdate {
  packId: string;
  version: string;
  content: string;
  changedBy?: string | null;
  rationale?: string;
  /** The criteria the update changes. */
  affectedCriterionIds: string[];
  /** The criteria the update re-validates. */
  validatedCriterionIds: string[];
}

export interface PlaybookVersion {
  id: string;
  packId: string;
  version: string;
  content: string;
  changeSource: ChangeSource;
  changedBy: string | null;
  acceptanceCriteriaValidated: boolean;
  rollbackOf: string | null;
  createdAt: Date;
}

export interface UpdateResult {
  applied: boolean;
  packId: string;
  version: string | null;
  rejected: boolean;
  conflicts: string[];
  reviewRequested: boolean;
  recordId: string | null;
}

export interface FailurePoint {
  toolName: string;
  packId: string;
  count: number;
}

export interface SlowTool {
  toolName: string;
  averageLatencyMs: number;
  samples: number;
}

export interface RejectedClaim {
  packId: string;
  toolName: string;
  count: number;
}

export interface WeeklyReport {
  workspaceId: string;
  range: DateRange;
  generatedAt: Date;
  totalSignals: number;
  successCount: number;
  failureCount: number;
  partialCount: number;
  successRate: number;
  mostFrequentFailurePoints: FailurePoint[];
  slowestTools: SlowTool[];
  mostRejectedClaims: RejectedClaim[];
  negativeFeedbackCount: number;
}

export interface PerformanceDiff {
  packId: string;
  currentWeek: DateRange;
  prevWeek: DateRange;
  currentSuccessRate: number;
  previousSuccessRate: number;
  currentSamples: number;
  previousSamples: number;
  dropPoints: number;
  dropRatio: number;
  hasBaseline: boolean;
  regressed: boolean;
}

export interface ManualReviewRequest {
  packId: string;
  version: string;
  conflicts: string[];
  rationale: string;
  createdAt: Date;
}

export interface OwnerRegressionNotice {
  packId: string;
  currentSuccessRate: number;
  previousSuccessRate: number;
  dropPoints: number;
  createdAt: Date;
}

/** The percentage points a success rate may drop before the owner is warned. */
export const REGRESSION_DROP_THRESHOLD_POINTS = 10;

/** The length of the window the weekly analysis looks at. */
export const WEEK_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

export interface ImprovementSignalStore {
  insert(signal: StoredImprovementSignal): Promise<void>;
  listByWorkspace(workspaceId: string, range: DateRange): Promise<StoredImprovementSignal[]>;
  listByPack(
    packId: string,
    range: DateRange,
    workspaceId?: string
  ): Promise<StoredImprovementSignal[]>;
}

export interface PlaybookVersionStore {
  insert(version: PlaybookVersion): Promise<void>;
  get(packId: string, version: string): Promise<PlaybookVersion | null>;
  getLatest(packId: string): Promise<PlaybookVersion | null>;
  list(packId: string): Promise<PlaybookVersion[]>;
}

export interface AcceptanceCriteriaStore {
  load(packId: string): Promise<AcceptanceCriteria | null>;
}

export interface ReviewRequestSink {
  request(request: ManualReviewRequest): Promise<void>;
}

export interface OwnerNotifier {
  notifyRegression(notice: OwnerRegressionNotice): Promise<void>;
}

export interface WeeklyReportStore {
  save(report: WeeklyReport): Promise<void>;
}

export interface SelfImprovementPipelinePorts {
  signals: ImprovementSignalStore;
  playbooks: PlaybookVersionStore;
  criteria: AcceptanceCriteriaStore;
  reviews: ReviewRequestSink;
  notifier: OwnerNotifier;
  reports: WeeklyReportStore;
  clock?: () => Date;
  idFactory?: () => string;
}

export interface SelfImprovementPipeline {
  recordSignal(signal: ImprovementSignal): Promise<StoredImprovementSignal>;
  recordNegativeFeedback(
    sessionId: string,
    context: FeedbackContext
  ): Promise<StoredImprovementSignal>;
  runWeeklyAnalysis(workspaceId: string): Promise<WeeklyReport>;
  comparePerformance(
    packId: string,
    currentWeek: DateRange,
    prevWeek: DateRange,
    workspaceId?: string
  ): Promise<PerformanceDiff>;
  applyAutoUpdate(packId: string, update: PlaybookUpdate): Promise<UpdateResult>;
  rollback(packId: string, targetVersion: string): Promise<PlaybookVersion>;
}

/**
 * Copies the metadata fields of a signal into the stored shape.
 *
 * The copy is explicit on purpose: a caller that smuggles conversation text
 * into the signal object loses it here, so no conversation content can reach
 * the database (Req 6.3, Property 13).
 */
export function toStoredSignal(
  signal: ImprovementSignal
): StoredImprovementSignal {
  return {
    id: signal.id,
    workspaceId: signal.workspaceId,
    packId: signal.packId,
    toolName: signal.toolName,
    sessionId: signal.sessionId,
    messageId: signal.messageId ?? null,
    outcome: signal.outcome,
    userRating: signal.userRating ?? null,
    verifierAccepted: signal.verifierAccepted,
    latencyMs: signal.latencyMs,
    costUsd: signal.costUsd,
    createdAt: signal.createdAt,
  };
}

/** The success rate of a set of signals in percent. */
export function computeSuccessRate(signals: StoredImprovementSignal[]): number {
  if (signals.length === 0) return 0;
  const successes = signals.filter((signal) => signal.outcome === "success");
  return (successes.length / signals.length) * 100;
}

/** The most frequent failure points, ordered by count then name. */
export function computeFailurePoints(
  signals: StoredImprovementSignal[]
): FailurePoint[] {
  const counters = new Map<string, FailurePoint>();
  for (const signal of signals) {
    if (signal.outcome !== "failure") continue;
    const key = `${signal.packId}::${signal.toolName}`;
    const existing = counters.get(key);
    if (existing) {
      existing.count += 1;
    } else {
      counters.set(key, {
        packId: signal.packId,
        toolName: signal.toolName,
        count: 1,
      });
    }
  }
  return [...counters.values()].sort(
    (a, b) => b.count - a.count || a.toolName.localeCompare(b.toolName)
  );
}

/** The slowest tools by average latency, ordered by latency then name. */
export function computeSlowestTools(signals: StoredImprovementSignal[]): SlowTool[] {
  const totals = new Map<string, { total: number; samples: number }>();
  for (const signal of signals) {
    const existing = totals.get(signal.toolName);
    if (existing) {
      existing.total += signal.latencyMs;
      existing.samples += 1;
    } else {
      totals.set(signal.toolName, { total: signal.latencyMs, samples: 1 });
    }
  }
  return [...totals.entries()]
    .map(([toolName, entry]) => ({
      toolName,
      averageLatencyMs: entry.total / entry.samples,
      samples: entry.samples,
    }))
    .sort(
      (a, b) => b.averageLatencyMs - a.averageLatencyMs || a.toolName.localeCompare(b.toolName)
    );
}

/** The claims the Verifier rejected most, grouped by pack and tool. */
export function computeRejectedClaims(
  signals: StoredImprovementSignal[]
): RejectedClaim[] {
  const counters = new Map<string, RejectedClaim>();
  for (const signal of signals) {
    if (signal.verifierAccepted) continue;
    const key = `${signal.packId}::${signal.toolName}`;
    const existing = counters.get(key);
    if (existing) {
      existing.count += 1;
    } else {
      counters.set(key, {
        packId: signal.packId,
        toolName: signal.toolName,
        count: 1,
      });
    }
  }
  return [...counters.values()].sort(
    (a, b) => b.count - a.count || a.toolName.localeCompare(b.toolName)
  );
}

/**
 * Finds the conflicts between a proposed update and the approved criteria.
 *
 * A conflict is an unknown criterion id, or a critical criterion the update
 * changes without re-validating it. A missing criteria file is a conflict too:
 * the pipeline fails closed.
 */
export function findCriteriaConflicts(
  criteria: AcceptanceCriteria | null,
  update: PlaybookUpdate
): string[] {
  if (!criteria) {
    return ["acceptance-criteria.json is missing"];
  }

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

export class SelfImprovementService implements SelfImprovementPipeline {
  private readonly _ports: SelfImprovementPipelinePorts;
  private readonly _now: () => Date;
  private readonly _idFactory: () => string;

  constructor(ports: SelfImprovementPipelinePorts) {
    this._ports = ports;
    this._now = ports.clock ?? (() => new Date());
    this._idFactory = ports.idFactory ?? (() => `imp-${this._now().getTime()}`);
  }

  async recordSignal(
    signal: ImprovementSignal
  ): Promise<StoredImprovementSignal> {
    const stored = toStoredSignal(signal);
    await this._ports.signals.insert(stored);
    return stored;
  }

  async recordNegativeFeedback(
    sessionId: string,
    context: FeedbackContext
  ): Promise<StoredImprovementSignal> {
    const now = this._now();
    const signal: ImprovementSignal = {
      id: this._idFactory(),
      workspaceId: context.workspaceId,
      packId: context.packId,
      toolName: context.toolName,
      sessionId,
      messageId: context.messageId ?? null,
      outcome: "failure",
      userRating: "negative",
      verifierAccepted: context.verifierAccepted,
      latencyMs: context.latencyMs ?? 0,
      costUsd: context.costUsd ?? 0,
      createdAt: now,
    };
    return this.recordSignal(signal);
  }

  async runWeeklyAnalysis(workspaceId: string): Promise<WeeklyReport> {
    const now = this._now();
    const range: DateRange = {
      start: new Date(now.getTime() - WEEK_WINDOW_MS),
      end: now,
    };
    const signals = await this._ports.signals.listByWorkspace(workspaceId, range);

    const report: WeeklyReport = {
      workspaceId,
      range,
      generatedAt: now,
      totalSignals: signals.length,
      successCount: signals.filter((signal) => signal.outcome === "success").length,
      failureCount: signals.filter((signal) => signal.outcome === "failure").length,
      partialCount: signals.filter((signal) => signal.outcome === "partial").length,
      successRate: computeSuccessRate(signals),
      mostFrequentFailurePoints: computeFailurePoints(signals),
      slowestTools: computeSlowestTools(signals),
      mostRejectedClaims: computeRejectedClaims(signals),
      negativeFeedbackCount: signals.filter(
        (signal) => signal.userRating === "negative"
      ).length,
    };

    await this._ports.reports.save(report);
    return report;
  }

  async comparePerformance(
    packId: string,
    currentWeek: DateRange,
    prevWeek: DateRange,
    workspaceId?: string
  ): Promise<PerformanceDiff> {
    const [current, previous] = await Promise.all([
      this._ports.signals.listByPack(packId, currentWeek, workspaceId),
      this._ports.signals.listByPack(packId, prevWeek, workspaceId),
    ]);

    const currentSuccessRate = computeSuccessRate(current);
    const previousSuccessRate = computeSuccessRate(previous);
    const hasBaseline = previous.length > 0;
    const dropPoints = previousSuccessRate - currentSuccessRate;
    const dropRatio =
      previousSuccessRate > 0 ? dropPoints / previousSuccessRate : 0;

    const diff: PerformanceDiff = {
      packId,
      currentWeek,
      prevWeek,
      currentSuccessRate,
      previousSuccessRate,
      currentSamples: current.length,
      previousSamples: previous.length,
      dropPoints,
      dropRatio,
      hasBaseline,
      regressed:
        hasBaseline && dropPoints > REGRESSION_DROP_THRESHOLD_POINTS,
    };

    // Req 6.4: the owner is notified as soon as the success rate of a pack
    // drops by more than ten points against the previous week.
    if (diff.regressed) {
      await this._ports.notifier.notifyRegression({
        packId: diff.packId,
        currentSuccessRate: diff.currentSuccessRate,
        previousSuccessRate: diff.previousSuccessRate,
        dropPoints: diff.dropPoints,
        createdAt: this._now(),
      });
    }

    return diff;
  }

  async applyAutoUpdate(
    packId: string,
    update: PlaybookUpdate
  ): Promise<UpdateResult> {
    const now = this._now();
    const criteria = await this._ports.criteria.load(packId);
    const conflicts = findCriteriaConflicts(criteria, update);

    if (update.packId !== packId) {
      conflicts.push("the update targets another pack");
    }
    if (!update.version.trim()) {
      conflicts.push("the update has no version");
    }
    if (!update.content.trim()) {
      conflicts.push("the update has no content");
    }

    const recordId = this._idFactory();
    const version: PlaybookVersion = {
      id: recordId,
      packId,
      version: update.version,
      content: update.content,
      changeSource: "auto_improvement",
      changedBy: update.changedBy ?? null,
      acceptanceCriteriaValidated: conflicts.length === 0,
      rollbackOf: null,
      createdAt: now,
    };

    await this._ports.playbooks.insert(version);

    if (conflicts.length > 0) {
      await this._ports.reviews.request({
        packId,
        version: update.version,
        conflicts,
        rationale: update.rationale ?? "",
        createdAt: now,
      });
      return {
        applied: false,
        packId,
        version: null,
        rejected: true,
        conflicts,
        reviewRequested: true,
        recordId,
      };
    }

    return {
      applied: true,
      packId,
      version: update.version,
      rejected: false,
      conflicts: [],
      reviewRequested: false,
      recordId,
    };
  }

  async rollback(
    packId: string,
    targetVersion: string
  ): Promise<PlaybookVersion> {
    const target = await this._ports.playbooks.get(packId, targetVersion);
    if (!target) {
      throw new Error(`unknown playbook version ${targetVersion}`);
    }
    if (!target.acceptanceCriteriaValidated) {
      throw new Error(
        `playbook version ${targetVersion} was never validated against the acceptance criteria`
      );
    }

    const now = this._now();
    const record: PlaybookVersion = {
      id: this._idFactory(),
      packId,
      version: `${target.version}-rollback-${now.getTime()}`,
      content: target.content,
      changeSource: "auto_improvement",
      changedBy: target.changedBy,
      acceptanceCriteriaValidated: target.acceptanceCriteriaValidated,
      rollbackOf: target.id,
      createdAt: now,
    };

    await this._ports.playbooks.insert(record);
    return record;
  }
}
