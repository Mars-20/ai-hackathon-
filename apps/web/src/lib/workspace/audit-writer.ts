/**
 * The workspace audit trail writer.
 *
 * The trail is append-only: the store port only exposes `insert` and `list`,
 * so there is no code path that can update or delete a recorded event. The
 * database backs this up with row level security that has no update and no
 * delete policy (migration `20261016000001_rls_policies.sql`).
 *
 * Pure module: no `server-only`, no Supabase import.
 */

import { HERMAS_AUDIT_ACTION_TYPES } from "@/lib/hermas/types";

/**
 * Every activity type the audit trail knows about (Req 3.3): entity
 * create/update/delete, tool calls, HERMAS decisions, L3 approval requests and
 * outcomes, session revocations, role changes, usage limit changes and data
 * erasure requests.
 */
export const AUDIT_ACTION_TYPES = {
  ENTITY_CREATED: "entity:created",
  ENTITY_UPDATED: "entity:updated",
  ENTITY_DELETED: "entity:deleted",
  TOOL_INVOKED: "tool:invoked",
  HERMAS_DECISION: HERMAS_AUDIT_ACTION_TYPES.DECISION,
  L3_APPROVAL_REQUESTED: HERMAS_AUDIT_ACTION_TYPES.L3_REQUESTED,
  L3_APPROVAL_GRANTED: HERMAS_AUDIT_ACTION_TYPES.L3_GRANTED,
  L3_APPROVAL_DENIED: HERMAS_AUDIT_ACTION_TYPES.L3_DENIED,
  SESSION_REVOKED: "session:revoked",
  MEMBER_ROLE_CHANGED: "member:role_changed",
  USAGE_LIMITS_SET: "usage:limits:set",
  DATA_ERASURE_REQUESTED: "data:erasure_requested",
  CONSENT_VERIFIED: "consent:verified",
  CONSENT_REJECTED: "consent:rejected",
  DATA_RETENTION_PURGED: "data:retention_purged",
  DATA_ERASURE_COMPLETED: "data:erasure_completed",
} as const;

export type AuditActionType =
  (typeof AUDIT_ACTION_TYPES)[keyof typeof AUDIT_ACTION_TYPES];

export const ALL_AUDIT_ACTION_TYPES: readonly AuditActionType[] = [
  AUDIT_ACTION_TYPES.ENTITY_CREATED,
  AUDIT_ACTION_TYPES.ENTITY_UPDATED,
  AUDIT_ACTION_TYPES.ENTITY_DELETED,
  AUDIT_ACTION_TYPES.TOOL_INVOKED,
  AUDIT_ACTION_TYPES.HERMAS_DECISION,
  AUDIT_ACTION_TYPES.L3_APPROVAL_REQUESTED,
  AUDIT_ACTION_TYPES.L3_APPROVAL_GRANTED,
  AUDIT_ACTION_TYPES.L3_APPROVAL_DENIED,
  AUDIT_ACTION_TYPES.SESSION_REVOKED,
  AUDIT_ACTION_TYPES.MEMBER_ROLE_CHANGED,
  AUDIT_ACTION_TYPES.USAGE_LIMITS_SET,
  AUDIT_ACTION_TYPES.DATA_ERASURE_REQUESTED,
  AUDIT_ACTION_TYPES.CONSENT_VERIFIED,
  AUDIT_ACTION_TYPES.CONSENT_REJECTED,
  AUDIT_ACTION_TYPES.DATA_RETENTION_PURGED,
  AUDIT_ACTION_TYPES.DATA_ERASURE_COMPLETED,
];

/** The audit trail keeps at least 24 months of history (Req 3.4). */
export const AUDIT_TRAIL_RETENTION_MONTHS = 24;

export interface AuditEvent {
  workspaceId: string;
  actorId: string;
  actionType: AuditActionType;
  entityType?: string;
  entityId?: string;
  packId?: string;
  payload?: Record<string, unknown>;
  ipAddress?: string;
}

export interface AuditRecord {
  id: string;
  workspaceId: string;
  actorId: string;
  actionType: string;
  entityType: string | null;
  entityId: string | null;
  packId: string | null;
  payload: Record<string, unknown>;
  ipAddress: string | null;
  /** Millisecond precision, matching the `timestamptz(3)` column. */
  createdAt: Date;
}

export interface AuditFilters {
  actorId?: string;
  actionType?: AuditActionType | readonly AuditActionType[];
  from?: Date;
  to?: Date;
  limit?: number;
}

/**
 * The append-only store.
 *
 * There is deliberately no `update` and no `delete`: the trail can only grow.
 */
export interface AuditTrailStore {
  insert(record: AuditRecord): Promise<{ id: string }>;
  list(query: {
    workspaceId: string;
    actorId?: string;
    actionType?: string;
    from?: Date;
    to?: Date;
  }): Promise<AuditRecord[]>;
}

export interface AuditWriterOptions {
  store: AuditTrailStore;
  now?: () => Date;
  idFactory?: () => string;
}

export class AuditWriter {
  private readonly _store: AuditTrailStore;
  private readonly _now: () => Date;
  private readonly _idFactory: () => string;

  constructor(options: AuditWriterOptions) {
    this._store = options.store;
    this._now = options.now ?? (() => new Date());
    this._idFactory = options.idFactory ?? (() => `audit-${Date.now()}`);
  }

  /** Records one activity. The timestamp keeps millisecond precision. */
  async writeAuditEvent(event: AuditEvent): Promise<AuditRecord> {
    const createdAt = new Date(this._now().getTime());
    const record: AuditRecord = {
      id: this._idFactory(),
      workspaceId: event.workspaceId,
      actorId: event.actorId,
      actionType: event.actionType,
      entityType: event.entityType ?? null,
      entityId: event.entityId ?? null,
      packId: event.packId ?? null,
      payload: event.payload ?? {},
      ipAddress: event.ipAddress ?? null,
      createdAt,
    };
    await this._store.insert(record);
    return record;
  }

  /** The filter interface of the trail (Req 3.4). */
  async queryAuditTrail(
    workspaceId: string,
    filters: AuditFilters = {},
  ): Promise<AuditRecord[]> {
    const actionTypes = normaliseActionTypes(filters.actionType);
    const records = await this._store.list({
      workspaceId,
      actorId: filters.actorId,
      actionType: actionTypes && actionTypes.length === 1 ? actionTypes[0] : undefined,
      from: filters.from,
      to: filters.to,
    });

    const filtered = records.filter((record) => {
      if (filters.actorId && record.actorId !== filters.actorId) return false;
      if (actionTypes && actionTypes.length > 0) {
        if (!(actionTypes as string[]).includes(record.actionType)) return false;
      }
      if (filters.from && record.createdAt.getTime() < filters.from.getTime()) {
        return false;
      }
      if (filters.to && record.createdAt.getTime() > filters.to.getTime()) {
        return false;
      }
      return true;
    });

    const limited =
      typeof filters.limit === "number" && filters.limit >= 0
        ? filtered.slice(0, filters.limit)
        : filtered;
    return limited;
  }

  /** Exports the filtered trail as CSV or JSON (Req 3.4). */
  async exportAuditTrail(
    workspaceId: string,
    filters: AuditFilters = {},
    format: "csv" | "json" = "csv",
  ): Promise<string> {
    const records = await this.queryAuditTrail(workspaceId, filters);
    if (format === "json") {
      return JSON.stringify(records, null, 2);
    }
    return recordsToCsv(records);
  }
}

function normaliseActionTypes(
  actionType: AuditFilters["actionType"],
): AuditActionType[] | null {
  if (!actionType) return null;
  if (Array.isArray(actionType)) {
    return [...actionType] as AuditActionType[];
  }
  return [actionType as AuditActionType];
}

const AUDIT_CSV_COLUMNS = [
  "id",
  "created_at",
  "actor_id",
  "action_type",
  "entity_type",
  "entity_id",
  "pack_id",
  "payload",
] as const;

/** Renders records as RFC 4180 CSV. */
export function recordsToCsv(records: AuditRecord[]): string {
  const lines = [AUDIT_CSV_COLUMNS.join(",")];
  for (const record of records) {
    lines.push(
      [
        record.id,
        record.createdAt.toISOString(),
        record.actorId,
        record.actionType,
        record.entityType ?? "",
        record.entityId ?? "",
        record.packId ?? "",
        JSON.stringify(record.payload ?? {}),
      ]
        .map(csvCell)
        .join(","),
    );
  }
  return lines.join("\n");
}

function csvCell(value: string): string {
  // The audit trail holds actor and entity values that an attacker may have
  // controlled: a cell that a spreadsheet reads as a formula is neutralised.
  const safe = /^\s*[=+\-@]|^[\t\r]/.test(value) ? `'${value}` : value;
  if (/[",\n\r]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}
