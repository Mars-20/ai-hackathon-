import "server-only";

import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { connect as tlsConnect } from "node:tls";

import type { SupabaseClient } from "@supabase/supabase-js";

import {
  type AccessLogStore,
  type ApiAccessLogEntry,
  type ApiKeyRecord,
  type ApiKeyStore,
  type OAuthPrincipal,
  type OAuthTokenVerifier,
  type RateLimitStore,
} from "./api-auth-middleware";
import {
  PublicApiError,
  type MemoryEntry,
  type PublicApiStore,
  type Session,
  type TaskResult,
  type WorkspacePack,
} from "./public-api";
import {
  REQUIRED_TLS_VERSION,
  WebhookEngine,
  type HarnessEventType,
  type WebhookClock,
  type WebhookDelivery,
  type WebhookStore,
  type WebhookSubscription,
  type WebhookTransport,
} from "./webhook-engine";
import { createHarnessEventPublisher } from "./harness-events";
import type { HarnessEventPublisher } from "@/lib/hermas/wiring";

/**
 * Server-side adapters for the integration ports.
 *
 * The module is server only: it talks to Supabase, to the network and to the
 * Redis-shaped rate limit store. The domain modules stay pure.
 */

export function createSupabaseApiKeyStore(client: SupabaseClient): ApiKeyStore {
  return {
    async findByPrefix(prefix: string): Promise<ApiKeyRecord | null> {
      const { data, error } = await client
        .from("api_keys")
        .select(
          "id, workspace_id, name, key_hash, key_prefix, scopes, rate_limit_per_minute, last_used_at, expires_at, is_active, created_by"
        )
        .eq("key_prefix", prefix)
        .is("deleted_at", null)
        .maybeSingle();
      if (error || !data) {
        return null;
      }
      return mapApiKey(data);
    },
    async findById(id: string): Promise<ApiKeyRecord | null> {
      const { data, error } = await client
        .from("api_keys")
        .select(
          "id, workspace_id, name, key_hash, key_prefix, scopes, rate_limit_per_minute, last_used_at, expires_at, is_active, created_by"
        )
        .eq("id", id)
        .is("deleted_at", null)
        .maybeSingle();
      if (error || !data) {
        return null;
      }
      return mapApiKey(data);
    },
    async touchLastUsed(id: string): Promise<void> {
      await client
        .from("api_keys")
        .update({ last_used_at: new Date().toISOString() })
        .eq("id", id)
        .is("deleted_at", null);
    },
  };
}

function mapApiKey(row: Record<string, unknown>): ApiKeyRecord {
  return {
    id: String(row.id),
    workspaceId: String(row.workspace_id),
    name: String(row.name),
    keyHash: String(row.key_hash),
    keyPrefix: String(row.key_prefix),
    scopes: Array.isArray(row.scopes) ? (row.scopes as string[]) : [],
    rateLimitPerMinute: Number(row.rate_limit_per_minute ?? 100),
    lastUsedAt: row.last_used_at ? new Date(String(row.last_used_at)) : null,
    expiresAt: row.expires_at ? new Date(String(row.expires_at)) : null,
    isActive: row.is_active !== false,
    createdBy: row.created_by ? String(row.created_by) : null,
  };
}

export { createSha256ApiKeyVerifier } from "./api-auth-middleware";

export function createSupabaseOAuthTokenVerifier(
  client: SupabaseClient
): OAuthTokenVerifier {
  return {
    async verify(token: string): Promise<OAuthPrincipal | null> {
      const { data, error } = await client
        .from("oauth_clients")
        .select("client_id, workspace_id, scopes, expires_at, is_active, created_by")
        .eq("access_token_hash", createHash("sha256").update(token).digest("hex"))
        .maybeSingle();
      if (error || !data || data.is_active === false) {
        return null;
      }
      const expiresAt = data.expires_at ? new Date(String(data.expires_at)) : null;
      if (expiresAt && expiresAt.getTime() <= Date.now()) {
        return null;
      }
      return {
        clientId: String(data.client_id),
        workspaceId: String(data.workspace_id),
        scopes: Array.isArray(data.scopes) ? (data.scopes as string[]) : [],
        expiresAt,
        createdBy: data.created_by ? String(data.created_by) : null,
      };
    },
  };
}

export interface RedisLikeClient {
  get(key: string): Promise<string | null>;
  set(key: string, value: string, options?: { EX?: number }): Promise<unknown>;
  del(key: string): Promise<unknown>;
  incr(key: string): Promise<number>;
  pexpire(key: string, ms: number): Promise<unknown>;
}

export function createRedisRateLimitStore(client: RedisLikeClient): RateLimitStore {
  return {
    async hit(key: string, windowMs: number): Promise<number> {
      const count = await client.incr(key);
      if (count === 1) {
        await client.pexpire(key, windowMs);
      }
      return count;
    },
  };
}

export function createSupabaseAccessLogStore(
  client: SupabaseClient
): AccessLogStore {
  return {
    async insert(entry: ApiAccessLogEntry): Promise<void> {
      await client.from("api_access_log").insert({
        api_key_id: entry.apiKeyId,
        workspace_id: entry.workspaceId,
        client_identity: entry.clientIdentity,
        endpoint: entry.endpoint,
        method: entry.method,
        request_body_hash: entry.requestBodyHash,
        response_status: entry.responseStatus,
        latency_ms: entry.latencyMs,
        created_at: entry.createdAt.toISOString(),
      });
    },
  };
}

export function createSupabasePublicApiStore(client: SupabaseClient): PublicApiStore {
  return {
    async insertTask(input): Promise<Session> {
      // The caller may reference a startup or a conversation. Both must belong
      // to the tenant that owns the credential, otherwise the session would
      // read data from another workspace.
      if (input.startupId) {
        const { data: startup, error: startupError } = await client
          .from("startups")
          .select("id")
          .eq("id", input.startupId)
          .eq("workspace_id", input.workspaceId)
          .is("deleted_at", null)
          .maybeSingle();
        if (startupError) {
          throw new Error(startupError.message);
        }
        if (!startup) {
          throw new PublicApiError(404, "startup not found");
        }
      }
      if (input.conversationId) {
        const { data: conversation, error: conversationError } = await client
          .from("assistant_conversations")
          .select("id")
          .eq("id", input.conversationId)
          .eq("user_id", input.userId)
          .maybeSingle();
        if (conversationError) {
          throw new Error(conversationError.message);
        }
        if (!conversation) {
          throw new PublicApiError(404, "conversation not found");
        }
      }
      const { data, error } = await client
        .from("assistant_tasks")
        .insert({
          user_id: input.userId,
          workspace_id: input.workspaceId,
          conversation_id: input.conversationId,
          title: input.title,
          description: input.description,
          steps: JSON.stringify(input.steps ?? []),
          startup_id: input.startupId,
          status: "active",
          progress: 0,
        })
        .select("id, workspace_id, title, status, progress, created_at, completed_at")
        .single();
      if (error || !data) {
        throw new Error(error?.message ?? "Could not create the session");
      }
      return mapSession(data);
    },
    async getTask(taskId: string, workspaceId: string): Promise<TaskResult | null> {
      const { data, error } = await client
        .from("assistant_tasks")
        .select(
          "id, workspace_id, title, description, steps, status, progress, created_at, completed_at"
        )
        .eq("id", taskId)
        .eq("workspace_id", workspaceId)
        .maybeSingle();
      if (error || !data) {
        return null;
      }
      return {
        id: String(data.id),
        workspaceId: String(data.workspace_id),
        status: data.status as TaskResult["status"],
        progress: Number(data.progress ?? 0),
        title: String(data.title),
        description: data.description ? String(data.description) : undefined,
        steps: parseSteps(data.steps),
        createdAt: new Date(String(data.created_at)),
        completedAt: data.completed_at ? new Date(String(data.completed_at)) : undefined,
      };
    },
    async listWorkspacePacks(workspaceId: string): Promise<WorkspacePack[]> {
      const { data, error } = await client
        .from("workspace_pack_settings")
        .select("pack_id, enabled")
        .eq("workspace_id", workspaceId);
      if (error || !data) {
        return [];
      }
      return data.map((row) => ({
        packId: String(row.pack_id),
        enabled: row.enabled !== false,
      }));
    },
    async setWorkspacePackEnabled(input): Promise<void> {
      await client
        .from("workspace_pack_settings")
        .update({ enabled: input.enabled })
        .eq("workspace_id", input.workspaceId)
        .eq("pack_id", input.packId);
    },
    async listMemory(workspaceId: string, limit: number): Promise<MemoryEntry[]> {
      const { data, error } = await client
        .from("continuity_memory")
        .select("id, content, memory_type, tags, created_at")
        .eq("workspace_id", workspaceId)
        .is("deleted_at", null)
        .order("created_at", { ascending: false })
        .limit(limit);
      if (error || !data) {
        return [];
      }
      return data.map((row) => ({
        id: String(row.id),
        content: String(row.content),
        type: String(row.memory_type),
        tags: Array.isArray(row.tags) ? (row.tags as string[]) : [],
        createdAt: new Date(String(row.created_at)),
      }));
    },
    async insertMemory(input): Promise<MemoryEntry> {
      const { data, error } = await client
        .from("continuity_memory")
        .insert({
          workspace_id: input.workspaceId,
          content: input.content,
          memory_type: input.type,
          tags: input.tags,
        })
        .select("id, content, memory_type, tags, created_at")
        .single();
      if (error || !data) {
        throw new Error(error?.message ?? "Could not store the memory");
      }
      return {
        id: String(data.id),
        content: String(data.content),
        type: String(data.memory_type),
        tags: Array.isArray(data.tags) ? (data.tags as string[]) : [],
        createdAt: new Date(String(data.created_at)),
      };
    },
  };
}

function mapSession(row: Record<string, unknown>): Session {
  return {
    id: String(row.id),
    workspaceId: String(row.workspace_id),
    title: String(row.title),
    status: row.status as Session["status"],
    progress: Number(row.progress ?? 0),
    createdAt: new Date(String(row.created_at)),
    completedAt: row.completed_at ? new Date(String(row.completed_at)) : undefined,
  };
}

function parseSteps(value: unknown): unknown[] {
  if (Array.isArray(value)) {
    return value;
  }
  if (typeof value === "string") {
    try {
      const parsed = JSON.parse(value);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }
  return [];
}

export function createFetchWebhookTransport(): WebhookTransport {
  return {
    async post(input: {
      url: string;
      body: string;
      headers: Record<string, string>;
      tlsVersion: string;
    }) {
      await assertTls13(input.url);
      const response = await fetch(input.url, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          ...input.headers,
        },
        body: input.body,
      });
      return { status: response.status };
    },
  };
}

/**
 * Verifies that the endpoint really negotiates TLS 1.3 before any payload
 * leaves the process (Req 4.10). A URL check alone is not enough: the
 * negotiated protocol is read from the socket.
 */
async function assertTls13(url: string): Promise<void> {
  const parsed = new URL(url);
  const port = parsed.port ? Number(parsed.port) : 443;
  await new Promise<void>((resolve, reject) => {
    const socket = tlsConnect({
      host: parsed.hostname,
      port,
      servername: parsed.hostname,
      minVersion: "TLSv1.3",
      rejectUnauthorized: true,
    });
    const fail = (error: Error): void => {
      socket.destroy();
      reject(error);
    };
    socket.once("secureConnect", () => {
      const protocol = socket.getProtocol();
      socket.destroy();
      if (protocol !== REQUIRED_TLS_VERSION) {
        reject(
          new Error(
            `Webhook endpoint must use ${REQUIRED_TLS_VERSION} (negotiated ${protocol})`,
          ),
        );
        return;
      }
      resolve();
    });
    socket.once("error", fail);
  });
}

export function createSystemWebhookClock(): WebhookClock {
  return { now: () => new Date() };
}

/**
 * Builds the publisher HERMAS announces its events through (Req 4.1, 4.5).
 *
 * The composition is the production wiring of the Integration Harness: the
 * Supabase store keeps the subscriptions and the delivery ledger, the fetch
 * transport talks to the subscriber and the engine applies the retry ladder.
 *
 * The engine is built on the first event, not here: the webhook secret key is
 * only needed to read the subscriptions, and a deployment that has not
 * configured it must still be able to run HERMAS.
 */
export function createServerHarnessEventPublisher(
  client: SupabaseClient
): HarnessEventPublisher {
  let publisher: HarnessEventPublisher | null = null;

  const resolve = (): HarnessEventPublisher => {
    if (!publisher) {
      const engine = new WebhookEngine({
        store: createSupabaseWebhookStore(client),
        transport: createFetchWebhookTransport(),
        clock: createSystemWebhookClock(),
      });
      publisher = createHarnessEventPublisher({ engine });
    }
    return publisher;
  };

  return async (event) => {
    try {
      await resolve()(event);
    } catch {
      // A missing webhook key or a broken subscriber must never break the
      // request that produced the event.
    }
  };
}

export function createSupabaseWebhookStore(
  client: SupabaseClient,
  secretKey: Buffer = resolveSecretKey(),
): WebhookStore {
  return {
    async insertSubscription(subscription: WebhookSubscription) {
      await client.from("webhook_subscriptions").insert({
        id: subscription.id,
        workspace_id: subscription.workspaceId,
        event_type: subscription.eventType,
        endpoint_url: subscription.endpointUrl,
        secret_hash: encryptSecret(subscription.signingSecret, secretKey),
        is_active: subscription.isActive,
      });
      return subscription;
    },
    async listSubscriptions(workspaceId: string, eventType: HarnessEventType) {
      const { data, error } = await client
        .from("webhook_subscriptions")
        .select("id, workspace_id, event_type, endpoint_url, secret_hash, is_active")
        .eq("workspace_id", workspaceId)
        .eq("event_type", eventType)
        .eq("is_active", true);
      if (error || !data) {
        return [];
      }
      return data.map((row) => ({
        id: String(row.id),
        workspaceId: String(row.workspace_id),
        eventType: String(row.event_type) as HarnessEventType,
        endpointUrl: String(row.endpoint_url),
        signingSecret: decryptSecret(String(row.secret_hash), secretKey),
        isActive: row.is_active !== false,
        createdAt: new Date(),
      }));
    },
    async insertDelivery(delivery: WebhookDelivery) {
      await client.from("webhook_deliveries").insert({
        id: delivery.id,
        subscription_id: delivery.subscriptionId,
        event_payload: {
          workspaceId: delivery.workspaceId,
          eventType: delivery.eventType,
          payload: delivery.eventPayload,
        },
        attempt_count: delivery.attemptCount,
        status: delivery.status,
        last_attempt_at: delivery.lastAttemptAt?.toISOString() ?? null,
        next_retry_at: delivery.nextRetryAt?.toISOString() ?? null,
      });
      return delivery;
    },
    async getDelivery(deliveryId: string): Promise<WebhookDelivery | null> {
      const { data, error } = await client
        .from("webhook_deliveries")
        .select(
          "id, subscription_id, event_payload, attempt_count, status, last_attempt_at, next_retry_at, response_status_code, created_at"
        )
        .eq("id", deliveryId)
        .maybeSingle();
      if (error || !data) {
        return null;
      }
      const payload = parseJson(data.event_payload) as Record<string, unknown>;
      return {
        id: String(data.id),
        subscriptionId: String(data.subscription_id),
        workspaceId: String(payload.workspaceId ?? ""),
        eventType: String(payload.eventType ?? "") as HarnessEventType,
        eventPayload: (payload.payload ?? {}) as Record<string, unknown>,
        attemptCount: Number(data.attempt_count ?? 0),
        status: data.status as WebhookDelivery["status"],
        lastAttemptAt: data.last_attempt_at
          ? new Date(String(data.last_attempt_at))
          : null,
        nextRetryAt: data.next_retry_at
          ? new Date(String(data.next_retry_at))
          : null,
        responseStatusCode: data.response_status_code
          ? Number(data.response_status_code)
          : null,
        createdAt: new Date(String(data.created_at)),
      };
    },
    async updateDelivery(delivery: WebhookDelivery) {
      await client
        .from("webhook_deliveries")
        .update({
          attempt_count: delivery.attemptCount,
          status: delivery.status,
          last_attempt_at: delivery.lastAttemptAt?.toISOString() ?? null,
          next_retry_at: delivery.nextRetryAt?.toISOString() ?? null,
          response_status_code: delivery.responseStatusCode ?? null,
        })
        .eq("id", delivery.id);
    },
  };
}

function parseJson(value: unknown): unknown {
  if (typeof value !== "string") {
    return value;
  }
  try {
    return JSON.parse(value);
  } catch {
    return {};
  }
}

/**
 * Webhook signing secrets are encrypted at rest with AES-256-GCM. The key
 * comes from WEBHOOK_SECRET_ENCRYPTION_KEY (32 bytes encoded as hex). Without
 * it the adapter refuses to work rather than storing a clear text secret.
 */
function resolveSecretKey(): Buffer {
  const raw = process.env.WEBHOOK_SECRET_ENCRYPTION_KEY;
  if (!raw) {
    throw new Error(
      "WEBHOOK_SECRET_ENCRYPTION_KEY is required to manage webhook subscriptions",
    );
  }
  const key = Buffer.from(raw, "hex");
  if (key.length !== 32) {
    throw new Error(
      "WEBHOOK_SECRET_ENCRYPTION_KEY must be 32 bytes encoded as hex",
    );
  }
  return key;
}

function encryptSecret(plain: string, key: Buffer): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const encrypted = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return [
    "v1",
    iv.toString("base64"),
    encrypted.toString("base64"),
    tag.toString("base64"),
  ].join(":");
}

function decryptSecret(value: string, key: Buffer): string {
  if (!value.startsWith("v1:")) {
    return value;
  }
  const parts = value.split(":");
  if (parts.length !== 4) {
    throw new Error("Malformed webhook secret payload");
  }
  const iv = Buffer.from(parts[1], "base64");
  const encrypted = Buffer.from(parts[2], "base64");
  const tag = Buffer.from(parts[3], "base64");
  const decipher = createDecipheriv("aes-256-gcm", key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(encrypted), decipher.final()]).toString(
    "utf8",
  );
}
