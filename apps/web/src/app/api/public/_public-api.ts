import { randomUUID } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";

import { createServiceRoleClient } from "@/lib/supabase/server";

import {
  type ApiAuthDeps,
  type AuthenticatedClient,
  type ApiHandlerResult,
  type RateLimitStore,
  withApiAuth,
} from "@/lib/integration/api-auth-middleware";
import {
  createSha256ApiKeyVerifier,
  createSupabaseAccessLogStore,
  createSupabaseApiKeyStore,
  createSupabaseOAuthTokenVerifier,
  createSupabasePublicApiStore,
} from "@/lib/integration/integration-server";
import {
  PublicApiService,
  hasPublicApiScope,
  type PublicApiScope,
} from "@/lib/integration/public-api";

/**
 * Shared wiring for the Public API routes.
 *
 * Every route goes through {@link handlePublicApiRequest}, which
 * authenticates, rate limits and logs the call before the handler runs.
 */

/** Process-local sliding window fallback for development and tests only. */
class InMemoryRateLimitStore implements RateLimitStore {
  private readonly _hits = new Map<string, number[]>();

  async hit(key: string, windowMs: number): Promise<number> {
    const now = Date.now();
    const cutoff = now - windowMs;
    const kept = (this._hits.get(key) ?? []).filter((stamp) => stamp > cutoff);
    kept.push(now);
    this._hits.set(key, kept);
    return kept.length;
  }
}

const PUBLIC_API_RATE_LIMIT_SCRIPT = `
local time = redis.call('TIME')
local now = tonumber(time[1]) * 1000 + math.floor(tonumber(time[2]) / 1000)
local cutoff = now - tonumber(ARGV[2])
local member = ARGV[1]
local window = tonumber(ARGV[2])
redis.call('ZREMRANGEBYSCORE', KEYS[1], '-inf', cutoff)
redis.call('ZADD', KEYS[1], now, member)
redis.call('PEXPIRE', KEYS[1], window)
return redis.call('ZCARD', KEYS[1])
`.trim();

/** Shared sliding-window buckets for serverless and multi-instance deployments. */
class UpstashRateLimitStore implements RateLimitStore {
  private readonly fallback = new InMemoryRateLimitStore();

  async hit(key: string, windowMs: number): Promise<number> {
    const url = process.env.UPSTASH_REDIS_REST_URL?.trim().replace(/\/+$/, "");
    const token = process.env.UPSTASH_REDIS_REST_TOKEN?.trim();
    if (!url || !token) {
      if (process.env.NODE_ENV === "production") return Number.MAX_SAFE_INTEGER;
      return this.fallback.hit(key, windowMs);
    }

    try {
      const response = await fetch(url, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify([
          "EVAL",
          PUBLIC_API_RATE_LIMIT_SCRIPT,
          1,
          key,
          randomUUID(),
          windowMs,
        ]),
        signal: AbortSignal.timeout(2_000),
      });
      if (!response.ok) return Number.MAX_SAFE_INTEGER;
      const payload = (await response.json()) as { result?: unknown; error?: unknown };
      const count = Number(payload?.result);
      if (payload?.error || !Number.isSafeInteger(count) || count < 1) {
        return Number.MAX_SAFE_INTEGER;
      }
      return count;
    } catch {
      // A Redis outage must not silently disable the Public API limit.
      return Number.MAX_SAFE_INTEGER;
    }
  }
}

const rateLimitStore = new UpstashRateLimitStore();
const MAX_PUBLIC_API_BODY_BYTES = 1024 * 1024;

export interface PublicApiDeps extends ApiAuthDeps {
  service: PublicApiService;
}

export function getPublicApiDeps(): PublicApiDeps {
  const client = createServiceRoleClient();
  return {
    apiKeys: createSupabaseApiKeyStore(client),
    verifier: createSha256ApiKeyVerifier(),
    oauth: createSupabaseOAuthTokenVerifier(client),
    rateLimits: rateLimitStore,
    accessLog: createSupabaseAccessLogStore(client),
    service: new PublicApiService({ store: createSupabasePublicApiStore(client) }),
  };
}

export async function handlePublicApiRequest(
  request: NextRequest,
  requiredScope: PublicApiScope,
  handler: (input: {
    client: AuthenticatedClient;
    service: PublicApiService;
    body: Record<string, unknown>;
  }) => Promise<ApiHandlerResult>
): Promise<NextResponse> {
  const endpoint = request.nextUrl?.pathname ?? request.url;
  const rawBody = await safeReadBody(request);
  if (rawBody === null) {
    return NextResponse.json({ error: "Request body too large" }, { status: 413 });
  }
  const context = {
    endpoint,
    method: request.method,
    body: rawBody,
    headers: request.headers as unknown as Record<string, string | string[] | undefined>,
  };

  const deps = getPublicApiDeps();
  const result = await withApiAuth(context, deps, async (client) => {
    if (!hasPublicApiScope(client.scopes, requiredScope)) {
      return {
        status: 403,
        body: { error: `Missing required scope: ${requiredScope}` },
      };
    }
    return handler({
      client,
      service: deps.service,
      body: parseJsonObject(rawBody),
    });
  });

  return NextResponse.json(result.body, { status: result.status });
}

async function safeReadBody(request: NextRequest): Promise<string | null> {
  const contentLength = Number(request.headers.get("content-length"));
  if (Number.isFinite(contentLength) && contentLength > MAX_PUBLIC_API_BODY_BYTES) {
    return null;
  }

  const reader = request.body?.getReader();
  if (!reader) return "";

  const chunks: Uint8Array[] = [];
  let totalBytes = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      totalBytes += value.byteLength;
      if (totalBytes > MAX_PUBLIC_API_BODY_BYTES) {
        void reader.cancel().catch(() => {});
        return null;
      }
      chunks.push(value);
    }

    const body = new Uint8Array(totalBytes);
    let offset = 0;
    for (const chunk of chunks) {
      body.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return new TextDecoder().decode(body);
  } catch {
    return "";
  } finally {
    reader.releaseLock();
  }
}

function parseJsonObject(raw: string): Record<string, unknown> {
  if (!raw) {
    return {};
  }
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}
