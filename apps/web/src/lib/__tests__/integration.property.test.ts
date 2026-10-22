import * as fc from "fast-check";
import { describe, expect, test } from "vitest";

import {
  API_KEY_PREFIX_LENGTH,
  DEFAULT_RATE_LIMIT_PER_MINUTE,
  hashRequestBody,
  withApiAuth,
  type AccessLogStore,
  type ApiAccessLogEntry,
  type ApiAuthDeps,
  type ApiKeyRecord,
  type ApiKeyStore,
  type ApiKeyVerifier,
  type OAuthTokenVerifier,
  type RateLimitStore,
} from "@/lib/integration/api-auth-middleware";
import {
  REQUIRED_TLS_VERSION,
  WEBHOOK_MAX_RETRIES,
  WebhookEngine,
  computeRetryDelays,
  type HarnessEvent,
  type WebhookDelivery,
  type WebhookStore,
  type WebhookSubscription,
} from "@/lib/integration/webhook-engine";

/**
 * Phase 6 property tests.
 *
 * Property 8: the webhook retry ladder is exactly 1000/2000/4000/8000/16000 ms
 * and never exceeds five retries.
 * Property 9: invalid or missing credentials are rejected before the handler
 * runs.
 * Property 10: every call writes one access log row that carries the request
 * body hash and never the body itself.
 */

const LADDER = [1000, 2000, 4000, 8000, 16000];
const API_KEY = "ak_live_abcdef123456";
const OAUTH_TOKEN = "oauth-access-token";

class FakeWebhookStore implements WebhookStore {
  readonly subscriptions: WebhookSubscription[] = [];
  readonly deliveries = new Map<string, WebhookDelivery>();

  async insertSubscription(
    subscription: WebhookSubscription,
  ): Promise<WebhookSubscription> {
    this.subscriptions.push(subscription);
    return subscription;
  }

  async listSubscriptions(
    workspaceId: string,
    eventType: string,
  ): Promise<WebhookSubscription[]> {
    return this.subscriptions.filter(
      (s) => s.workspaceId === workspaceId && s.eventType === eventType,
    );
  }

  async insertDelivery(delivery: WebhookDelivery): Promise<WebhookDelivery> {
    this.deliveries.set(delivery.id, delivery);
    return delivery;
  }

  async getDelivery(deliveryId: string): Promise<WebhookDelivery | null> {
    return this.deliveries.get(deliveryId) ?? null;
  }

  async updateDelivery(delivery: WebhookDelivery): Promise<void> {
    this.deliveries.set(delivery.id, delivery);
  }
}

class RecordingTransport {
  calls = 0;
  readonly urls: string[] = [];
  readonly tlsVersions: string[] = [];
  readonly signatures: string[] = [];

  async post(input: {
    url: string;
    body: string;
    headers: Record<string, string>;
    tlsVersion: string;
  }): Promise<{ status: number }> {
    this.calls += 1;
    this.urls.push(input.url);
    this.tlsVersions.push(input.tlsVersion);
    this.signatures.push(input.headers["x-harness-signature"] ?? "");
    return { status: 500 };
  }
}

class FakeApiKeyStore implements ApiKeyStore {
  constructor(private readonly record: ApiKeyRecord | null) {}

  async findByPrefix(prefix: string): Promise<ApiKeyRecord | null> {
    return this.record && this.record.keyPrefix === prefix ? this.record : null;
  }

  async findById(id: string): Promise<ApiKeyRecord | null> {
    return this.record && this.record.id === id ? this.record : null;
  }

  async touchLastUsed(): Promise<void> {}
}

interface Harness {
  deps: ApiAuthDeps;
  logs: ApiAccessLogEntry[];
  hits: string[];
}

function apiKeyRecord(overrides: Partial<ApiKeyRecord> = {}): ApiKeyRecord {
  return {
    id: "key-1",
    workspaceId: "ws-1",
    name: "Primary",
    keyHash: "stored-hash",
    keyPrefix: API_KEY.slice(0, API_KEY_PREFIX_LENGTH),
    scopes: ["sessions:create", "tasks:read"],
    rateLimitPerMinute: DEFAULT_RATE_LIMIT_PER_MINUTE,
    lastUsedAt: null,
    expiresAt: null,
    isActive: true,
    ...overrides,
  };
}

function buildHarness(options: {
  record?: ApiKeyRecord | null;
  now?: () => Date;
} = {}): Harness {
  const logs: ApiAccessLogEntry[] = [];
  const hits: string[] = [];
  const record = options.record === undefined ? apiKeyRecord() : options.record;

  const apiKeys: ApiKeyStore = new FakeApiKeyStore(record);
  const verifier: ApiKeyVerifier = {
    verify: async (plainKey, storedHash) =>
      plainKey === API_KEY && storedHash === "stored-hash",
  };
  const oauth: OAuthTokenVerifier = {
    verify: async (token) =>
      token === OAUTH_TOKEN
        ? {
            clientId: "client-1",
            workspaceId: "ws-1",
            scopes: ["sessions:create"],
            expiresAt: null,
          }
        : null,
  };
  const rateLimits: RateLimitStore = {
    hit: async (key) => {
      hits.push(key);
      return hits.length;
    },
  };
  const accessLog: AccessLogStore = {
    insert: async (entry) => {
      logs.push(entry);
    },
  };

  return {
    deps: {
      apiKeys,
      verifier,
      oauth,
      rateLimits,
      accessLog,
      now: options.now,
    },
    logs,
    hits,
  };
}

describe("Phase 6 property tests", () => {
  test("Property 8: the retry ladder is exponential and capped at five retries (100 runs)", () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 12 }), (failCount) => {
        const delays = computeRetryDelays(failCount);
        expect(delays.length).toBeLessThanOrEqual(WEBHOOK_MAX_RETRIES);
        expect(delays).toEqual(
          LADDER.slice(0, Math.min(Math.max(failCount, 0), WEBHOOK_MAX_RETRIES)),
        );
        for (let i = 1; i < delays.length; i++) {
          expect(delays[i]).toBe(delays[i - 1] * 2);
        }
      }),
      { numRuns: 100 },
    );
  });

  test("Property 8: the engine schedules each retry on the ladder and exhausts after five attempts", async () => {
    const store = new FakeWebhookStore();
    const transport = new RecordingTransport();
    const fixed = new Date("2026-01-01T00:00:00.000Z");
    const clock = { now: () => fixed };
    let counter = 0;
    const engine = new WebhookEngine({
      store,
      transport,
      clock,
      idFactory: () => `id-${++counter}`,
      secretFactory: () => "signing-secret",
    });

    await engine.subscribe(
      "ws-1",
      "decision:created",
      "https://hooks.example.com/ai-os",
    );

    const event: HarnessEvent = {
      id: "evt-1",
      workspaceId: "ws-1",
      eventType: "decision:created",
      payload: { decision: "ship" },
      createdAt: fixed,
    };
    await engine.dispatch(event);

    const deliveryId = [...store.deliveries.keys()][0];
    let delivery = store.deliveries.get(deliveryId) as WebhookDelivery;
    expect(delivery.attemptCount).toBe(1);
    expect(delivery.status).toBe("failed");
    expect((delivery.nextRetryAt as Date).getTime() - fixed.getTime()).toBe(
      LADDER[0],
    );

    for (let attempt = 2; attempt <= WEBHOOK_MAX_RETRIES; attempt++) {
      await engine.retryWithBackoff(delivery.id);
      delivery = store.deliveries.get(delivery.id) as WebhookDelivery;
      expect(delivery.attemptCount).toBe(attempt);
      if (attempt < WEBHOOK_MAX_RETRIES) {
        expect(delivery.status).toBe("failed");
        expect((delivery.nextRetryAt as Date).getTime() - fixed.getTime()).toBe(
          LADDER[attempt - 1],
        );
      } else {
        expect(delivery.status).toBe("exhausted");
        expect(delivery.nextRetryAt).toBeNull();
      }
    }

    expect(transport.calls).toBe(WEBHOOK_MAX_RETRIES);
    expect(transport.tlsVersions).toEqual(
      Array(WEBHOOK_MAX_RETRIES).fill(REQUIRED_TLS_VERSION),
    );
    for (const signature of transport.signatures) {
      expect(signature).toMatch(/^sha256=[0-9a-f]{64}$/);
    }

    await engine.retryWithBackoff(delivery.id);
    expect(transport.calls).toBe(WEBHOOK_MAX_RETRIES);
  });

  test("Property 9: missing or invalid credentials never reach the handler", async () => {
    const credentialSets: Array<Record<string, string>> = [
      {},
      { "x-api-key": "" },
      { "x-api-key": "   " },
      { "x-api-key": "ak_unknown_0000" },
      { "x-api-key": `${API_KEY.slice(0, API_KEY_PREFIX_LENGTH)}x` },
      { "x-api-key": API_KEY.replace("abcdef", "ABCDEF") },
      { authorization: "Bearer wrong-token" },
      { authorization: "Basic dXNlcjpwYXNz" },
      { authorization: "Bearer" },
    ];

    await fc.assert(
      fc.asyncProperty(
        fc.constantFrom(...credentialSets),
        async (headers) => {
          const { deps } = buildHarness();
          let handlerCalls = 0;
          const result = await withApiAuth(
            {
              endpoint: "/api/public/sessions",
              method: "POST",
              body: "{}",
              headers,
            },
            deps,
            async () => {
              handlerCalls += 1;
              return { status: 200, body: { ok: true } };
            },
          );
          expect(result.status).toBe(401);
          expect(handlerCalls).toBe(0);
        },
      ),
      { numRuns: 50 },
    );
  });

  test("Property 9: inactive, expired and unknown keys are rejected", async () => {
    const cases: ApiKeyRecord[] = [
      apiKeyRecord({ isActive: false }),
      apiKeyRecord({ expiresAt: new Date("2020-01-01T00:00:00.000Z") }),
      apiKeyRecord({ keyPrefix: "different_pref" }),
    ];

    for (const record of cases) {
      const { deps } = buildHarness({ record });
      let handlerCalls = 0;
      const result = await withApiAuth(
        {
          endpoint: "/api/public/sessions",
          method: "POST",
          body: "{}",
          headers: { "x-api-key": API_KEY },
        },
        deps,
        async () => {
          handlerCalls += 1;
          return { status: 200, body: { ok: true } };
        },
      );
      expect(result.status).toBe(401);
      expect(handlerCalls).toBe(0);
    }
  });

  test("Property 9: a valid API key or OAuth token reaches the handler", async () => {
    const { deps } = buildHarness();
    let handlerCalls = 0;
    const apiKeyResult = await withApiAuth(
      {
        endpoint: "/api/public/sessions",
        method: "POST",
        body: "{}",
        headers: { "x-api-key": API_KEY },
      },
      deps,
      async (client) => {
        handlerCalls += 1;
        expect(client.workspaceId).toBe("ws-1");
        expect(client.kind).toBe("api_key");
        return { status: 201, body: { ok: true } };
      },
    );
    expect(apiKeyResult.status).toBe(201);
    expect(handlerCalls).toBe(1);

    const oauthResult = await withApiAuth(
      {
        endpoint: "/api/public/sessions",
        method: "POST",
        body: "{}",
        headers: { authorization: `Bearer ${OAUTH_TOKEN}` },
      },
      deps,
      async (client) => {
        handlerCalls += 1;
        expect(client.kind).toBe("oauth");
        expect(client.clientId).toBe("client-1");
        return { status: 201, body: { ok: true } };
      },
    );
    expect(oauthResult.status).toBe(201);
    expect(handlerCalls).toBe(2);
  });

  test("Property 10: every call is logged once with the body hash only (50 runs)", async () => {
    await fc.assert(
      fc.asyncProperty(fc.string(), async (body) => {
        const { deps, logs } = buildHarness();
        const result = await withApiAuth(
          {
            endpoint: "/api/public/sessions",
            method: "POST",
            body,
            headers: { "x-api-key": API_KEY },
          },
          deps,
          async () => ({ status: 201, body: { id: "session-1" } }),
        );

        expect(result.status).toBe(201);
        expect(logs).toHaveLength(1);
        const entry = logs[0];
        expect(entry.requestBodyHash).toBe(hashRequestBody(body));
        expect(entry.requestBodyHash).not.toBe(body);
        expect(entry.endpoint).toBe("/api/public/sessions");
        expect(entry.method).toBe("POST");
        expect(entry.clientIdentity).toBe("key-1");
        expect(entry.workspaceId).toBe("ws-1");
        expect(entry.apiKeyId).toBe("key-1");
        expect(entry.responseStatus).toBe(201);
        expect(entry.latencyMs).toBeGreaterThanOrEqual(0);
        expect(Object.keys(entry).sort()).toEqual(
          [
            "apiKeyId",
            "clientIdentity",
            "createdAt",
            "endpoint",
            "latencyMs",
            "method",
            "requestBodyHash",
            "responseStatus",
            "workspaceId",
          ].sort(),
        );
      }),
      { numRuns: 50 },
    );
  });

  test("Property 10: rejected calls are logged as well", async () => {
    const { deps, logs } = buildHarness();
    const result = await withApiAuth(
      {
        endpoint: "/api/public/sessions",
        method: "POST",
        body: '{"secret":"value"}',
        headers: {},
      },
      deps,
      async () => ({ status: 200, body: { ok: true } }),
    );
    expect(result.status).toBe(401);
    expect(logs).toHaveLength(1);
    expect(logs[0].clientIdentity).toBe("anonymous");
    expect(logs[0].workspaceId).toBeNull();
    expect(logs[0].responseStatus).toBe(401);
    expect(logs[0].requestBodyHash).toBe(
      hashRequestBody('{"secret":"value"}'),
    );
  });

  test("Property 10: the rate limit rejects the call past the budget", async () => {
    const { deps, logs, hits } = buildHarness({
      record: apiKeyRecord({ rateLimitPerMinute: 1 }),
    });
    const context = {
      endpoint: "/api/public/sessions",
      method: "POST",
      body: "{}",
      headers: { "x-api-key": API_KEY },
    };

    const first = await withApiAuth(context, deps, async () => ({
      status: 201,
      body: { ok: true },
    }));
    expect(first.status).toBe(201);

    let handlerCalls = 0;
    const second = await withApiAuth(context, deps, async () => {
      handlerCalls += 1;
      return { status: 201, body: { ok: true } };
    });
    expect(second.status).toBe(429);
    expect(handlerCalls).toBe(0);
    expect(hits).toEqual(["ratelimit:key-1", "ratelimit:key-1"]);
    expect(logs).toHaveLength(2);
    expect(logs[1].responseStatus).toBe(429);
  });
});
