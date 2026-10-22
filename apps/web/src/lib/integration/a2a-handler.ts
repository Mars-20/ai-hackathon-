/**
 * A2A protocol handler.
 *
 * Lets an external agent talk to HERMAS as an A2A peer (Req 4.7). The peer
 * identity is verified (shared-secret signature) AND its permissions are
 * checked BEFORE any request is delegated.
 */

import { createHash, createHmac, timingSafeEqual } from "node:crypto";

export interface A2AAgentCard {
  name: string;
  description: string;
  version: string;
  skills: string[];
}

export interface A2APeer {
  id: string;
  /** Shared secret used to sign the requests. */
  secret: string;
  agentCard: A2AAgentCard;
  /** Workspaces the peer is allowed to act on. */
  allowedWorkspaces: string[];
  /** Workspace actions the peer may trigger. */
  allowedActions: string[];
  isActive: boolean;
}

export interface A2ATask {
  /** Workspace action the task needs, e.g. "sessions:create". */
  action: string;
  /** Free-form task description. */
  description: string;
  input: Record<string, unknown>;
}

export interface A2ARequest {
  peerId: string;
  task: A2ATask;
  /** Unix seconds; the request is rejected when it is too old. */
  timestamp: number;
  /**
   * HMAC-SHA256 over `${timestamp}.${action}.${description}.${inputHash}`.
   *
   * The input hash is mandatory (see {@link A2A_SIGNATURE_VERSION}): a
   * signature that does not cover the task input is rejected.
   */
  signature: string;
}

export interface A2APeerStore {
  findPeer(peerId: string): Promise<A2APeer | null>;
}

export interface A2ADelegator {
  /** Performs the task once identity and permissions are verified. */
  delegate(input: {
    peer: A2APeer;
    workspaceId: string;
    task: A2ATask;
  }): Promise<unknown>;
}

export interface A2AHandlerOptions {
  peers: A2APeerStore;
  delegator: A2ADelegator;
  /** Maximum age of a signed request, in seconds. */
  maxAgeSeconds?: number;
  now?: () => number;
}

export interface A2AResult {
  ok: boolean;
  status: 200 | 401 | 403 | 404 | 409;
  result?: unknown;
  error?: string;
}

export const A2A_DEFAULT_MAX_AGE_SECONDS = 300;

/**
 * The version of the signing payload.
 *
 * Version 1 signed `${timestamp}.${action}.${description}` and left the task
 * input outside the signature, so a peer that captured a signed request could
 * swap the input without invalidating the signature. Version 2 signs the input
 * as well. A peer that still signs version 1 fails the check loudly with
 * "Invalid A2A signature" instead of silently running an unsigned task.
 */
export const A2A_SIGNATURE_VERSION = 2;

/** Canonical JSON: object keys are sorted so both peers sign the same bytes. */
export function canonicalizeJson(value: unknown): string {
  if (value === null || value === undefined) {
    return "null";
  }
  if (Array.isArray(value)) {
    return `[${value.map((entry) => canonicalizeJson(entry)).join(",")}]`;
  }
  if (typeof value === "object") {
    const entries = Object.keys(value as Record<string, unknown>)
      .sort()
      .map(
        (key) =>
          `${JSON.stringify(key)}:${canonicalizeJson(
            (value as Record<string, unknown>)[key],
          )}`,
      );
    return `{${entries.join(",")}}`;
  }
  return JSON.stringify(value);
}

/** The hash of the task input that the signature covers. */
export function a2aInputHash(input: unknown): string {
  return createHash("sha256").update(canonicalizeJson(input), "utf8").digest("hex");
}

/**
 * Builds the canonical string that the peer signs.
 *
 * The task input is part of the payload: a signature that does not cover it
 * would allow the input to be replaced after signing.
 */
export function a2aSigningPayload(
  timestamp: number,
  action: string,
  description: string,
  input?: unknown,
): string {
  const base = `${timestamp}.${action}.${description}`;
  if (input === undefined) {
    return base;
  }
  return `${base}.${a2aInputHash(input)}`;
}

export function computeA2ASignature(
  secret: string,
  timestamp: number,
  action: string,
  description: string,
  input?: unknown,
): string {
  return createHmac("sha256", secret)
    .update(a2aSigningPayload(timestamp, action, description, input))
    .digest("hex");
}

export function a2aSignaturesMatch(a: string, b: string): boolean {
  const left = Buffer.from(a, "utf8");
  const right = Buffer.from(b, "utf8");
  if (left.length !== right.length) {
    return false;
  }
  return timingSafeEqual(left, right);
}

export class A2AProtocolHandler {
  private readonly _peers: A2APeerStore;
  private readonly _delegator: A2ADelegator;
  private readonly _maxAgeSeconds: number;
  private readonly _now: () => number;

  constructor(options: A2AHandlerOptions) {
    this._peers = options.peers;
    this._delegator = options.delegator;
    this._maxAgeSeconds = options.maxAgeSeconds ?? A2A_DEFAULT_MAX_AGE_SECONDS;
    this._now = options.now ?? (() => Math.floor(Date.now() / 1000));
  }

  async handle(request: A2ARequest, workspaceId: string): Promise<A2AResult> {
    const peer = await this._peers.findPeer(request.peerId);
    if (!peer) {
      return { ok: false, status: 404, error: "Unknown A2A peer" };
    }
    if (!peer.isActive) {
      return { ok: false, status: 401, error: "A2A peer is not active" };
    }

    const age = Math.abs(this._now() - request.timestamp);
    if (age > this._maxAgeSeconds) {
      return { ok: false, status: 401, error: "A2A request is stale" };
    }

    const expected = computeA2ASignature(
      peer.secret,
      request.timestamp,
      request.task.action,
      request.task.description,
      request.task.input ?? {},
    );
    if (!a2aSignaturesMatch(expected, request.signature)) {
      return { ok: false, status: 401, error: "Invalid A2A signature" };
    }

    if (!peer.allowedWorkspaces.includes(workspaceId)) {
      return { ok: false, status: 403, error: "Peer is not allowed on this workspace" };
    }

    if (!peer.allowedActions.includes(request.task.action)) {
      return { ok: false, status: 403, error: "Peer is not allowed to run this action" };
    }

    const result = await this._delegator.delegate({
      peer,
      workspaceId,
      task: request.task,
    });
    return { ok: true, status: 200, result };
  }
}
