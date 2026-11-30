// Supabase adapters for the compliance cores.
//
// This module is the only place that talks to the database. The cores in this
// folder stay pure and receive these adapters as ports.

import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import type { ConsentAuditSink, LeadConsentRecord, LeadConsentStore } from "@/lib/compliance/consent-gate";
import type {
  ErasureConfirmationEmail,
  ErasureConfirmationSender,
  ErasureRequest,
  ErasureStatus,
  ErasureStore,
} from "@/lib/compliance/erasure";
import type {
  RetentionPolicy,
  RetentionStore,
  RetentionTableTarget,
} from "@/lib/compliance/retention";
import {
  getTenantTable,
  type TenantScopeKind,
  type TenantTable,
} from "@/lib/compliance/tenant-tables";
import { AUDIT_ACTION_TYPES, type AuditEvent } from "@/lib/workspace/audit-writer";

/** The column that points a hop table at its immediate parent table. */
const HOP_PARENT_COLUMN: Record<string, string> = {
  assumptions: "startup_id",
  decisions: "startup_id",
  evidence: "startup_id",
  experiments: "startup_id",
  leads: "startup_id",
  messages: "lead_id",
  prospects: "startup_id",
  webhook_deliveries: "subscription_id",
  workspace_team_members: "team_id",
};

function readWorkspaceId(startups: unknown): string | null {
  if (!startups) return null;
  if (Array.isArray(startups)) {
    const first = startups[0] as { workspace_id?: string | null } | undefined;
    return first?.workspace_id ?? null;
  }
  const single = startups as { workspace_id?: string | null };
  return single.workspace_id ?? null;
}

export function createLeadConsentStore(client: SupabaseClient): LeadConsentStore {
  return {
    async findById(leadId: string): Promise<LeadConsentRecord | null> {
      const { data, error } = await client
        .from("leads")
        .select(
          "id, consent_given, unsubscribed, consent_timestamp, consent_text, startups(workspace_id)",
        )
        .eq("id", leadId)
        .maybeSingle();
      if (error) throw new Error(`lead consent lookup failed: ${error.message}`);
      if (!data) return null;
      return {
        id: String(data.id),
        workspaceId: readWorkspaceId(data.startups),
        consentGiven: data.consent_given === true,
        unsubscribed: data.unsubscribed === true,
        consentTimestamp: data.consent_timestamp ?? null,
        consentText: data.consent_text ?? null,
      };
    },
  };
}

export function createConsentAuditSink(client: SupabaseClient): ConsentAuditSink {
  return {
    async record(event: AuditEvent): Promise<void> {
      const { error } = await client.from("audit_trail").insert({
        workspace_id: event.workspaceId,
        actor_id: event.actorId,
        action_type: event.actionType,
        entity_type: event.entityType ?? null,
        entity_id: event.entityId ?? null,
        pack_id: event.packId ?? null,
        payload: event.payload ?? null,
        ip_address: event.ipAddress ?? null,
      });
      if (error) throw new Error(`audit trail write failed: ${error.message}`);
    },
  };
}

function toErasureRequest(row: Record<string, unknown>): ErasureRequest {
  return {
    id: String(row.id),
    workspaceId: String(row.workspace_id),
    requestedBy: String(row.requested_by ?? ""),
    requestedAt: String(row.requested_at ?? ""),
    softDeletedAt: row.soft_deleted_at ? String(row.soft_deleted_at) : null,
    hardDeleteDueAt: String(row.hard_delete_due_at ?? ""),
    status: (row.status ?? "requested") as ErasureStatus,
    confirmationEmail: row.confirmation_email ? String(row.confirmation_email) : null,
    confirmationRecordedAt: row.confirmation_recorded_at
      ? String(row.confirmation_recorded_at)
      : row.confirmation_sent_at
        ? String(row.confirmation_sent_at)
        : null,
    completedAt: row.completed_at ? String(row.completed_at) : null,
    deletedTables: Array.isArray(row.deleted_tables)
      ? (row.deleted_tables as string[])
      : [],
  };
}

/**
 * The rows of a tenant table that belong to one workspace.
 *
 * A direct table is selected by its `workspace_id`; a hop table is selected by
 * the column that points at its immediate parent. No table is addressed by a
 * presumed `id` column: join tables carry a composite key and a few tables
 * have no `id` at all.
 */
interface TableScope {
  column: string;
  values: string[];
}

async function resolveScope(
  client: SupabaseClient,
  table: { tableName: string; scopeKind: TenantScopeKind; hopChain: string[] },
  workspaceId: string,
): Promise<TableScope> {
  if (table.scopeKind === "direct") {
    return { column: "workspace_id", values: [workspaceId] };
  }
  const parentColumn = HOP_PARENT_COLUMN[table.tableName];
  if (!parentColumn) {
    throw new Error(`tenant table ${table.tableName} has no known parent column`);
  }
  const parentIds = await resolveChainIds(client, table.hopChain, workspaceId);
  return { column: parentColumn, values: parentIds };
}

/**
 * The ids of the last table of a hop chain.
 *
 * `["startups","leads"]` resolves the ids of the leads that belong to the
 * startups of the workspace.
 */
async function resolveChainIds(
  client: SupabaseClient,
  chain: string[],
  workspaceId: string,
): Promise<string[]> {
  const parentTable = chain[chain.length - 1];
  const parent = getTenantTable(parentTable);
  if (!parent) {
    throw new Error(`tenant table ${parentTable} is not registered`);
  }
  if (parent.primaryKey.length !== 1) {
    throw new Error(
      `tenant table ${parentTable} has a composite key and cannot be a hop parent`,
    );
  }
  const key = parent.primaryKey[0];
  if (parent.scopeKind === "direct") {
    const { data, error } = await client
      .from(parentTable)
      .select(key)
      .eq("workspace_id", workspaceId);
    if (error) {
      throw new Error(`tenant id lookup for ${parentTable} failed: ${error.message}`);
    }
    return (data ?? []).map((row) => String((row as unknown as Record<string, unknown>)[key]));
  }
  if (chain.length < 2) {
    throw new Error(`tenant table ${parentTable} is a hop table and needs a parent chain`);
  }
  const grandParentIds = await resolveChainIds(client, chain.slice(0, -1), workspaceId);
  if (grandParentIds.length === 0) {
    return [];
  }
  const parentColumn = HOP_PARENT_COLUMN[parentTable];
  if (!parentColumn) {
    throw new Error(`tenant table ${parentTable} has no known parent column`);
  }
  const { data, error } = await client
    .from(parentTable)
    .select(key)
    .in(parentColumn, grandParentIds);
  if (error) {
    throw new Error(`tenant id lookup for ${parentTable} failed: ${error.message}`);
  }
  return (data ?? []).map((row) => String((row as unknown as Record<string, unknown>)[key]));
}

export function createErasureStore(
  client: SupabaseClient,
  tables: readonly TenantTable[],
): ErasureStore {
  const ordered = [...tables].sort((a, b) => {
    if (b.hopChain.length !== a.hopChain.length) return b.hopChain.length - a.hopChain.length;
    return a.tableName.localeCompare(b.tableName);
  });

  /**
   * Stages the rows of one table: the rows are marked, never removed. The hard
   * delete happens once the 30 day deadline has passed.
   */
  async function softDeleteTable(table: TenantTable, workspaceId: string, at: string): Promise<number> {
    if (!table.softDeleteColumn) {
      throw new Error(
        `tenant table ${table.tableName} has no soft-delete column and cannot be staged`,
      );
    }
    const scope = await resolveScope(client, table, workspaceId);
    if (scope.values.length === 0) return 0;
    const { data, error } = await client
      .from(table.tableName)
      .update({ [table.softDeleteColumn]: at })
      .in(scope.column, scope.values)
      .is(table.softDeleteColumn, null)
      .select(table.primaryKey.join(","));
    if (error) throw new Error(`soft delete ${table.tableName} failed: ${error.message}`);
    return data?.length ?? 0;
  }

  async function hardDeleteTable(table: TenantTable, workspaceId: string): Promise<number> {
    if (!table.softDeleteColumn) return 0;
    const scope = await resolveScope(client, table, workspaceId);
    if (scope.values.length === 0) return 0;
    const { data, error } = await client
      .from(table.tableName)
      .delete()
      .in(scope.column, scope.values)
      .not(table.softDeleteColumn, "is", null)
      .select(table.primaryKey.join(","));
    if (error) throw new Error(`hard delete ${table.tableName} failed: ${error.message}`);
    return data?.length ?? 0;
  }

  return {
    async beginErasure(request: ErasureRequest) {
      const { data, error } = await client.rpc("or_begin_erasure", {
        p_workspace_id: request.workspaceId,
        p_actor_id: request.requestedBy,
        p_request_id: request.id,
        p_requested_at: request.requestedAt,
        p_soft_deleted_at: request.softDeletedAt,
        p_hard_delete_due_at: request.hardDeleteDueAt,
        p_confirmation_email: request.confirmationEmail,
      });
      if (error) throw new Error(`erasure admission failed: ${error.message}`);
      const result = data as Record<string, unknown> | null;
      if (!result || !["created", "duplicate", "blocked"].includes(String(result.status))) {
        throw new Error("erasure admission returned an invalid result");
      }
      return {
        status: result.status as "created" | "duplicate" | "blocked",
        requestId: typeof result.request_id === "string" ? result.request_id : undefined,
        requestStatus: typeof result.request_status === "string"
          ? result.request_status as ErasureRequest["status"]
          : undefined,
        requestedAt: typeof result.requested_at === "string" ? result.requested_at : undefined,
        softDeletedAt: typeof result.soft_deleted_at === "string" ? result.soft_deleted_at : null,
        hardDeleteDueAt: typeof result.hard_delete_due_at === "string" ? result.hard_delete_due_at : undefined,
        deletedTables: Array.isArray(result.deleted_tables)
          ? result.deleted_tables.filter((value): value is string => typeof value === "string")
          : [],
        reason: typeof result.reason === "string" ? result.reason : undefined,
      };
    },

    async softDeleteWorkspace(workspaceId: string, at: string): Promise<string[]> {
      const touched: string[] = [];
      for (const table of ordered) {
        const count = await softDeleteTable(table, workspaceId, at);
        if (count > 0) touched.push(table.tableName);
      }
      return touched;
    },

    async hardDeleteWorkspace(workspaceId: string): Promise<string[]> {
      const touched: string[] = [];
      for (const table of ordered) {
        const count = await hardDeleteTable(table, workspaceId);
        if (count > 0) touched.push(table.tableName);
      }
      return touched;
    },

    async findRequest(requestId: string): Promise<ErasureRequest | null> {
      const { data, error } = await client
        .from("erasure_requests")
        .select("*")
        .eq("id", requestId)
        .maybeSingle();
      if (error) throw new Error(`erasure request lookup failed: ${error.message}`);
      return data ? toErasureRequest(data as Record<string, unknown>) : null;
    },

    async findDue(now: string): Promise<ErasureRequest[]> {
      const { data, error } = await client
        .from("erasure_requests")
        .select("*")
        .in("status", ["requested", "soft_deleted", "completed"])
        .lte("hard_delete_due_at", now)
        .order("hard_delete_due_at", { ascending: true });
      if (error) throw new Error(`erasure request scan failed: ${error.message}`);
      return (data ?? [])
        .filter((row) =>
          row.status !== "completed" ||
          (row.confirmation_email && !row.confirmation_recorded_at && !row.confirmation_sent_at),
        )
        .map((row) => toErasureRequest(row as Record<string, unknown>));
    },

    async canHardDeleteWorkspace(workspaceId: string): Promise<boolean> {
      const { data, error } = await client.rpc("or_erasure_preflight", {
        p_workspace_id: workspaceId,
      });
      if (error) throw new Error(`erasure preflight failed: ${error.message}`);
      return (data as Record<string, unknown> | null)?.status === "ready";
    },

    async markSoftDeleted(requestId: string, workspaceId: string, at: string, deletedTables: string[]): Promise<void> {
      const { data, error } = await client.rpc("or_mark_erasure_soft_deleted", {
        p_request_id: requestId,
        p_workspace_id: workspaceId,
        p_soft_deleted_at: at,
        p_deleted_tables: deletedTables,
      });
      if (error) throw new Error(`erasure soft delete failed: ${error.message}`);
      if (data !== true) throw new Error("erasure soft delete was fenced or stale");
    },

    async markCompleted(
      requestId: string,
      workspaceId: string,
      at: string,
      deletedTables: string[],
    ): Promise<void> {
      const { data, error } = await client.rpc("or_complete_erasure", {
        p_request_id: requestId,
        p_workspace_id: workspaceId,
        p_completed_at: at,
        p_deleted_tables: deletedTables,
      });
      if (error) throw new Error(`erasure completion failed: ${error.message}`);
      const result = data as Record<string, unknown> | null;
      if (result?.status !== "completed") {
        const reason = typeof result?.reason === "string" ? `: ${result.reason}` : "";
        throw new Error(`erasure completion was blocked${reason}`);
      }
    },

    async markConfirmationRecorded(requestId: string, at: string): Promise<void> {
      const { data, error } = await client.rpc("or_record_erasure_confirmation", {
        p_request_id: requestId,
        p_recorded_at: at,
      });
      if (error) throw new Error(`erasure confirmation failed: ${error.message}`);
      if (data !== true) throw new Error("erasure confirmation was rejected");
    },
  };
}

export function createRetentionStore(client: SupabaseClient): RetentionStore {
  return {
    async listPolicies(): Promise<RetentionPolicy[]> {
      const { data, error } = await client
        .from("tenant_customizations")
        .select("workspace_id, data_retention_months");
      if (error) throw new Error(`retention policy lookup failed: ${error.message}`);
      return (data ?? []).map((row) => ({
        workspaceId: String((row as Record<string, unknown>).workspace_id),
        months: Number((row as Record<string, unknown>).data_retention_months),
      }));
    },

    async purgeTable(
      target: RetentionTableTarget,
      workspaceId: string,
      cutoff: string,
    ): Promise<number> {
      const scope = await resolveScope(
        client,
        {
          tableName: target.table,
          scopeKind: target.scopeKind,
          hopChain: target.hopChain,
        },
        workspaceId,
      );
      if (scope.values.length === 0) return 0;
      const keyColumns = (getTenantTable(target.table)?.primaryKey ?? ["id"]).join(",");
      const { data, error } = await client
        .from(target.table)
        .delete()
        .in(scope.column, scope.values)
        .lt(target.createdAtColumn, cutoff)
        .select(keyColumns);
      if (error) throw new Error(`retention purge of ${target.table} failed: ${error.message}`);
      return data?.length ?? 0;
    },
  };
}

/**
 * Writes the written confirmation of a completed erasure (Req 11.3).
 *
 * Delivery is out of scope for v1, so the confirmation is persisted in the
 * audit trail: the recipient, the subject and the body are all recoverable
 * from the workspace audit log.
 */
export function createErasureConfirmationSender(client: SupabaseClient): ErasureConfirmationSender {
  return {
    async send(message: ErasureConfirmationEmail): Promise<void> {
      const { data: existing, error: lookupError } = await client
        .from("audit_trail")
        .select("id")
        .eq("workspace_id", message.workspaceId)
        .eq("action_type", AUDIT_ACTION_TYPES.DATA_ERASURE_COMPLETED)
        .eq("entity_type", "erasure_confirmation")
        .eq("entity_id", message.requestId)
        .maybeSingle();
      if (lookupError) throw new Error(`erasure confirmation lookup failed: ${lookupError.message}`);
      if (existing) return;

      const { error } = await client.from("audit_trail").insert({
        workspace_id: message.workspaceId,
        actor_id: "system:erasure-completion",
        action_type: AUDIT_ACTION_TYPES.DATA_ERASURE_COMPLETED,
        entity_type: "erasure_confirmation",
        entity_id: message.requestId,
        payload: {
          to: message.to,
          subject: message.subject,
          body: message.body,
        },
      });
      if (error) throw new Error(`erasure confirmation write failed: ${error.message}`);
    },
  };
}
