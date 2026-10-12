/**
 * Provider multi-key rotation support.
 *
 * Pure helpers (no SDK imports) so they are unit-testable in isolation.
 * Rotation exists for QUOTA errors only (429 / quota-exceeded): a different
 * key carries its own quota, so failover recovers. Non-quota errors fail fast
 * exactly as before — cycling keys cannot fix a retired model or a bad request.
 */

function parseKeyList(raw: string | undefined): string[] {
  return (raw ?? "")
    .split(",")
    .map((k) => k.trim())
    .filter((k) => k.length > 0);
}

/** Ordered Gemini API keys: GEMINI_API_KEYS (comma-separated) wins, else the legacy single GEMINI_API_KEY. */
export function getGeminiKeys(env: Record<string, string | undefined> = process.env): string[] {
  const multi = parseKeyList(env.GEMINI_API_KEYS);
  if (multi.length > 0) return multi;
  const single = (env.GEMINI_API_KEY ?? "").trim();
  return single ? [single] : [];
}

/** Ordered Groq API keys: GROQ_API_KEYS (comma-separated) wins, else the legacy single GROQ_API_KEY. */
export function getGroqKeys(env: Record<string, string | undefined> = process.env): string[] {
  const multi = parseKeyList(env.GROQ_API_KEYS);
  if (multi.length > 0) return multi;
  const single = (env.GROQ_API_KEY ?? "").trim();
  return single ? [single] : [];
}

/** Ordered Apollo API keys: APOLLO_API_KEYS (comma-separated) wins, else the legacy single APOLLO_API_KEY. */
export function getApolloKeys(env: Record<string, string | undefined> = process.env): string[] {
  const multi = parseKeyList(env.APOLLO_API_KEYS);
  if (multi.length > 0) return multi;
  const single = (env.APOLLO_API_KEY ?? "").trim();
  return single ? [single] : [];
}

/** True when the error is a quota/rate-limit rejection worth rotating keys for. */
export function isQuotaError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return /429|too many requests|quota|exceed/i.test(msg);
}

export interface SnovCredentialPair {
  userId: string;
  secret: string;
}

/**
 * Ordered Snov credential pairs: SNOV_API_KEYS (comma-separated
 * userId:secret pairs) wins, else the legacy single SNOV_API_USER_ID /
 * SNOV_API_SECRET. Pairs split on the FIRST colon; whitespace trimmed;
 * incomplete pairs skipped. Mirrors the single-key getters above.
 */
export function getSnovCredentialPairs(
  env: Record<string, string | undefined> = process.env
): SnovCredentialPair[] {
  const multi = (env.SNOV_API_KEYS ?? "")
    .split(",")
    .map((p) => p.trim())
    .filter((p) => p.length > 0)
    .map((p) => {
      const sep = p.indexOf(":");
      if (sep <= 0) return null;
      const userId = p.slice(0, sep).trim();
      const secret = p.slice(sep + 1).trim();
      if (!userId || !secret) return null;
      return { userId, secret };
    })
    .filter((p): p is SnovCredentialPair => p !== null);
  if (multi.length > 0) return multi;
  const userId = (env.SNOV_API_USER_ID ?? "").trim();
  const secret = (env.SNOV_API_SECRET ?? "").trim();
  return userId && secret ? [{ userId, secret }] : [];
}

/**
 * True when a Snov failure means "this account cannot proceed" (out of
 * credits 402 / invalid credentials 401) so the caller should rotate to the
 * next pair. Any other failure (bad request, network, unparseable) fails
 * fast — cycling accounts cannot fix it.
 */
export function isSnovCreditError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return /snov (token error|search error|result error) (401|402)\b|out of credits|insufficient.*credit|invalid_client|unauthorized/i.test(msg);
}
