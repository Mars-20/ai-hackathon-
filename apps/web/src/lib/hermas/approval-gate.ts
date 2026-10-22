// ─────────────────────────────────────────────────────────────────────────────
// HERMAS — L3 Approval Gate
// Spec: Professional AI Harness  |  Requirements: 2.5, 2.6, 2.9, 10.3
//
// Two hard boundaries live here:
//
//   1. No L3 action executes before an explicit approval has been recorded in
//      `audit_trail` (Req 2.5, 2.9, 10.3).
//   2. A Verifier rejection is final — no proposal from HERMAS can upgrade it
//      (Req 2.9).
//
// The audit trail is the source of truth for approvals. The in-memory map is a
// cache for fast lookups, never the authority: an approval that is not in the
// trail does not exist.
// ─────────────────────────────────────────────────────────────────────────────

import { randomUUID } from "node:crypto";

import {
  AUTONOMY_RANK,
  HERMAS_AUDIT_ACTION_TYPES,
  type ApprovalResult,
  type ApprovalStatus,
  type L3Action,
  type L3ApprovalRequest,
  type PendingMessage,
  type VerifierDecision,
} from "./types";

// ── Audit trail port ─────────────────────────────────────────────────────────

/** A row written to `audit_trail`. */
export interface AuditRecord {
  id: string;
  actionType: string;
  entityId?: string | null;
  packId?: string | null;
  payload?: Record<string, unknown>;
  createdAt?: string;
  /** The tenant the row belongs to, when the recorder exposes it. */
  workspaceId?: string | null;
}

/** The write performed against `audit_trail`. */
export interface AuditEntry {
  workspaceId: string;
  actorId: string;
  actionType: string;
  entityType?: string;
  entityId?: string;
  packId?: string;
  payload?: Record<string, unknown>;
}

/**
 * The seam through which the approval gate talks to the audit trail.
 *
 * Production uses {@link supabaseAuditRecorder}; tests inject a fake so the
 * gate can be exercised without a database.
 */
export interface AuditRecorder {
  /** Appends a row. Returns the new row's id. */
  record(entry: AuditEntry): Promise<{ id: string }>;
  /**
   * Finds every row of a given action type for a given entity.
   *
   * When `workspaceId` is given, the lookup is restricted to that tenant, so
   * a grant recorded for one workspace can never authorise another one.
   */
  find(
    actionType: string,
    entityId: string,
    workspaceId?: string
  ): Promise<AuditRecord[]>;
}

/** `audit_trail` action types written by the gate. */
export const APPROVAL_AUDIT_TYPES = HERMAS_AUDIT_ACTION_TYPES;

// ── Verifier guard ───────────────────────────────────────────────────────────

/**
 * The outcome of trying to change a verifier decision.
 */
export interface VerifierGuardResult {
  /** The decision that actually stands. */
  decision: VerifierDecision;
  /** True when a proposed change was refused because the original was a rejection. */
  overridden: boolean;
}

/**
 * The Verifier guard — the only place a verifier decision may be changed.
 *
 * A `rejected` decision is FINAL. If HERMAS proposes any other outcome for a
 * rejected decision, the proposal is refused and `overridden` is true. No
 * caller can reach around this: it is a pure function, so the rule cannot be
 * skipped by forgetting a check somewhere else.
 *
 * Req 2.9
 */
export function guardVerifierDecision(
  current: VerifierDecision,
  proposed: VerifierDecision
): VerifierGuardResult {
  if (current === "rejected") {
    return { decision: "rejected", overridden: proposed !== "rejected" };
  }
  return { decision: proposed, overridden: false };
}

/**
 * True when a verifier decision is a rejection — such a decision may never be
 * upgraded.
 *
 * Req 2.9
 */
export function isRejectionFinal(decision: VerifierDecision): boolean {
  return decision === "rejected";
}

// ── Message prioritization ───────────────────────────────────────────────────

/**
 * Orders pending messages by autonomy level, L3 first.
 *
 * Req 2.6 — when several Packs report at once, the most privileged (and
 * therefore the most likely to need the user) comes first. The sort is stable,
 * so messages of the same level keep their original relative order.
 *
 * Req 2.6
 */
export function prioritizeMessages(messages: PendingMessage[]): PendingMessage[] {
  return [...messages].sort(
    (a, b) => AUTONOMY_RANK[b.autonomyLevel] - AUTONOMY_RANK[a.autonomyLevel]
  );
}

// ── L3 execution guard ───────────────────────────────────────────────────────

/** Why an L3 action was not executed. */
export type L3RefusalCode =
  | "NOT_REQUESTED"
  | "NOT_APPROVED"
  | "DENIED"
  | "APPROVAL_NOT_AUDITED"
  | "ACTION_MISMATCH"
  | "EXECUTION_ERROR";

/** Outcome of the guarded L3 execution path. */
export interface L3ExecutionOutcome<T = unknown> {
  /** True only when the action actually ran. */
  executed: boolean;
  /** The executor's return value, when the action ran. */
  result?: T;
  /** Why the action did not run. */
  code?: L3RefusalCode;
  /** Human-readable explanation. */
  reason?: string;
}

// ── Approval gate ────────────────────────────────────────────────────────────

/** Construction options for {@link ApprovalGate}. */
export interface ApprovalGateOptions {
  /** Where approvals are persisted. Defaults to the Supabase audit trail. */
  audit?: AuditRecorder;
  /** Clock, injectable for deterministic tests. */
  now?: () => Date;
}

/**
 * The L3 Approval Gate.
 *
 * Every L3 action in the platform goes through {@link requestL3Approval} before
 * it can run, and through {@link executeApprovedL3Action} to run at all.
 */
export class ApprovalGate {
  private readonly _audit: AuditRecorder;
  private readonly _now: () => Date;
  /**
   * The pending and decided approvals, keyed by tenant and action id.
   *
   * The tenant is part of the key on purpose: an approval belongs to exactly
   * one workspace, and a second workspace must never observe — let alone
   * decide — the approval of the first one.
   */
  private readonly _approvals = new Map<string, ApprovalResult>();

  constructor(options: ApprovalGateOptions = {}) {
    this._audit = options.audit ?? supabaseAuditRecorder;
    this._now = options.now ?? (() => new Date());
  }

  /** The tenant scoped cache key of an approval. */
  private _key(workspaceId: string, actionId: string): string {
    return `${workspaceId}::${actionId}`;
  }

  /**
   * Raises an approval request for an L3 action.
   *
   * The request is written to `audit_trail` BEFORE this method resolves, and
   * no part of the action is executed here. The returned result is `pending`
   * until an explicit grant is recorded.
   *
   * Req 2.5, 2.9
   */
  async requestL3Approval(action: L3Action): Promise<ApprovalResult> {
    if (!action.workspaceId) {
      throw new Error(
        `L3 action "${action.id}" carries no workspace. An approval is always ` +
          `bound to a tenant.`
      );
    }
    const request: L3ApprovalRequest = {
      actionId: action.id,
      packId: action.packId,
      packName: action.packName,
      description: action.description,
      autonomyLevel: "L3",
      requestedAt: this._now().toISOString(),
      workspaceId: action.workspaceId,
    };

    const { id } = await this._audit.record({
      workspaceId: action.workspaceId,
      actorId: action.requestedBy,
      actionType: APPROVAL_AUDIT_TYPES.L3_REQUESTED,
      entityType: "l3_action",
      entityId: action.id,
      packId: action.packId,
      payload: {
        description: action.description,
        packName: action.packName,
        autonomyLevel: "L3",
        payload: action.payload ?? {},
      },
    });

    const result: ApprovalResult = {
      actionId: action.id,
      status: "pending",
      request,
      auditTrailId: id,
    };

    this._approvals.set(this._key(action.workspaceId, action.id), result);
    return result;
  }

  /**
   * Records an explicit approval decision for a previously requested action.
   *
   * Only a `pending` action can be decided; deciding twice is refused so the
   * trail keeps exactly one decision per action.
   *
   * Req 2.5
   */
  async decideApproval(
    actionId: string,
    decision: Exclude<ApprovalStatus, "pending">,
    options: { actorId: string; workspaceId: string; reason?: string }
  ): Promise<ApprovalResult> {
    const existing = this._approvals.get(this._key(options.workspaceId, actionId));
    if (!existing) {
      throw new Error(
        `No L3 approval request found for action "${actionId}" in workspace ` +
          `"${options.workspaceId}". requestL3Approval() must run first.`
      );
    }
    if (existing.status !== "pending") {
      throw new Error(
        `L3 approval for action "${actionId}" was already ${existing.status}.`
      );
    }

    const actionType =
      decision === "granted"
        ? APPROVAL_AUDIT_TYPES.L3_GRANTED
        : APPROVAL_AUDIT_TYPES.L3_DENIED;

    const { id } = await this._audit.record({
      // The workspace of the request, never the one the caller claims: the
      // decision is written into the tenant the action belongs to.
      workspaceId: existing.request.workspaceId,
      actorId: options.actorId,
      actionType,
      entityType: "l3_action",
      entityId: actionId,
      packId: existing.request.packId,
      payload: {
        description: existing.request.description,
        packName: existing.request.packName,
        autonomyLevel: "L3",
        reason: options.reason ?? null,
      },
    });

    const decided: ApprovalResult = {
      ...existing,
      status: decision,
      auditTrailId: id,
      decidedBy: options.actorId,
      decidedAt: this._now().toISOString(),
    };

    this._approvals.set(
      this._key(existing.request.workspaceId, actionId),
      decided
    );
    return decided;
  }

  /** Grants an L3 approval. Convenience wrapper over {@link decideApproval}. */
  async grantApproval(
    actionId: string,
    options: { actorId: string; workspaceId: string; reason?: string }
  ): Promise<ApprovalResult> {
    return this.decideApproval(actionId, "granted", options);
  }

  /** Denies an L3 approval. Convenience wrapper over {@link decideApproval}. */
  async denyApproval(
    actionId: string,
    options: { actorId: string; workspaceId: string; reason?: string }
  ): Promise<ApprovalResult> {
    return this.decideApproval(actionId, "denied", options);
  }

  /** The cached approval state for an action, if one was requested. */
  getApproval(actionId: string, workspaceId: string): ApprovalResult | undefined {
    return this._approvals.get(this._key(workspaceId, actionId));
  }

  /**
   * True when the action has an explicit, audited grant.
   *
   * The audit trail is consulted directly — the in-memory cache alone is not
   * enough, because a grant that was never written to the trail never
   * happened. The lookup is restricted to the tenant of the action, so a
   * grant of another workspace never authorises this one.
   *
   * Req 2.5
   */
  async hasAuditedGrant(actionId: string, workspaceId: string): Promise<boolean> {
    const grants = await this._audit.find(
      APPROVAL_AUDIT_TYPES.L3_GRANTED,
      actionId,
      workspaceId
    );
    return grants.length > 0;
  }

  /**
   * The ONLY sanctioned path for executing an L3 action.
   *
   * The action runs if and only if all of the following hold:
   *   1. an approval was requested for this exact action id;
   *   2. that approval was explicitly granted;
   *   3. the grant is present in `audit_trail`.
   *
   * Anything else returns `{ executed: false }` with a refusal code. There is
   * no flag, no override, and no bypass — the guard is unconditional.
   *
   * Req 2.5, 2.9, 10.3
   */
  async executeApprovedL3Action<T>(
    action: L3Action,
    executor: (approved: L3Action) => T | Promise<T>
  ): Promise<L3ExecutionOutcome<T>> {
    const approval = this._approvals.get(
      this._key(action.workspaceId, action.id)
    );
    if (!approval) {
      return {
        executed: false,
        code: "NOT_REQUESTED",
        reason: `L3 action "${action.id}" was never submitted for approval.`,
      };
    }
    if (approval.request.workspaceId !== action.workspaceId) {
      return {
        executed: false,
        code: "ACTION_MISMATCH",
        reason:
          `L3 action "${action.id}" belongs to workspace ` +
          `"${action.workspaceId}" and was not approved in that tenant.`,
      };
    }
    if (approval.request.packId !== action.packId) {
      return {
        executed: false,
        code: "ACTION_MISMATCH",
        reason:
          `L3 action "${action.id}" does not match the approved pack ` +
          `"${approval.request.packId}".`,
      };
    }
    if (approval.status === "denied") {
      return {
        executed: false,
        code: "DENIED",
        reason: `L3 action "${action.id}" was denied by the user.`,
      };
    }
    if (approval.status !== "granted") {
      return {
        executed: false,
        code: "NOT_APPROVED",
        reason:
          `L3 action "${action.id}" has not been approved. ` +
          `An explicit approval must be recorded in audit_trail before execution.`,
      };
    }
    if (
      !(await this.hasAuditedGrant(action.id, action.workspaceId))
    ) {
      return {
        executed: false,
        code: "APPROVAL_NOT_AUDITED",
        reason:
          `L3 action "${action.id}" has no audited grant. ` +
          `The approval must be recorded in audit_trail before execution.`,
      };
    }

    try {
      const result = await executor(action);
      return { executed: true, result };
    } catch (err) {
      return {
        executed: false,
        code: "EXECUTION_ERROR",
        reason: err instanceof Error ? err.message : String(err),
      };
    }
  }
}

// ── Default audit recorder ───────────────────────────────────────────────────

/**
 * Appends a row to `audit_trail` using the service-role client.
 *
 * The audit trail is append-only; this recorder never updates or deletes.
 */
export const supabaseAuditRecorder: AuditRecorder = {
  async record(entry: AuditEntry): Promise<{ id: string }> {
    const { createServiceRoleClient } = await import("@/lib/supabase/server");
    const client = createServiceRoleClient();

    const { data, error } = await client
      .from("audit_trail")
      .insert({
        workspace_id: entry.workspaceId,
        actor_id: entry.actorId,
        action_type: entry.actionType,
        entity_type: entry.entityType ?? null,
        entity_id: entry.entityId ?? null,
        pack_id: entry.packId ?? null,
        payload: entry.payload ?? {},
      })
      .select("id")
      .single();

    if (error) {
      throw new Error(
        `Failed to write audit_trail entry (${entry.actionType}): ${error.message}`
      );
    }
    if (!data?.id) {
      throw new Error(
        `audit_trail insert for ${entry.actionType} returned no id.`
      );
    }
    return { id: data.id as string };
  },

  async find(
    actionType: string,
    entityId: string,
    workspaceId?: string
  ): Promise<AuditRecord[]> {
    const { createServiceRoleClient } = await import("@/lib/supabase/server");
    const client = createServiceRoleClient();

    let query = client
      .from("audit_trail")
      .select("id, action_type, entity_id, pack_id, payload, workspace_id, created_at")
      .eq("action_type", actionType)
      .eq("entity_id", entityId);
    if (workspaceId) {
      query = query.eq("workspace_id", workspaceId);
    }

    const { data, error } = await query;

    if (error) {
      throw new Error(
        `Failed to read audit_trail (${actionType}): ${error.message}`
      );
    }
    if (!data) return [];

    return (data as Array<Record<string, unknown>>).map((row) => ({
      id: String(row.id),
      actionType: String(row.action_type),
      entityId: (row.entity_id as string | null) ?? null,
      packId: (row.pack_id as string | null) ?? null,
      payload: (row.payload as Record<string, unknown>) ?? {},
      workspaceId: (row.workspace_id as string | null) ?? null,
      createdAt: (row.created_at as string | undefined) ?? undefined,
    }));
  },
};

/** Generates an id for an L3 action that does not already have one. */
export function newL3ActionId(): string {
  return `l3_${randomUUID()}`;
}
