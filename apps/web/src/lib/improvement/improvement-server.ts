// ── Self-improvement pipeline: server adapters (Professional AI Harness) ─────
// Spec: Professional AI Harness  |  Requirements: 6.1 - 6.8
//
// The Supabase implementations of the pure pipeline ports plus the loader for
// the approved acceptance criteria of a Skill Pack.

import "server-only";

import { randomUUID } from "node:crypto";
import * as path from "node:path";

import type { SupabaseClient } from "@supabase/supabase-js";

import {
  nodeFsAdapter,
  PACK_ID_PATTERN,
  resolveSkillPacksDir,
  type PackFsAdapter,
} from "@/lib/registry/packs-dir";

import type { ImprovementRecorder } from "@/lib/hermas/wiring";

import {
  type AcceptanceCriteria,
  type AcceptanceCriteriaStore,
  type DateRange,
  type FeedbackContext,
  type ImprovementSignalStore,
  type ManualReviewRequest,
  type OwnerNotifier,
  type OwnerRegressionNotice,
  type PlaybookUpdate,
  type PlaybookVersion,
  type PlaybookVersionStore,
  type ReviewRequestSink,
  type SelfImprovementPipeline,
  type SelfImprovementPipelinePorts,
  type StoredImprovementSignal,
  type WeeklyReport,
  type WeeklyReportStore,
  SelfImprovementService,
} from "@/lib/improvement/self-improvement-pipeline";

interface ImprovementSignalRow {
  id: string;
  workspace_id: string;
  pack_id: string;
  tool_name: string;
  session_id: string;
  message_id: string | null;
  outcome: string;
  user_rating: string | null;
  verifier_accepted: boolean;
  latency_ms: number | null;
  cost_usd: number | null;
  created_at: string;
}

interface PlaybookVersionRow {
  id: string;
  pack_id: string;
  version: string;
  content: string;
  change_source: string;
  changed_by: string | null;
  acceptance_criteria_validated: boolean;
  rollback_of: string | null;
  created_at: string;
}

function rowToSignal(row: ImprovementSignalRow): StoredImprovementSignal {
  return {
    id: row.id,
    workspaceId: row.workspace_id,
    packId: row.pack_id,
    toolName: row.tool_name,
    sessionId: row.session_id,
    messageId: row.message_id ?? null,
    outcome: row.outcome as StoredImprovementSignal["outcome"],
    userRating:
      row.user_rating === "positive" || row.user_rating === "negative"
        ? row.user_rating
        : null,
    verifierAccepted: row.verifier_accepted,
    latencyMs: row.latency_ms ?? 0,
    costUsd: row.cost_usd ?? 0,
    createdAt: new Date(row.created_at),
  };
}

function rowToPlaybookVersion(row: PlaybookVersionRow): PlaybookVersion {
  return {
    id: row.id,
    packId: row.pack_id,
    version: row.version,
    content: row.content,
    changeSource: row.change_source as PlaybookVersion["changeSource"],
    changedBy: row.changed_by,
    acceptanceCriteriaValidated: row.acceptance_criteria_validated,
    rollbackOf: row.rollback_of,
    createdAt: new Date(row.created_at),
  };
}

export function createSupabaseImprovementSignalStore(
  client: SupabaseClient
): ImprovementSignalStore {
  return {
    async insert(signal: StoredImprovementSignal): Promise<void> {
      const { error } = await client.from("improvement_signals").insert({
        id: signal.id,
        workspace_id: signal.workspaceId,
        pack_id: signal.packId,
        tool_name: signal.toolName,
        session_id: signal.sessionId,
        message_id: signal.messageId,
        outcome: signal.outcome,
        user_rating: signal.userRating,
        verifier_accepted: signal.verifierAccepted,
        latency_ms: signal.latencyMs,
        cost_usd: signal.costUsd,
        created_at: signal.createdAt.toISOString(),
      });
      if (error) {
        throw new Error(`Failed to store the improvement signal: ${error.message}`);
      }
    },
    async listByWorkspace(
      workspaceId: string,
      range: DateRange
    ): Promise<StoredImprovementSignal[]> {
      const { data, error } = await client
        .from("improvement_signals")
        .select("*")
        .eq("workspace_id", workspaceId)
        .gte("created_at", range.start.toISOString())
        .lt("created_at", range.end.toISOString());
      if (error) {
        throw new Error(`Failed to read the improvement signals: ${error.message}`);
      }
      return ((data ?? []) as unknown as ImprovementSignalRow[]).map(rowToSignal);
    },
    async listByPack(
      packId: string,
      range: DateRange,
      workspaceId?: string
    ): Promise<StoredImprovementSignal[]> {
      let query = client
        .from("improvement_signals")
        .select("*")
        .eq("pack_id", packId)
        .gte("created_at", range.start.toISOString())
        .lt("created_at", range.end.toISOString());
      if (workspaceId) {
        query = query.eq("workspace_id", workspaceId);
      }
      const { data, error } = await query;
      if (error) {
        throw new Error(`Failed to read the improvement signals: ${error.message}`);
      }
      return ((data ?? []) as unknown as ImprovementSignalRow[]).map(rowToSignal);
    },
  };
}

export function createSupabasePlaybookVersionStore(
  client: SupabaseClient
): PlaybookVersionStore {
  return {
    async insert(version: PlaybookVersion): Promise<void> {
      const { error } = await client.from("playbook_versions").insert({
        id: version.id,
        pack_id: version.packId,
        version: version.version,
        content: version.content,
        change_source: version.changeSource,
        changed_by: version.changedBy,
        acceptance_criteria_validated: version.acceptanceCriteriaValidated,
        rollback_of: version.rollbackOf,
        created_at: version.createdAt.toISOString(),
      });
      if (error) {
        throw new Error(`Failed to store the playbook version: ${error.message}`);
      }
    },
    async get(packId: string, version: string): Promise<PlaybookVersion | null> {
      const { data, error } = await client
        .from("playbook_versions")
        .select("*")
        .eq("pack_id", packId)
        .eq("version", version)
        .maybeSingle();
      if (error) {
        throw new Error(`Failed to read the playbook version: ${error.message}`);
      }
      return data ? rowToPlaybookVersion(data as unknown as PlaybookVersionRow) : null;
    },
    async getLatest(packId: string): Promise<PlaybookVersion | null> {
      const { data, error } = await client
        .from("playbook_versions")
        .select("*")
        .eq("pack_id", packId)
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      if (error) {
        throw new Error(`Failed to read the playbook version: ${error.message}`);
      }
      return data ? rowToPlaybookVersion(data as unknown as PlaybookVersionRow) : null;
    },
    async list(packId: string): Promise<PlaybookVersion[]> {
      const { data, error } = await client
        .from("playbook_versions")
        .select("*")
        .eq("pack_id", packId)
        .order("created_at", { ascending: false });
      if (error) {
        throw new Error(`Failed to read the playbook versions: ${error.message}`);
      }
      return ((data ?? []) as unknown as PlaybookVersionRow[]).map(rowToPlaybookVersion);
    },
  };
}

/**
 * Loads the approved acceptance criteria of a Skill Pack from disk.
 *
 * The pack id is the only path segment a caller can influence, so it is
 * validated against the canonical pack id pattern before it is joined.
 */
export function createFileAcceptanceCriteriaStore(
  fsAdapter: PackFsAdapter = nodeFsAdapter,
  startDir: string = process.cwd()
): AcceptanceCriteriaStore {
  return {
    async load(packId: string): Promise<AcceptanceCriteria | null> {
      if (!PACK_ID_PATTERN.test(packId)) return null;
      const packsDir = resolveSkillPacksDir(fsAdapter, startDir);
      const file = path.join(packsDir, packId, "acceptance-criteria.json");
      if (!fsAdapter.existsSync(file)) return null;
      const raw = fsAdapter.readFileSync(file, "utf-8");
      const parsed = JSON.parse(raw) as AcceptanceCriteria;
      if (!parsed || !Array.isArray(parsed.criteria)) return null;
      return parsed;
    },
  };
}

/** Writes the owner alerts of the pipeline into owner_alerts. */
export function createOwnerAlertSink(client: SupabaseClient): {
  reviews: ReviewRequestSink;
  notifier: OwnerNotifier;
} {
  async function insertAlert(
    kind: "pack_regression" | "manual_review",
    refKey: string,
    payload: Record<string, unknown>
  ): Promise<void> {
    const { error } = await client.from("owner_alerts").insert({
      kind,
      ref_key: refKey,
      payload,
      created_at: new Date().toISOString(),
    });
    if (error) {
      throw new Error(`Failed to store the owner alert: ${error.message}`);
    }
  }

  return {
    reviews: {
      async request(request: ManualReviewRequest): Promise<void> {
        await insertAlert("manual_review", request.packId, {
          version: request.version,
          conflicts: request.conflicts,
          rationale: request.rationale,
          createdAt: request.createdAt.toISOString(),
        });
      },
    },
    notifier: {
      async notifyRegression(notice: OwnerRegressionNotice): Promise<void> {
        await insertAlert("pack_regression", notice.packId, {
          currentSuccessRate: notice.currentSuccessRate,
          previousSuccessRate: notice.previousSuccessRate,
          dropPoints: notice.dropPoints,
          createdAt: notice.createdAt.toISOString(),
        });
      },
    },
  };
}

export function createSupabaseWeeklyReportStore(
  client: SupabaseClient
): WeeklyReportStore {
  return {
    async save(report: WeeklyReport): Promise<void> {
      const { error } = await client.from("improvement_weekly_reports").insert({
        workspace_id: report.workspaceId,
        range_start: report.range.start.toISOString(),
        range_end: report.range.end.toISOString(),
        total_signals: report.totalSignals,
        success_rate: report.successRate,
        report: JSON.parse(JSON.stringify(report)),
        generated_at: report.generatedAt.toISOString(),
      });
      if (error) {
        throw new Error(`Failed to store the weekly report: ${error.message}`);
      }
    },
  };
}

/** Builds the whole pipeline on top of the Supabase adapters. */
export function createServerSelfImprovementPipeline(
  client: SupabaseClient,
  overrides: Partial<SelfImprovementPipelinePorts> = {}
): SelfImprovementPipeline {
  const alerts = createOwnerAlertSink(client);
  const ports: SelfImprovementPipelinePorts = {
    signals: createSupabaseImprovementSignalStore(client),
    playbooks: createSupabasePlaybookVersionStore(client),
    criteria: createFileAcceptanceCriteriaStore(),
    reviews: alerts.reviews,
    notifier: alerts.notifier,
    reports: createSupabaseWeeklyReportStore(client),
    ...overrides,
  };
  return new SelfImprovementService(ports);
}

export type { PlaybookUpdate };

/**
 * The workspace ids that have at least one recorded signal.
 * Used by the weekly cron to know which workspaces to analyse.
 */
export async function listWorkspacesWithSignals(
  client: SupabaseClient
): Promise<string[]> {
  const { data, error } = await client
    .from("improvement_signals")
    .select("workspace_id")
    .limit(5000);
  if (error) {
    throw new Error(`Failed to list the workspaces with signals: ${error.message}`);
  }
  const rows = (data ?? []) as unknown as Array<{ workspace_id: string | null }>;
  const ids = new Set<string>();
  for (const row of rows) {
    if (typeof row.workspace_id === "string" && row.workspace_id.length > 0) {
      ids.add(row.workspace_id);
    }
  }
  return [...ids];
}

/**
 * The pack ids that recorded at least one signal since the given date.
 * Used by the weekly cron to compare each pack against the previous week.
 */
export async function listPackIdsWithSignals(
  client: SupabaseClient,
  since: Date,
  workspaceId?: string
): Promise<string[]> {
  let query = client
    .from("improvement_signals")
    .select("pack_id")
    .gte("created_at", since.toISOString())
    .limit(5000);
  if (workspaceId) {
    query = query.eq("workspace_id", workspaceId);
  }
  const { data, error } = await query;
  if (error) {
    throw new Error(`Failed to list the packs with signals: ${error.message}`);
  }
  const rows = (data ?? []) as unknown as Array<{ pack_id: string | null }>;
  const ids = new Set<string>();
  for (const row of rows) {
    if (typeof row.pack_id === "string" && row.pack_id.length > 0) {
      ids.add(row.pack_id);
    }
  }
  return [...ids];
}

/**
 * Adapts the Self-Improvement Pipeline to the recorder port HERMAS and the
 * assistant use.
 *
 * The port carries metadata only — never conversation text — so the recorder
 * cannot become a side channel for the content of a chat (Req 6.3).
 */
export function createImprovementRecorder(
  pipeline: SelfImprovementPipeline,
  idFactory: () => string = () => randomUUID()
): ImprovementRecorder {
  return async (signal, options) => {
    // An aborted signal means the platform path is already recording this
    // outcome: recording it twice would duplicate the improvement signal.
    if (options?.signal?.aborted) return;
    await pipeline.recordSignal({
      id: idFactory(),
      workspaceId: signal.workspaceId,
      packId: signal.packId,
      toolName: signal.toolName,
      sessionId: signal.sessionId,
      messageId: signal.messageId ?? null,
      outcome: signal.outcome,
      userRating: signal.userRating,
      verifierAccepted: signal.verifierAccepted,
      latencyMs: signal.latencyMs,
      costUsd: signal.costUsd,
      createdAt: signal.createdAt,
    });
  };
}

/**
 * The recorder that captures a negative evaluation (Req 6.3).
 *
 * The rating and the context are kept; the conversation text is not part of
 * the port at all, so it cannot be stored.
 */
export function createNegativeFeedbackRecorder(
  pipeline: SelfImprovementPipeline,
  idFactory: () => string = () => randomUUID()
): (
  sessionId: string,
  context: FeedbackContext
) => Promise<StoredImprovementSignal> {
  return (sessionId, context) => pipeline.recordNegativeFeedback(sessionId, context);
}
