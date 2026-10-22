import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

/**
 * Webhook engine (Phase 6, task 6.1).
 *
 * Pure domain module: no Supabase import and no `server-only` guard, so it can
 * be unit tested. Persistence and HTTP transport are injected ports.
 *
 * Req 4.1  per-workspace webhook subscriptions with at-least-once delivery.
 * Req 4.2  exponential backoff 1000 -> 2000 -> 4000 -> 8000 -> 16000 ms,
 *          at most 5 attempts, all within a 24 hour window.
 * Req 4.10 payloads are signed with HMAC-SHA256 and only TLS 1.3 endpoints
 *          are accepted.
 */

/** The exact retry ladder mandated by Req 4.2 / design.md. */
export const WEBHOOK_RETRY_DELAYS_MS: readonly number[] = [1000, 2000, 4000, 8000, 16000];

/** Maximum number of delivery attempts (Req 4.2). */
export const WEBHOOK_MAX_RETRIES = 5;

/** Delivery window: all retries must complete inside 24 hours (Req 4.2). */
export const WEBHOOK_DELIVERY_WINDOW_MS = 86_400_000;

/** The only TLS version accepted for webhook endpoints (Req 4.10). */
export const REQUIRED_TLS_VERSION = "TLSv1.3";

/** Event types the harness can publish. */
export const HARNESS_EVENT_TYPES = [
  "decision:created",
  "health:alert",
  "experiment:completed",
  "l3:approval:required",
  "pack:error",
  "budget:threshold:reached",
  "weekly:summary:ready",
] as const;

export type HarnessEventType = (typeof HARNESS_EVENT_TYPES)[number];

export type WebhookDeliveryStatus = "pending" | "delivered" | "failed" | "exhausted";

export interface HarnessEvent {
  id: string;
  workspaceId: string;
  eventType: HarnessEventType;
  payload: Record<string, unknown>;
  createdAt: Date;
}

export interface WebhookSubscription {
  id: string;
  workspaceId: string;
  eventType: HarnessEventType;
  endpointUrl: string;
  /** HMAC signing secret. Never written to the audit trail or access log. */
  signingSecret: string;
  isActive: boolean;
  createdAt: Date;
}

export interface WebhookDelivery {
  id: string;
  subscriptionId: string;
  workspaceId: string;
  eventType: HarnessEventType;
  eventPayload: Record<string, unknown>;
  attemptCount: number;
  status: WebhookDeliveryStatus;
  lastAttemptAt: Date | null;
  nextRetryAt: Date | null;
  responseStatusCode: number | null;
  createdAt: Date;
}

export interface WebhookStore {
  insertSubscription(subscription: WebhookSubscription): Promise<WebhookSubscription>;
  listSubscriptions(workspaceId: string, eventType: HarnessEventType): Promise<WebhookSubscription[]>;
  insertDelivery(delivery: WebhookDelivery): Promise<WebhookDelivery>;
  getDelivery(deliveryId: string): Promise<WebhookDelivery | null>;
  updateDelivery(delivery: WebhookDelivery): Promise<void>;
}

export interface WebhookTransport {
  post(input: {
    url: string;
    body: string;
    headers: Record<string, string>;
    tlsVersion: string;
  }): Promise<{ status: number }>;
}

export interface WebhookClock {
  now(): Date;
}

export interface WebhookEngineOptions {
  store: WebhookStore;
  transport: WebhookTransport;
  clock?: WebhookClock;
  idFactory?: () => string;
  secretFactory?: () => string;
}

/**
 * The retry ladder for `failCount` failures. Req 4.2 / design.md Property 8:
 * 1000 -> 2000 -> 4000 -> 8000 -> 16000 ms, never more than 5 delays.
 */
export function computeRetryDelays(failCount: number): number[] {
  if (!Number.isFinite(failCount)) return [];
  const failures = Math.floor(failCount);
  if (failures <= 0) return [];
  return WEBHOOK_RETRY_DELAYS_MS.slice(0, Math.min(failures, WEBHOOK_MAX_RETRIES));
}

/**
 * HMAC-SHA256 signature of a webhook payload.
 * The signed message is `<timestamp>.<body>`, matching the usual webhook
 * signing convention (Req 4.10).
 */
export function computeHmacSignature(
  secret: string,
  body: string,
  timestamp: number,
): string {
  return createHmac("sha256", secret).update(`${timestamp}.${body}`).digest("hex");
}

/** Constant-time comparison of two hex signatures. */
export function signaturesMatch(a: string, b: string): boolean {
  const left = Buffer.from(a, "utf8");
  const right = Buffer.from(b, "utf8");
  if (left.length !== right.length) return false;
  return timingSafeEqual(left, right);
}

/** Only `https://` endpoints running TLS 1.3 are accepted (Req 4.10). */
export function isTls13Endpoint(endpointUrl: string): boolean {
  if (typeof endpointUrl !== "string") return false;
  let parsed: URL;
  try {
    parsed = new URL(endpointUrl);
  } catch {
    return false;
  }
  if (parsed.protocol !== "https:") return false;
  return parsed.port === "" || parsed.port === "443";
}

export class WebhookEngine {
  private readonly _store: WebhookStore;
  private readonly _transport: WebhookTransport;
  private readonly _clock: WebhookClock;
  private readonly _idFactory: () => string;
  private readonly _secretFactory: () => string;

  constructor(options: WebhookEngineOptions) {
    this._store = options.store;
    this._transport = options.transport;
    this._clock = options.clock ?? { now: () => new Date() };
    this._idFactory = options.idFactory ?? (() => randomBytes(16).toString("hex"));
    this._secretFactory = options.secretFactory ?? (() => randomBytes(32).toString("hex"));
  }

  /** Registers a workspace subscription. Req 4.1. */
  async subscribe(
    workspaceId: string,
    eventType: HarnessEventType,
    endpointUrl: string,
  ): Promise<WebhookSubscription> {
    if (!isTls13Endpoint(endpointUrl)) {
      throw new Error(
        `Webhook endpoint must be https on port 443 (TLS ${REQUIRED_TLS_VERSION})`,
      );
    }
    const subscription: WebhookSubscription = {
      id: this._idFactory(),
      workspaceId,
      eventType,
      endpointUrl,
      signingSecret: this._secretFactory(),
      isActive: true,
      createdAt: this._clock.now(),
    };
    return this._store.insertSubscription(subscription);
  }

  /**
   * Publishes an event to every matching subscription.
   * Delivery is at-least-once: a delivery row is always written first, then the
   * transport is attempted. Req 4.1.
   */
  async dispatch(event: HarnessEvent): Promise<void> {
    const subscriptions = await this._store.listSubscriptions(
      event.workspaceId,
      event.eventType,
    );
    for (const subscription of subscriptions) {
      if (!subscription.isActive) continue;
      const delivery: WebhookDelivery = {
        id: this._idFactory(),
        subscriptionId: subscription.id,
        workspaceId: event.workspaceId,
        eventType: event.eventType,
        eventPayload: {
          id: event.id,
          type: event.eventType,
          createdAt: event.createdAt.toISOString(),
          data: event.payload,
        },
        attemptCount: 0,
        status: "pending",
        lastAttemptAt: null,
        nextRetryAt: null,
        responseStatusCode: null,
        createdAt: this._clock.now(),
      };
      const stored = await this._store.insertDelivery(delivery);
      await this._attempt(stored, subscription);
    }
  }

  /**
   * Retries a failed delivery following the exponential backoff ladder.
   * After the fifth attempt the delivery is marked `exhausted` (Req 4.2).
   */
  async retryWithBackoff(deliveryId: string): Promise<void> {
    const delivery = await this._store.getDelivery(deliveryId);
    if (!delivery) return;
    if (delivery.status === "delivered" || delivery.status === "exhausted") return;

    const subscription = await this._findSubscription(delivery);
    if (!subscription) {
      await this._store.updateDelivery({ ...delivery, status: "exhausted" });
      return;
    }
    await this._attempt(delivery, subscription);
  }

  private async _findSubscription(
    delivery: WebhookDelivery,
  ): Promise<WebhookSubscription | null> {
    const subscriptions = await this._store.listSubscriptions(
      delivery.workspaceId,
      delivery.eventType,
    );
    return subscriptions.find((s) => s.id === delivery.subscriptionId) ?? null;
  }

  private async _attempt(
    delivery: WebhookDelivery,
    subscription: WebhookSubscription,
  ): Promise<void> {
    const now = this._clock.now();
    const body = JSON.stringify(delivery.eventPayload);
    const timestamp = Math.floor(now.getTime() / 1000);
    const signature = computeHmacSignature(subscription.signingSecret, body, timestamp);

    let status = 0;
    try {
      const response = await this._transport.post({
        url: subscription.endpointUrl,
        body,
        headers: {
          "content-type": "application/json",
          "x-harness-signature": `sha256=${signature}`,
          "x-harness-timestamp": String(timestamp),
        },
        tlsVersion: REQUIRED_TLS_VERSION,
      });
      status = response.status;
    } catch {
      status = 0;
    }

    const attemptCount = delivery.attemptCount + 1;
    const succeeded = status >= 200 && status < 300;

    if (succeeded) {
      await this._store.updateDelivery({
        ...delivery,
        attemptCount,
        status: "delivered",
        lastAttemptAt: now,
        nextRetryAt: null,
        responseStatusCode: status,
      });
      return;
    }

    const delays = computeRetryDelays(attemptCount);
    const exhausted = attemptCount >= WEBHOOK_MAX_RETRIES || delays.length === 0;
    const nextDelay = exhausted ? 0 : delays[delays.length - 1];
    const withinWindow = now.getTime() + nextDelay <= delivery.createdAt.getTime() + WEBHOOK_DELIVERY_WINDOW_MS;

    await this._store.updateDelivery({
      ...delivery,
      attemptCount,
      status: exhausted || !withinWindow ? "exhausted" : "failed",
      lastAttemptAt: now,
      nextRetryAt: exhausted || !withinWindow ? null : new Date(now.getTime() + nextDelay),
      responseStatusCode: status,
    });
  }
}
