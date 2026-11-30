import type { CompanyContextService } from "../../../../../packages/context/company-context-service";
import type { CompanyContext } from "../../../../../packages/context/types";

export const FALLBACK_WORKSPACE_ID = "00000000-0000-4000-8000-000000000001";
export const FALLBACK_STARTUP_ID = "00000000-0000-4000-8000-000000000002";

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function resolveUiContextIds(raw: Record<string, unknown>): {
  workspace_id: string;
  startup_id: string;
} {
  const rawWs = typeof raw.workspace_id === "string" ? raw.workspace_id.trim() : "";
  const rawStartup = typeof raw.startup_id === "string" ? raw.startup_id.trim() : "";

  return {
    workspace_id: UUID_REGEX.test(rawWs) ? rawWs : FALLBACK_WORKSPACE_ID,
    startup_id: UUID_REGEX.test(rawStartup) ? rawStartup : FALLBACK_STARTUP_ID,
  };
}

export function normalizeSocialPlatform(
  rawPlatform: unknown
): "linkedin" | "instagram" | "x" | "facebook" | "tiktok" {
  const cleaned = String(rawPlatform || "linkedin")
    .toLowerCase()
    .replace(/[^a-z]/g, "");
  if (cleaned === "twitterx" || cleaned === "twitter" || cleaned === "x") return "x";
  if (
    cleaned === "linkedin" ||
    cleaned === "instagram" ||
    cleaned === "facebook" ||
    cleaned === "tiktok"
  ) {
    return cleaned;
  }
  return "linkedin";
}

/**
 * Ensures text satisfies Zod `.min(minLen).max(maxLen)` bounds without
 * rejecting concise user inputs from simplified dashboard forms.
 */
export function clampText(
  raw: unknown,
  fallback: string,
  minLen: number,
  maxLen: number
): string {
  const trimmed = String(raw ?? "").trim();
  const base = trimmed.length > 0 ? trimmed : fallback;
  const bounded = base.length > maxLen ? base.slice(0, maxLen) : base;
  return bounded.length < minLen ? bounded.padEnd(minLen, ".") : bounded;
}

export function detectLanguageFromText(
  rawLang: unknown,
  sampleText: string
): "arabic" | "english" | "bilingual" {
  if (rawLang === "arabic" || rawLang === "english" || rawLang === "bilingual") {
    return rawLang;
  }
  return /[\u0600-\u06FF]/.test(sampleText) ? "arabic" : "english";
}

/**
 * Persists context only when both workspace and startup IDs are real scoped
 * identifiers rather than standalone UI fallback placeholders, preventing
 * foreign-key / RLS failures in `public.company_context`.
 */
export async function persistContextIfScoped(
  contextService: CompanyContextService,
  workspaceId: string,
  startupId: string,
  patch: Partial<CompanyContext>
): Promise<void> {
  if (
    workspaceId === FALLBACK_WORKSPACE_ID ||
    startupId === FALLBACK_STARTUP_ID
  ) {
    return;
  }
  await contextService.merge(workspaceId, startupId, patch);
}
