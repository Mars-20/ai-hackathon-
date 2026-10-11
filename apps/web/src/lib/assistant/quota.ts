// Independent daily chat quota (D3): never touches validation quota.
// consume/refund hit the SECURITY DEFINER RPCs (service-role only); user
// clients can neither read nor write assistant_quota (zero public policies).

import type { SupabaseClient } from "@supabase/supabase-js";

export const ASSISTANT_QUOTA_DEFAULT = 50;

/**
 * Env guard identical to trial-claims resolvePositiveInt (module-local there):
 * finite positive int or fallback.
 */
export function getDailyQuota(
  env: Record<string, string | undefined> = process.env
): number {
  const raw = (env.ASSISTANT_DAILY_QUOTA ?? "").trim();
  const n = Number(raw);
  if (raw.length > 0 && Number.isFinite(n) && Math.floor(n) === n && n > 0) {
    return n;
  }
  return ASSISTANT_QUOTA_DEFAULT;
}

export interface QuotaDecision {
  allowed: boolean;
  used: number;
  remaining: number;
}

/** Atomic consume (row-locked in SQL). Throws on RPC/infra failure (fail-closed). */
export async function consumeOne(
  admin: SupabaseClient,
  userId: string,
  max: number
): Promise<QuotaDecision> {
  const { data, error } = await admin.rpc("consume_assistant_message", {
    p_user: userId,
    p_max: max,
  });
  if (error) throw error;
  const row = (Array.isArray(data) ? data[0] : data) as QuotaDecision | null;
  if (!row || typeof row.allowed !== "boolean") {
    throw new Error("consume_assistant_message returned an unexpected shape");
  }
  return { allowed: row.allowed, used: row.used, remaining: row.remaining };
}

/** Refund one unit (provider-total-outage before dispatch only). */
export async function refundOne(
  admin: SupabaseClient,
  userId: string
): Promise<void> {
  const { error } = await admin.rpc("refund_assistant_message", {
    p_user: userId,
  });
  if (error) throw error;
}

/** Seconds from nowMs to next UTC midnight (Retry-After for 402 quota). */
export function secondsToUtcMidnight(nowMs: number = Date.now()): number {
  const d = new Date(nowMs);
  const next = Date.UTC(
    d.getUTCFullYear(),
    d.getUTCMonth(),
    d.getUTCDate() + 1
  );
  return Math.max(1, Math.ceil((next - nowMs) / 1000));
}

// ---- Per-family tool quota (tools-gateway Task 1) ----
// Thin wrappers over the SECURITY DEFINER RPCs in
// supabase/migrations/20261010000001_assistant_tool_quota.sql (service-role
// only; zero public policies on assistant_tool_quota). Quota-denied NEVER
// throws: consumeFamily returns {allowed:false, retryAfterMs>0} so chat keeps
// per-tool partial success. Unknown families and RPC/infra failures throw
// fail-closed (never bypass). The combined refund RPC is called ONLY on
// AssistantOutageError pre-dispatch (single RPC; two sequential RPCs are
// forbidden — crash-between = ledger skew).

/**
 * Daily per-family caps alongside the global outer bound (NOT a partition; a
 * write costs 1 global + 1 family). Ruling R10 single source: the map lives
 * in packages/tools/tool-guard.ts — this module re-exports it (same object
 * identity; behavior unchanged) so existing @/lib/assistant/quota consumers
 * and quota tests keep working. The SQL takes p_max per call (0015 pattern),
 * never its own copy.
 */
export { FAMILY_QUOTA_MAX } from "../../../../../packages/tools/tool-guard.ts";
import { FAMILY_QUOTA_MAX as FAMILY_QUOTA_MAX_VALUE } from "../../../../../packages/tools/tool-guard.ts";

export type ToolFamily = keyof typeof FAMILY_QUOTA_MAX_VALUE;

/** Fail-closed family lookup: unknown families throw a plain Error (never Budget). */
function familyMaxOrThrow(family: string): number {
  const max: number | undefined = (FAMILY_QUOTA_MAX_VALUE as Record<string, number>)[family];
  if (max === undefined) {
    throw new Error(`unknown tool family: ${family}`);
  }
  return max;
}

/**
 * Fail-closed JSON parse for RPC payloads: anything unexpected yields null
 * and the caller throws (never grants). Mirrors the repo's match-then-parse
 * shape (app/api/agent/route.ts) but null-returning instead of defaulting.
 */
function parseJsonSafely<T>(value: unknown): T | null {
  try {
    const text = typeof value === "string" ? value : JSON.stringify(value);
    if (typeof text !== "string") return null;
    const match = text.match(/\{[\s\S]*\}|\[[\s\S]*\]/);
    return JSON.parse(match ? match[0] : text) as T;
  } catch {
    return null;
  }
}

export interface FamilyQuotaDecision {
  allowed: boolean;
  used: number;
  max: number;
  remaining: number;
  retryAfterMs: number;
}

interface FamilyConsumeRow {
  allowed: boolean;
  used: number;
}

/**
 * Read-only advisory family check (Task 6a: retries NEVER consume).
 * Reads today's `used_count` via the service-role client WITHOUT calling
 * consume_tool_family: the SQL clamps `p_units` to >= 1
 * (`greatest(coalesce(p_units, 1), 1)` at
 * 20261010000001_assistant_tool_quota.sql:34), so a units=0 RPC would still
 * consume 1 unit. Deny yields a deterministic card (caller-side); RPC/row
 * failure throws fail-closed (caller denies, never executes).
 */
export async function checkFamilyAdvisory(
  admin: SupabaseClient,
  userId: string,
  family: string
): Promise<FamilyQuotaDecision> {
  const max = familyMaxOrThrow(family);
  const today = new Date().toISOString().slice(0, 10);
  const { data, error } = await admin
    .from("assistant_tool_quota")
    .select("used_count")
    .eq("user_id", userId)
    .eq("family", family)
    .eq("day", today)
    .maybeSingle();
  if (error) throw error;
  const row = data as unknown as { used_count?: unknown } | null;
  const used =
    row !== null && typeof row.used_count === "number" ? row.used_count : 0;
  const allowed = used < max;
  return {
    allowed,
    used,
    max,
    remaining: allowed ? Math.max(0, max - used) : 0,
    retryAfterMs: allowed ? 0 : secondsToUtcMidnight() * 1000,
  };
}

function isFamilyConsumeRow(value: unknown): value is FamilyConsumeRow {
  if (typeof value !== "object" || value === null) return false;
  const row = value as Record<string, unknown>;
  return typeof row.allowed === "boolean" && typeof row.used === "number";
}

/**
 * Consume `units` (default 1) of `family` quota via consume_tool_family
 * (p_user, p_family, p_max from FAMILY_QUOTA_MAX, p_units). Denial returns
 * {allowed:false, retryAfterMs>0} — NEVER throws for quota-denied.
 * RPC/infra failure throws fail-closed (never bypass).
 */
export async function consumeFamily(
  admin: SupabaseClient,
  userId: string,
  family: string,
  units = 1
): Promise<FamilyQuotaDecision> {
  const max = familyMaxOrThrow(family);
  const { data, error } = await admin.rpc("consume_tool_family", {
    p_user: userId,
    p_family: family,
    p_max: max,
    p_units: units,
  });
  if (error) throw error;
  // Unwrap AFTER parsing: RPC data may arrive as an already-decoded row
  // array or as a JSON-encoded string of one (both shapes → first row).
  const parsed = parseJsonSafely<unknown>(data);
  const payload = Array.isArray(parsed) ? parsed[0] : parsed;
  if (!isFamilyConsumeRow(payload)) {
    throw new Error("consume_tool_family returned an unexpected shape");
  }
  if (!payload.allowed) {
    return {
      allowed: false,
      used: payload.used,
      max,
      remaining: 0,
      retryAfterMs: secondsToUtcMidnight() * 1000,
    };
  }
  return {
    allowed: true,
    used: payload.used,
    max,
    remaining: Math.max(0, max - payload.used),
    retryAfterMs: 0,
  };
}

/** Refund one family unit via refund_tool_family (floor 0 in SQL, no row lock). */
export async function refundFamily(
  admin: SupabaseClient,
  userId: string,
  family: string
): Promise<void> {
  familyMaxOrThrow(family);
  const { error } = await admin.rpc("refund_tool_family", {
    p_user: userId,
    p_family: family,
  });
  if (error) throw error;
}

/**
 * Single-RPC combined refund of the global daily ledger + the family ledger.
 * Called ONLY on AssistantOutageError pre-dispatch.
 */
export async function refundBoth(
  admin: SupabaseClient,
  userId: string,
  family: string
): Promise<void> {
  familyMaxOrThrow(family);
  const { error } = await admin.rpc("refund_both_global_and_family", {
    p_user: userId,
    p_family: family,
  });
  if (error) throw error;
}

/**
 * Agent abort message for a family-cap breach — capital B REQUIRED: matches
 * isBudgetError (/Budget exceeded/, app/api/agent/route.ts) so agent callers
 * abort the whole run. Chat keeps per-tool partial success and uses the
 * returned decision instead of throwing.
 */
export function familyBudgetExceededMessage(family: string): string {
  return `Tool family Budget exceeded (${family})`;
}

/** Throw the pinned Budget message on denial (agent path); chat uses the decision as-is. */
export function assertFamilyAllowed(decision: FamilyQuotaDecision, family: string): void {
  if (!decision.allowed) throw new Error(familyBudgetExceededMessage(family));
}
