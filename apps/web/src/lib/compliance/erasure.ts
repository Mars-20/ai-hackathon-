// Right to Erasure core (Req 11.3).
//
// This module is pure. It owns the deadlines, the table plan and the written
// confirmation text. The database work lives in `compliance-server.ts` and the
// API routes.

import {
  erasureManagedTables,
  erasureOrder,
  type TenantScopeKind,
  type TenantTable,
} from "@/lib/compliance/tenant-tables";

/** Contractual ceiling: a full deletion must complete within 30 days. */
export const ERASURE_HARD_DELETE_CEILING_DAYS = 30;

/** Operational target: the hard delete runs within 24 hours of the request. */
export const ERASURE_OPERATIONAL_TARGET_HOURS = 24;

export interface ErasureDeadlines {
  /** When the erasure was requested. */
  requestedAt: string;
  /** When the tenant data was soft deleted (immediately on request). */
  softDeletedAt: string;
  /** Operational target for the hard delete. */
  operationalDeadlineAt: string;
  /** Contractual ceiling for the hard delete. */
  hardDeleteDueAt: string;
}

export function computeErasureDeadlines(now: Date): ErasureDeadlines {
  const operational = new Date(now.getTime());
  operational.setHours(operational.getHours() + ERASURE_OPERATIONAL_TARGET_HOURS);
  const ceiling = new Date(now.getTime());
  ceiling.setDate(ceiling.getDate() + ERASURE_HARD_DELETE_CEILING_DAYS);
  return {
    requestedAt: now.toISOString(),
    softDeletedAt: now.toISOString(),
    operationalDeadlineAt: operational.toISOString(),
    hardDeleteDueAt: ceiling.toISOString(),
  };
}

/** True when `now` is still inside the 30-day hard-delete window. */
export function withinErasureWindow(dueAt: string, now: Date): boolean {
  return now.getTime() <= new Date(dueAt).getTime();
}

export type ErasureMode = "soft_delete" | "hard_delete";

export interface ErasureStep {
  table: string;
  mode: ErasureMode;
  scopeKind: TenantScopeKind;
  hopChain: string[];
  /** Column written during the soft delete phase, `null` for tables purged directly. */
  softDeleteColumn: string | null;
}

/**
 * Builds the erasure plan: every tenant table is soft deleted immediately, and
 * the tables that support a staged flow are hard deleted afterwards. The order
 * is deepest hop first so a child row disappears before its parent.
 */
export function buildErasurePlan(
  tables: readonly TenantTable[] = erasureManagedTables(),
): ErasureStep[] {
  const ordered = [...tables].sort((a, b) => {
    if (b.hopChain.length !== a.hopChain.length) return b.hopChain.length - a.hopChain.length;
    return a.tableName.localeCompare(b.tableName);
  });
  const steps: ErasureStep[] = [];
  for (const table of ordered) {
    steps.push({
      table: table.tableName,
      // A table without a soft-delete column cannot be staged: it is removed
      // outright during the immediate phase.
      mode: table.softDeleteColumn ? "soft_delete" : "hard_delete",
      scopeKind: table.scopeKind,
      hopChain: table.hopChain,
      softDeleteColumn: table.softDeleteColumn,
    });
  }
  for (const table of ordered) {
    if (!table.softDeleteColumn) continue;
    steps.push({
      table: table.tableName,
      mode: "hard_delete",
      scopeKind: table.scopeKind,
      hopChain: table.hopChain,
      softDeleteColumn: table.softDeleteColumn,
    });
  }
  return steps;
}

export interface ErasureConfirmationInput {
  requestId: string;
  email: string;
  workspaceId: string;
  deletedTables: string[];
  completedAt: string;
}

export interface ErasureConfirmationEmail {
  requestId: string;
  to: string;
  subject: string;
  body: string;
  workspaceId: string;
}

/**
 * Confirmation text recorded once the deletion completes (Req 11.3). The text
 * describes the actual deletion scope and does not claim backup removal.
 */
export function buildErasureConfirmation(
  input: ErasureConfirmationInput,
): ErasureConfirmationEmail {
  const tableList =
    input.deletedTables.length > 0
      ? input.deletedTables.map((table) => `  - ${table}`).join("\n")
      : "  - (no tenant tables were outstanding)";
  return {
    requestId: input.requestId,
    to: input.email,
    subject: "Your data erasure request is complete",
    workspaceId: input.workspaceId,
    body: [
      "Hello,",
      "",
      "Your Right to Erasure request for workspace " + input.workspaceId + " is complete.",
      "",
      "The tenant records listed below were removed from the active platform database as of " +
        input.completedAt + ".",
      "Provider-managed backups follow their own retention schedules and are not",
      "deleted by this application job.",
      "",
      "The following data stores were processed:",
      tableList,
      "",
      "If you believe any data belonging to you is still present, reply to this message",
      "and we will investigate.",
      "",
      "Kind regards,",
      "The AI-OS Compliance Team",
    ].join("\n"),
  };
}

/** Re-exported so callers do not need to reach into the registry module. */
export { erasureOrder };

export type ErasureStatus = "requested" | "soft_deleted" | "completed" | "confirmed";

export interface ErasureRequest {
  id: string;
  workspaceId: string;
  requestedBy: string;
  requestedAt: string;
  softDeletedAt: string | null;
  hardDeleteDueAt: string;
  status: ErasureStatus;
  confirmationEmail: string | null;
  confirmationRecordedAt: string | null;
  completedAt: string | null;
  deletedTables: string[];
}

/**
 * Port for the erasure tables. The Supabase implementation lives in
 * `compliance-server.ts`.
 */
export interface ErasureStore {
  /** Atomically fences the workspace and creates request + queue, or returns the fenced active request. */
  beginErasure(request: ErasureRequest): Promise<{
    status: "created" | "duplicate" | "blocked";
    requestId?: string;
    requestStatus?: ErasureRequest["status"];
    requestedAt?: string;
    softDeletedAt?: string | null;
    hardDeleteDueAt?: string;
    deletedTables?: string[];
    reason?: string;
  }>;
  /** Stamps `deleted_at` on every tenant row and returns the tables touched. */
  softDeleteWorkspace(workspaceId: string, at: string): Promise<string[]>;
  /** Removes the soft-deleted rows permanently and returns the tables touched. */
  hardDeleteWorkspace(workspaceId: string): Promise<string[]>;
  findRequest(requestId: string): Promise<ErasureRequest | null>;
  /** Requests whose hard-delete deadline has arrived. */
  findDue(now: string): Promise<ErasureRequest[]>;
  /** Returns false when OR retention/erasure/tombstone policy is pending. */
  canHardDeleteWorkspace(workspaceId: string): Promise<boolean>;
  markSoftDeleted(requestId: string, workspaceId: string, at: string, deletedTables: string[]): Promise<void>;
  markCompleted(requestId: string, workspaceId: string, at: string, deletedTables: string[]): Promise<void>;
  markConfirmationRecorded(requestId: string, at: string): Promise<void>;
}

/** Port for delivering the written erasure confirmation. */
export interface ErasureConfirmationSender {
  send(message: ErasureConfirmationEmail): Promise<void>;
}
