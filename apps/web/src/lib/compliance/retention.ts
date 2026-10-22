// Data retention core (Req 11.2).
//
// The retention window is per tenant and adjustable between 6 months and 7
// years. This module is pure: it resolves the window, computes the cutoff and
// builds the table plan. The sweep itself lives in the monthly cron route.

import {
  MAX_RETENTION_MONTHS,
  MIN_RETENTION_MONTHS,
  validateRetentionMonths,
} from "@/lib/white-label/retention";
import {
  retentionManagedTables,
  type TenantScopeKind,
  type TenantTable,
} from "@/lib/compliance/tenant-tables";

export { MAX_RETENTION_MONTHS, MIN_RETENTION_MONTHS };

export interface RetentionPolicy {
  workspaceId: string;
  /** Retention window in months, between 6 and 84. */
  months: number;
}

export interface RetentionTableTarget {
  table: string;
  /** Column the cutoff is compared against. */
  createdAtColumn: string;
  scopeKind: TenantScopeKind;
  hopChain: string[];
}

export interface RetentionPlan {
  workspaceId: string;
  months: number;
  /** Rows strictly older than this instant are out of the retention window. */
  cutoff: string;
  tables: RetentionTableTarget[];
}

/** Throws when the window is outside the 6 months .. 7 years range. */
export function resolveRetentionMonths(months: number): number {
  const result = validateRetentionMonths(months);
  if (!result.valid) {
    throw new RangeError(
      result.error ??
        `Retention must be between ${MIN_RETENTION_MONTHS} and ${MAX_RETENTION_MONTHS} months`,
    );
  }
  return months;
}

/** The instant before which data is out of the retention window. */
export function computeRetentionCutoff(months: number, now: Date): Date {
  resolveRetentionMonths(months);
  const cutoff = new Date(now.getTime());
  cutoff.setMonth(cutoff.getMonth() - months);
  return cutoff;
}

/**
 * Builds the sweep plan for one tenant. Only tables that carry a creation
 * timestamp can be aged out; the audit trail is deliberately excluded so
 * compliance history survives the sweep.
 */
export function buildRetentionPlan(
  policy: RetentionPolicy,
  tables: readonly TenantTable[] = retentionManagedTables(),
  now: Date = new Date(),
): RetentionPlan {
  const months = resolveRetentionMonths(policy.months);
  const cutoff = computeRetentionCutoff(months, now);
  const targets: RetentionTableTarget[] = [];
  for (const table of tables) {
    if (!table.retentionManaged) continue;
    if (!table.createdAtColumn) continue;
    targets.push({
      table: table.tableName,
      createdAtColumn: table.createdAtColumn,
      scopeKind: table.scopeKind,
      hopChain: table.hopChain,
    });
  }
  return {
    workspaceId: policy.workspaceId,
    months,
    cutoff: cutoff.toISOString(),
    tables: targets,
  };
}

/**
 * Port for the monthly sweep. The Supabase implementation lives in
 * `compliance-server.ts`.
 */
export interface RetentionStore {
  /** Every tenant that has a retention window configured. */
  listPolicies(): Promise<RetentionPolicy[]>;
  /** Deletes the rows of one tenant table that are older than `cutoff`. */
  purgeTable(
    target: RetentionTableTarget,
    workspaceId: string,
    cutoff: string,
  ): Promise<number>;
}
