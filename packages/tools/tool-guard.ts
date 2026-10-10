// Task 1 tools-gateway: pre-execution family quota validation (pure helper).
// No @/ imports: db/userId arrive as params per repo convention. The max map
// below mirrors the SQL server-side map in
// supabase/migrations/20261010000001_assistant_tool_quota.sql (authoritative)
// and apps/web/src/lib/assistant-quota.ts TOOL_FAMILY_MAX; the full
// FAMILY_OF + RPC-backed guard land in Task 3. Barrel wiring is Task 3 scope.

const TOOL_FAMILY_MAX: Record<string, number> = {
  analysis: 20,
  memory: 20,
  generation: 20,
  planning: 10,
  reflection: 10,
};

export interface ValidateAssistantToolQuotaInput {
  userId: string;
  family: string;
  burst: number;
}

export interface ValidateAssistantToolQuotaResult {
  allowed: boolean;
  remaining: number;
}

/**
 * Pure burst pre-check against the family cap (no DB). Unknown families and
 * missing userIds throw a plain Error fail-closed (never Budget); callers
 * consume real quota via checkFamilyQuota at execution time (Task 6a).
 */
export function validateAssistantToolQuota({
  userId,
  family,
  burst,
}: ValidateAssistantToolQuotaInput): ValidateAssistantToolQuotaResult {
  if (typeof userId !== "string" || userId.length === 0) {
    throw new Error("validateAssistantToolQuota requires a userId");
  }
  const max = TOOL_FAMILY_MAX[family];
  if (max === undefined) {
    throw new Error(`unknown tool family: ${family}`);
  }
  const allowed = Number.isInteger(burst) && burst >= 1 && burst <= max;
  return { allowed, remaining: Math.max(0, Math.min(max, max - burst)) };
}
