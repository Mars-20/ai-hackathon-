import { createHash, timingSafeEqual } from "node:crypto";

/**
 * Public API authentication, rate limiting and access logging
 * (Phase 6, task 6.3).
 *
 * Pure domain module: persistence, hashing and rate limiting are injected
 * ports so the policy can be property tested without a live database.
 *
 * Req 4.8  callers authenticate with an API key or OAuth 2.0 and are rate
 *          limited to 100 requests per minute per key.
 * Req 4.9  every external call is written to `api_access_log` with the client
 *          identity, the endpoint, the response time and the outcome.
 * Req 4.10 request bodies are never stored in clear text - only a SHA-256 hash.
 */

/** Default rate limit per key, in requests per minute (Req 4.8). */
export const DEFAULT_RATE_LIMIT_PER_MINUTE = 100;

/** The sliding window length used by the rate limiter (Req 4.8). */
export const RATE_LIMIT_WINDOW_MS = 60_000;

export interface ApiKeyRecord {
  id: string;
  workspaceId: string;
  name: string;
  /** Hash of the API key. The clear text key is never stored (Req 4.10). */
  keyHash: string;
  /** Non secret prefix used to look the key up without scanning the table. */
  keyPrefix: string;
  scopes: string[];
  rateLimitPerMinute: number;
  lastUsedAt: Date | null;
  expiresAt: Date | null;
  isActive: boolean;
  /** The workspace member who created the key; owns the machine calls. */
  createdBy?: string | null;
}

export interface OAuthPrincipal {
  clientId: string;
  workspaceId: string;
  scopes: string[];
  expiresAt: Date | null;
  /** The workspace member who registered the client; owns the calls. */
  createdBy?: string | null;
}

export interface ApiKeyStore {
  findByPrefix(prefix: string): Promise<ApiKeyRecord | null>;
  findById(id: string): Promise<ApiKeyRecord | null>;
  touchLastUsed(id: string, at: Date): Promise<void>;
}

/** Verifies a clear text API key against the stored hash (bcrypt compatible). */
export interface ApiKeyVerifier {
  verify(plainKey: string, storedHash: string): Promise<boolean>;
}

/** Verifies an OAuth 2.0 bearer token. */
export interface OAuthTokenVerifier {
  verify(token: string): Promise<OAuthPrincipal | null>;
}

/**
 * Sliding window rate limiter. `hit` records the request and returns how many
 * requests fall inside the window that ends now.
 */
export interface RateLimitStore {
  hit(key: string, windowMs: number): Promise<number>;
}

export interface ApiAccessLogEntry {
  apiKeyId: string | null;
  workspaceId: string | null;
  clientIdentity: string;
  endpoint: string;
  method: string;
  /** SHA-256 hash of the request body. Never the clear text body (Req 4.10). */
  requestBodyHash: string;
  responseStatus: number;
  latencyMs: number;
  createdAt: Date;
}

export interface AccessLogStore {
  insert(entry: ApiAccessLogEntry): Promise<void>;
}

export interface AuthenticatedClient {
  kind: "api_key" | "oauth";
  clientId: string;
  workspaceId: string;
  scopes: string[];
  rateLimitPerMinute: number;
  apiKeyId: string | null;
  /**
   * The workspace member the credential belongs to. Machine callers act on
   * behalf of this user, so rows they create stay owned by a real account.
   */
  ownerUserId?: string | null;
}

export interface AuthFailure {
  ok: false;
  status: 401 | 403 | 429;
  error: string;
  retryAfterSeconds?: number;
}

export interface AuthSuccess {
  ok: true;
  client: AuthenticatedClient;
}

export type AuthResult = AuthSuccess | AuthFailure;

export interface ApiAuthDeps {
  apiKeys: ApiKeyStore;
  verifier: ApiKeyVerifier;
  oauth?: OAuthTokenVerifier;
  rateLimits: RateLimitStore;
  accessLog: AccessLogStore;
  now?: () => Date;
}

/** The prefix every API key carries, used for the database lookup. */
export const API_KEY_PREFIX_LENGTH = 12;

/** Extracts the presented credential from the request headers. */
export function extractCredential(
  headers: Record<string, string | string[] | undefined>,
): { kind: "api_key" | "oauth"; value: string } | null {
  const authorization = headers["authorization"];
  const raw = Array.isArray(authorization) ? authorization[0] : authorization;
  if (typeof raw === "string" && raw.trim().length > 0) {
    const match = /^Bearer\s+(.+)$/i.exec(raw.trim());
    if (match) return { kind: "oauth", value: match[1].trim() };
  }
  const header = headers["x-api-key"];
  const apiKey = Array.isArray(header) ? header[0] : header;
  if (typeof apiKey === "string" && apiKey.trim().length > 0) {
    return { kind: "api_key", value: apiKey.trim() };
  }
  return null;
}

/** SHA-256 hash of a request body. The clear text is never persisted (Req 4.10). */
export function hashRequestBody(body: string): string {
  return createHash("sha256").update(body, "utf8").digest("hex");
}

/**
 * Default API key verifier: SHA-256 of the clear text key compared with the
 * stored hash. Deployments that need bcrypt swap this port implementation.
 */
export function createSha256ApiKeyVerifier(): ApiKeyVerifier {
  return {
    async verify(plainKey: string, storedHash: string): Promise<boolean> {
      const candidate = createHash("sha256").update(plainKey).digest("hex");
      const left = Buffer.from(candidate, "utf8");
      const right = Buffer.from(storedHash, "utf8");
      if (left.length !== right.length) {
        return false;
      }
      return timingSafeEqual(left, right);
    },
  };
}

/**
 * Authenticates a Public API request.
 *
 * Order matters (Req 4.8 / Property 9): a request is rejected with 401 before
 * any work happens, and the rate limit is only evaluated for an authenticated
 * client.
 */
export async function authenticateApiRequest(
  headers: Record<string, string | string[] | undefined>,
  deps: ApiAuthDeps,
): Promise<AuthResult> {
  const now = deps.now?.() ?? new Date();
  const credential = extractCredential(headers);
  if (!credential) {
    return { ok: false, status: 401, error: "Missing API credentials" };
  }

  if (credential.kind === "oauth") {
    const principal = deps.oauth
      ? await deps.oauth.verify(credential.value)
      : null;
    if (!principal) {
      return { ok: false, status: 401, error: "Invalid OAuth token" };
    }
    if (principal.expiresAt && principal.expiresAt.getTime() <= now.getTime()) {
      return { ok: false, status: 401, error: "Expired OAuth token" };
    }
    return {
      ok: true,
      client: {
        kind: "oauth",
        clientId: principal.clientId,
        workspaceId: principal.workspaceId,
        scopes: principal.scopes,
        rateLimitPerMinute: DEFAULT_RATE_LIMIT_PER_MINUTE,
        apiKeyId: null,
        ownerUserId: principal.createdBy ?? null,
      },
    };
  }

  const prefix = credential.value.slice(0, API_KEY_PREFIX_LENGTH);
  const record = await deps.apiKeys.findByPrefix(prefix);
  if (!record || !record.isActive) {
    return { ok: false, status: 401, error: "Invalid API key" };
  }
  if (record.expiresAt && record.expiresAt.getTime() <= now.getTime()) {
    return { ok: false, status: 401, error: "Expired API key" };
  }
  const valid = await deps.verifier.verify(credential.value, record.keyHash);
  if (!valid) {
    return { ok: false, status: 401, error: "Invalid API key" };
  }
  await deps.apiKeys.touchLastUsed(record.id, now);

  return {
    ok: true,
    client: {
      kind: "api_key",
      clientId: record.id,
      workspaceId: record.workspaceId,
      scopes: record.scopes,
      rateLimitPerMinute: record.rateLimitPerMinute || DEFAULT_RATE_LIMIT_PER_MINUTE,
      apiKeyId: record.id,
      ownerUserId: record.createdBy ?? null,
    },
  };
}

/**
 * Applies the sliding window rate limit.
 * Returns 429 when the caller exceeded its per minute budget (Req 4.8).
 */
export async function checkRateLimit(
  client: AuthenticatedClient,
  deps: Pick<ApiAuthDeps, "rateLimits">,
): Promise<AuthResult> {
  const limit = client.rateLimitPerMinute || DEFAULT_RATE_LIMIT_PER_MINUTE;
  const count = await deps.rateLimits.hit(
    `ratelimit:${client.clientId}`,
    RATE_LIMIT_WINDOW_MS,
  );
  if (count > limit) {
    return {
      ok: false,
      status: 429,
      error: "Rate limit exceeded",
      retryAfterSeconds: Math.ceil(RATE_LIMIT_WINDOW_MS / 1000),
    };
  }
  return { ok: true, client };
}

/** Writes one `api_access_log` row (Req 4.9). */
export async function logApiCall(
  entry: Omit<ApiAccessLogEntry, "createdAt">,
  deps: Pick<ApiAuthDeps, "accessLog">,
  now: Date = new Date(),
): Promise<void> {
  await deps.accessLog.insert({ ...entry, createdAt: now });
}

export interface ApiRequestContext {
  endpoint: string;
  method: string;
  body: string;
  headers: Record<string, string | string[] | undefined>;
}

export interface ApiHandlerResult {
  status: number;
  body: unknown;
}

/**
 * Wraps a Public API handler with authentication, rate limiting and access
 * logging. The handler is only invoked for an authenticated, allowed request
 * (Req 4.8 / Property 9) and every call is logged (Req 4.9 / Property 10).
 */
export async function withApiAuth(
  context: ApiRequestContext,
  deps: ApiAuthDeps,
  handler: (client: AuthenticatedClient) => Promise<ApiHandlerResult>,
): Promise<ApiHandlerResult> {
  const now = deps.now?.() ?? new Date();
  const startedAt = now.getTime();
  const requestBodyHash = hashRequestBody(context.body);

  const auth = await authenticateApiRequest(context.headers, deps);
  if (!auth.ok) {
    await logApiCall(
      {
        apiKeyId: null,
        workspaceId: null,
        clientIdentity: "anonymous",
        endpoint: context.endpoint,
        method: context.method,
        requestBodyHash,
        responseStatus: auth.status,
        latencyMs: Math.max(0, Date.now() - startedAt),
      },
      deps,
      now,
    );
    return { status: auth.status, body: { error: auth.error } };
  }

  const limited = await checkRateLimit(auth.client, deps);
  if (!limited.ok) {
    await logApiCall(
      {
        apiKeyId: auth.client.apiKeyId,
        workspaceId: auth.client.workspaceId,
        clientIdentity: auth.client.clientId,
        endpoint: context.endpoint,
        method: context.method,
        requestBodyHash,
        responseStatus: limited.status,
        latencyMs: Math.max(0, Date.now() - startedAt),
      },
      deps,
      now,
    );
    return { status: limited.status, body: { error: limited.error } };
  }

  let result: ApiHandlerResult;
  try {
    result = await handler(auth.client);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Internal error";
    console.error("[public-api] handler failed", {
      endpoint: context.endpoint,
      method: context.method,
      clientId: auth.client.clientId,
      error: message,
    });
    await logApiCall(
      {
        apiKeyId: auth.client.apiKeyId,
        workspaceId: auth.client.workspaceId,
        clientIdentity: auth.client.clientId,
        endpoint: context.endpoint,
        method: context.method,
        requestBodyHash,
        responseStatus: 500,
        latencyMs: Math.max(0, Date.now() - startedAt),
      },
      deps,
      now,
    );
    return { status: 500, body: { error: "Internal error" } };
  }

  await logApiCall(
    {
      apiKeyId: auth.client.apiKeyId,
      workspaceId: auth.client.workspaceId,
      clientIdentity: auth.client.clientId,
      endpoint: context.endpoint,
      method: context.method,
      requestBodyHash,
      responseStatus: result.status,
      latencyMs: Math.max(0, Date.now() - startedAt),
    },
    deps,
    now,
  );

  return result;
}
