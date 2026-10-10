// Task 1 tools-gateway: per-family assistant tool quota wrappers.
// consume/refund hit the SECURITY DEFINER RPCs (service-role only); no client
// can read or write tool_family_quota directly (zero policies, table revoked).

import type { SupabaseClient } from "@supabase/supabase-js";

// Read-only mirror of the server-side max map in
// supabase/migrations/20261010000001_assistant_tool_quota.sql. The SQL map is
// authoritative; this copy exists only for pre-RPC validation and remaining
// math — never for granting quota.
export const TOOL_FAMILY_MAX = {
  analysis: 20,
  memory: 20,
  generation: 20,
  planning: 10,
  reflection: 10,
} as const;

export type ToolFamilyName = keyof typeof TOOL_FAMILY_MAX;

/** Fail-closed family lookup: unknown families throw a plain Error (never Budget). */
export function familyMax(family: string): number {
  const max = (TOOL_FAMILY_MAX as Record<string, number>)[family];
  if (max === undefined) {
    throw new Error(`unknown tool family: ${family}`);
  }
  return max;
}

export interface FamilyQuotaDecision {
  allowed: boolean;
  used: number;
  max: number;
  remaining: number;
}

/**
 * Consume `units` (default 1) of `family` quota via consume_tool_family.
 * Returns the grant; throws Error('Assistant tool family Budget exceeded
 * (<family>)') on denial — capital B REQUIRED: matches isBudgetError
 * (/Budget exceeded/, app/api/agent/route.ts) so agent callers abort the run.
 * Throws the RPC error as-is on infra failure (fail-closed, never bypass).
 */
export async function checkFamilyQuota(
  admin: SupabaseClient,
  userId: string,
  family: string,
  units = 1
): Promise<FamilyQuotaDecision> {
  const fallbackMax = familyMax(family);
  const { data, error } = await admin.rpc("consume_tool_family", {
    p_user: userId,
    p_family: family,
    p_units: units,
  });
  if (error) throw error;
  const row = (Array.isArray(data) ? data[0] : data) as {
    allowed: boolean;
    used: number;
    max: number;
  } | null;
  if (!row || typeof row.allowed !== "boolean" || typeof row.used !== "number") {
    throw new Error("consume_tool_family returned an unexpected shape");
  }
  const max = typeof row.max === "number" ? row.max : fallbackMax;
  if (!row.allowed) {
    throw new Error(`Assistant tool family Budget exceeded (${family})`);
  }
  return { allowed: true, used: row.used, max, remaining: Math.max(0, max - row.used) };
}

/** Refund one unit of `family` quota via refund_tool_family (floor 0 in SQL). */
export async function refundFamilyQuota(
  admin: SupabaseClient,
  userId: string,
  family: string
): Promise<void> {
  familyMax(family);
  const { error } = await admin.rpc("refund_tool_family", {
    p_user: userId,
    p_family: family,
  });
  if (error) throw error;
}
