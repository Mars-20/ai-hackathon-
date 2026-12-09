// Registry of the tenant-owned tables.
//
// This module is pure. It mirrors `public.tenant_data_tables` from the
// compliance migration plus additive feature migrations. Static tests assert
// the merged SQL registry stays equivalent, so tenant tables must be added to
// both the owning migration and this catalog.

export type TenantScopeKind = "direct" | "hop";

export interface TenantTable {
  /** Physical table name in `public`. */
  tableName: string;
  /** `direct` when the row carries `workspace_id`; `hop` when it is reached through a parent. */
  scopeKind: TenantScopeKind;
  /** Parent tables to traverse from the workspace down to this table. */
  hopChain: string[];
  /** Columns that identify a row. Join tables carry a composite key. */
  primaryKey: string[];
  /** Column holding the row creation timestamp, used as the retention anchor. */
  createdAtColumn: string | null;
  /** Column holding the soft-delete timestamp, when the table supports staged erasure. */
  softDeleteColumn: string | null;
  /** Whether the monthly retention sweep purges this table. */
  retentionManaged: boolean;
  /** Whether the Right to Erasure flow touches this table. */
  erasureManaged: boolean;
}

export const TENANT_DATA_TABLES: readonly TenantTable[] = [
  {
    tableName: "api_access_log",
    scopeKind: "direct",
    hopChain: [],
    primaryKey: ["id"],
    createdAtColumn: "created_at",
    softDeleteColumn: "deleted_at",
    retentionManaged: true,
    erasureManaged: true,
  },
  {
    tableName: "api_keys",
    scopeKind: "direct",
    hopChain: [],
    primaryKey: ["id"],
    createdAtColumn: "created_at",
    softDeleteColumn: "deleted_at",
    retentionManaged: true,
    erasureManaged: true,
  },
  {
    tableName: "assumptions",
    scopeKind: "hop",
    hopChain: ["startups"],
    primaryKey: ["id"],
    createdAtColumn: "created_at",
    softDeleteColumn: "deleted_at",
    retentionManaged: true,
    erasureManaged: true,
  },
  {
    tableName: "audit_trail",
    scopeKind: "direct",
    hopChain: [],
    primaryKey: ["id"],
    createdAtColumn: "created_at",
    softDeleteColumn: "deleted_at",
    retentionManaged: false,
    erasureManaged: true,
  },
  {
    tableName: "continuity_memory",
    scopeKind: "direct",
    hopChain: [],
    primaryKey: ["id"],
    createdAtColumn: "created_at",
    softDeleteColumn: "deleted_at",
    retentionManaged: true,
    erasureManaged: true,
  },
  {
    tableName: "decisions",
    scopeKind: "hop",
    hopChain: ["startups"],
    primaryKey: ["id"],
    createdAtColumn: "created_at",
    softDeleteColumn: "deleted_at",
    retentionManaged: true,
    erasureManaged: true,
  },
  {
    tableName: "evidence",
    scopeKind: "hop",
    hopChain: ["startups"],
    primaryKey: ["id"],
    createdAtColumn: "collected_at",
    softDeleteColumn: "deleted_at",
    retentionManaged: true,
    erasureManaged: true,
  },
  {
    tableName: "experiments",
    scopeKind: "hop",
    hopChain: ["startups"],
    primaryKey: ["id"],
    createdAtColumn: "created_at",
    softDeleteColumn: "deleted_at",
    retentionManaged: true,
    erasureManaged: true,
  },
  {
    tableName: "improvement_signals",
    scopeKind: "direct",
    hopChain: [],
    primaryKey: ["id"],
    createdAtColumn: "created_at",
    softDeleteColumn: "deleted_at",
    retentionManaged: true,
    erasureManaged: true,
  },
  {
    tableName: "assistant_feedback",
    scopeKind: "direct",
    hopChain: [],
    primaryKey: ["message_id"],
    createdAtColumn: "created_at",
    softDeleteColumn: "deleted_at",
    retentionManaged: true,
    erasureManaged: true,
  },
  {
    tableName: "improvement_weekly_reports",
    scopeKind: "direct",
    hopChain: [],
    primaryKey: ["id"],
    createdAtColumn: "generated_at",
    softDeleteColumn: "deleted_at",
    retentionManaged: true,
    erasureManaged: true,
  },
  {
    tableName: "leads",
    scopeKind: "hop",
    hopChain: ["startups"],
    primaryKey: ["id"],
    createdAtColumn: "created_at",
    softDeleteColumn: "deleted_at",
    retentionManaged: true,
    erasureManaged: true,
  },
  {
    tableName: "messages",
    scopeKind: "hop",
    hopChain: ["startups", "leads"],
    primaryKey: ["id"],
    createdAtColumn: "created_at",
    softDeleteColumn: "deleted_at",
    retentionManaged: true,
    erasureManaged: true,
  },
  {
    tableName: "or_decisions",
    scopeKind: "direct",
    hopChain: [],
    primaryKey: ["id"],
    createdAtColumn: "created_at",
    softDeleteColumn: "deleted_at",
    retentionManaged: false,
    erasureManaged: true,
  },
  {
    tableName: "or_job_queue",
    scopeKind: "direct",
    hopChain: [],
    primaryKey: ["id"],
    createdAtColumn: "created_at",
    softDeleteColumn: "deleted_at",
    retentionManaged: false,
    erasureManaged: true,
  },
  {
    tableName: "or_jobs",
    scopeKind: "direct",
    hopChain: [],
    primaryKey: ["id"],
    createdAtColumn: "created_at",
    softDeleteColumn: "deleted_at",
    retentionManaged: false,
    erasureManaged: true,
  },
  {
    tableName: "or_outcomes",
    scopeKind: "direct",
    hopChain: [],
    primaryKey: ["id"],
    createdAtColumn: "created_at",
    softDeleteColumn: "deleted_at",
    retentionManaged: false,
    erasureManaged: true,
  },
  {
    tableName: "or_problem_specs",
    scopeKind: "direct",
    hopChain: [],
    primaryKey: ["id"],
    createdAtColumn: "created_at",
    softDeleteColumn: "deleted_at",
    retentionManaged: false,
    erasureManaged: true,
  },
  {
    tableName: "or_reports",
    scopeKind: "direct",
    hopChain: [],
    primaryKey: ["id"],
    createdAtColumn: "created_at",
    softDeleteColumn: "deleted_at",
    retentionManaged: false,
    erasureManaged: true,
  },
  {
    tableName: "or_requests",
    scopeKind: "direct",
    hopChain: [],
    primaryKey: ["id"],
    createdAtColumn: "created_at",
    softDeleteColumn: "deleted_at",
    retentionManaged: false,
    erasureManaged: true,
  },
  {
    tableName: "or_runs",
    scopeKind: "direct",
    hopChain: [],
    primaryKey: ["id"],
    createdAtColumn: "created_at",
    softDeleteColumn: "deleted_at",
    retentionManaged: false,
    erasureManaged: true,
  },
  {
    tableName: "or_sync_drafts",
    scopeKind: "direct",
    hopChain: [],
    primaryKey: ["id"],
    createdAtColumn: "created_at",
    softDeleteColumn: "deleted_at",
    retentionManaged: false,
    erasureManaged: true,
  },
  {
    tableName: "or_sync_keys",
    scopeKind: "direct",
    hopChain: [],
    primaryKey: ["id"],
    createdAtColumn: "created_at",
    softDeleteColumn: "deleted_at",
    retentionManaged: false,
    erasureManaged: true,
  },
  {
    tableName: "or_worker_tickets",
    scopeKind: "direct",
    hopChain: [],
    primaryKey: ["jti"],
    createdAtColumn: "created_at",
    softDeleteColumn: "deleted_at",
    retentionManaged: false,
    erasureManaged: true,
  },
  {
    tableName: "or_workspace_fences",
    scopeKind: "direct",
    hopChain: [],
    primaryKey: ["id"],
    createdAtColumn: "created_at",
    softDeleteColumn: null,
    retentionManaged: false,
    // Control plane state must survive finalization until workspace cascade.
    erasureManaged: false,
  },
  {
    tableName: "prospects",
    scopeKind: "hop",
    hopChain: ["startups"],
    primaryKey: ["id"],
    createdAtColumn: "created_at",
    softDeleteColumn: "deleted_at",
    retentionManaged: true,
    erasureManaged: true,
  },
  {
    tableName: "startups",
    scopeKind: "direct",
    hopChain: [],
    primaryKey: ["id"],
    createdAtColumn: "created_at",
    softDeleteColumn: "deleted_at",
    retentionManaged: true,
    erasureManaged: true,
  },
  {
    tableName: "tenant_custom_packs",
    scopeKind: "direct",
    hopChain: [],
    primaryKey: ["id"],
    createdAtColumn: "created_at",
    softDeleteColumn: "deleted_at",
    retentionManaged: true,
    erasureManaged: true,
  },
  {
    tableName: "tenant_customizations",
    scopeKind: "direct",
    hopChain: [],
    primaryKey: ["workspace_id"],
    createdAtColumn: "updated_at",
    softDeleteColumn: "deleted_at",
    retentionManaged: true,
    erasureManaged: true,
  },
  {
    tableName: "trace_events",
    scopeKind: "direct",
    hopChain: [],
    primaryKey: ["id"],
    createdAtColumn: "created_at",
    softDeleteColumn: "deleted_at",
    retentionManaged: true,
    erasureManaged: true,
  },
  {
    tableName: "webhook_deliveries",
    scopeKind: "hop",
    hopChain: ["webhook_subscriptions"],
    primaryKey: ["id"],
    createdAtColumn: "created_at",
    softDeleteColumn: "deleted_at",
    retentionManaged: true,
    erasureManaged: true,
  },
  {
    tableName: "webhook_subscriptions",
    scopeKind: "direct",
    hopChain: [],
    primaryKey: ["id"],
    createdAtColumn: "created_at",
    softDeleteColumn: "deleted_at",
    retentionManaged: true,
    erasureManaged: true,
  },
  {
    tableName: "workspace_invites",
    scopeKind: "direct",
    hopChain: [],
    primaryKey: ["id"],
    createdAtColumn: "created_at",
    softDeleteColumn: "deleted_at",
    retentionManaged: true,
    erasureManaged: true,
  },
  {
    tableName: "workspace_pack_settings",
    scopeKind: "direct",
    hopChain: [],
    primaryKey: ["id"],
    createdAtColumn: "enabled_at",
    softDeleteColumn: "deleted_at",
    retentionManaged: true,
    erasureManaged: true,
  },
  {
    tableName: "workspace_team_members",
    scopeKind: "hop",
    hopChain: ["workspace_teams"],
    primaryKey: ["team_id", "user_id"],
    createdAtColumn: "added_at",
    softDeleteColumn: "deleted_at",
    retentionManaged: true,
    erasureManaged: true,
  },
  {
    tableName: "workspace_teams",
    scopeKind: "direct",
    hopChain: [],
    primaryKey: ["id"],
    createdAtColumn: "created_at",
    softDeleteColumn: "deleted_at",
    retentionManaged: true,
    erasureManaged: true,
  },
  {
    tableName: "workspace_usage_limits",
    scopeKind: "direct",
    hopChain: [],
    primaryKey: ["workspace_id", "scope_type", "scope_id"],
    createdAtColumn: "created_at",
    softDeleteColumn: "deleted_at",
    retentionManaged: true,
    erasureManaged: true,
  },
];

export function getTenantTable(tableName: string): TenantTable | undefined {
  return TENANT_DATA_TABLES.find((table) => table.tableName === tableName);
}

export function tenantTableNames(): string[] {
  return TENANT_DATA_TABLES.map((table) => table.tableName);
}

/** Tables swept by the monthly data-retention cron. */
export function retentionManagedTables(): TenantTable[] {
  return TENANT_DATA_TABLES.filter((table) => table.retentionManaged);
}

/** Tables touched by the Right to Erasure flow. */
export function erasureManagedTables(): TenantTable[] {
  return TENANT_DATA_TABLES.filter((table) => table.erasureManaged);
}

/**
 * Erasure order: the deepest hop first, so a child row is removed before the
 * parent row it points at. Ties are broken alphabetically for determinism.
 */
export function erasureOrder(): TenantTable[] {
  return [...erasureManagedTables()].sort((a, b) => {
    if (b.hopChain.length !== a.hopChain.length) return b.hopChain.length - a.hopChain.length;
    return a.tableName.localeCompare(b.tableName);
  });
}
