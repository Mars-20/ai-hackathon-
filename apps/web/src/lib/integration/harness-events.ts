/**
 * Integration harness — event bridge.
 *
 * Spec: Professional AI Harness  |  Requirements: 4.1, 4.5
 *
 * HERMAS announces what happened; the Integration Harness delivers it. This
 * module is the seam between the two: it turns the events HERMAS publishes
 * into the harness events the webhook engine knows, and hands them to the
 * engine, which performs the at-least-once delivery (Req 4.1).
 *
 * Pure module: no `server-only` guard, no Supabase import.
 */

import { randomUUID } from "node:crypto";

import type {
  HarnessEventInput,
  HarnessEventPublisher,
  HermasPortOptions,
} from "@/lib/hermas/wiring";

import {
  HARNESS_EVENT_TYPES,
  type HarnessEvent,
  type HarnessEventType,
  type WebhookEngine,
} from "./webhook-engine";

export interface HarnessEventBridgeOptions {
  /** The engine that performs the delivery. */
  engine: WebhookEngine;
  /** Clock, injectable for deterministic tests. */
  clock?: () => Date;
  /** Id factory, injectable for deterministic tests. */
  idFactory?: () => string;
}

/**
 * Maps a published event name onto a harness event type.
 *
 * An unknown name yields `null`: the event is dropped rather than delivered
 * under a name no subscriber can subscribe to.
 */
export function toHarnessEventType(name: string): HarnessEventType | null {
  const known = HARNESS_EVENT_TYPES as readonly string[];
  return known.includes(name) ? (name as HarnessEventType) : null;
}

/** Builds the harness event for a published event. */
export function buildHarnessEvent(
  event: HarnessEventInput,
  now: Date,
  id: string
): HarnessEvent | null {
  const eventType = toHarnessEventType(event.eventType);
  if (!eventType) return null;
  return {
    id,
    workspaceId: event.workspaceId,
    eventType,
    payload: event.payload ?? {},
    createdAt: now,
  };
}

/**
 * Builds the publisher HERMAS calls.
 *
 * Delivery failures are swallowed here: a broken subscriber must never break
 * the request that produced the event.
 */
export function createHarnessEventPublisher(
  options: HarnessEventBridgeOptions
): HarnessEventPublisher {
  const clock = options.clock ?? (() => new Date());
  const idFactory = options.idFactory ?? (() => randomUUID());

  return async (event: HarnessEventInput, portOptions?: HermasPortOptions) => {
    // An aborted signal means the platform path is already delivering this
    // event: delivering it twice would double the webhook deliveries.
    if (portOptions?.signal?.aborted) return;
    const harnessEvent = buildHarnessEvent(event, clock(), idFactory());
    if (!harnessEvent) return;
    try {
      await options.engine.dispatch(harnessEvent);
    } catch {
      // A failing delivery must never break the originating request.
    }
  };
}
