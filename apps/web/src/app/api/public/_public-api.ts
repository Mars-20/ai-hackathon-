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

/**
 * In-memory sliding window limiter.
 *
 * The task text mentions Upstash Redis, but this repository ships no Redis
 * client. The limiter is therefore a port (`RateLimitStore`) with this
 * process-local implementation as the default; swapping it for a Redis
 * implementation is a one-line change in {@link getPublicApiDeps}.
 */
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

/**
 * One limiter for the whole process.
 *
 * The store has to outlive a single request: a limiter that is rebuilt per
 * request always sees an empty window and never trips.
 */
const rateLimitStore = new InMemoryRateLimitStore();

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

async function safeReadBody(request: NextRequest): Promise<string> {
  try {
    return await request.text();
  } catch {
    return "";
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
