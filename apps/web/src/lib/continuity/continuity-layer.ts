/**
 * Continuity Layer - the two memory levels of the harness.
 *
 * Short-term memory is session scoped and RAM-like: it lives in a Redis-like
 * key/value store under the key pattern `session:{sessionId}:{key}` and
 * expires with the session.
 *
 * Long-term memory is workspace scoped: every point is embedded and persisted
 * in `continuity_memory`, then retrieved by cosine similarity.
 *
 * This module is pure. Every side effect goes through an injected port so it
 * can be unit tested without a database, a Redis instance or an AI provider.
 * The Supabase and Gemini implementations live in `continuity-server.ts`.
 */

import {
  AUDIT_ACTION_TYPES,
  type AuditEvent,
} from "@/lib/workspace/audit-writer";

// ── Types ─────────────────────────────────────────────────────────────────────

export type MemoryType =
  | "decision"
  | "assumption"
  | "experiment"
  | "context"
  | "summary";

export type MemoryPriority = "low" | "medium" | "high";

export interface MemoryMetadata {
  type: MemoryType;
  sourcePackId?: string;
  startupId?: string;
  priority: MemoryPriority;
  tags: string[];
}

export interface MemoryPoint {
  id: string;
  workspaceId: string;
  content: string;
  embedding: number[];
  metadata: MemoryMetadata;
  createdAt: Date;
  expiresAt?: Date;
}

/**
 * The scope of a "forget" request. A point matches when every supplied field
 * matches. An empty filter therefore matches every point of the workspace.
 */
export interface ForgetFilter {
  startupId?: string;
  tags?: string[];
  before?: Date;
}

// ── Constants ─────────────────────────────────────────────────────────────────

/** Key prefix of the short-term session memory. */
export const SESSION_MEMORY_KEY_PREFIX = "session:";

/** How long a session memory entry survives without being touched. */
export const SESSION_MEMORY_TTL_SECONDS = 3600;

/** The most context points a session is allowed to resume with (Req 5.2). */
export const MAX_SESSION_CONTEXT_POINTS = 10;

/** Grace period between the soft delete and the hard delete (Req 5.9). */
export const HARD_DELETE_GRACE_MS = 24 * 60 * 60 * 1000;

/** Dimensionality of the embeddings produced by the configured provider. */
export const EMBEDDING_DIMENSIONS = 768;

// ── Key helpers ───────────────────────────────────────────────────────────────

/** The key of a single session memory entry. */
export function sessionMemoryKey(sessionId: string, key: string): string {
  return `${SESSION_MEMORY_KEY_PREFIX}${sessionId}:${key}`;
}

/** The key pattern that matches every entry of one session. */
export function sessionMemoryPattern(sessionId: string): string {
  return `${SESSION_MEMORY_KEY_PREFIX}${sessionId}:*`;
}

// ── Ports ─────────────────────────────────────────────────────────────────────

/**
 * The subset of a Redis-like client the short-term memory needs.
 *
 * The repository ships no Redis dependency, so this is a port: production
 * wires a real client, tests use the in-process implementation.
 */
export interface SessionStore {
  get(key: string): Promise<string | null>;
  set(key: string, value: string, options?: { EX?: number }): Promise<unknown>;
  del(key: string): Promise<unknown>;
  keys(pattern: string): Promise<string[]>;
}

/** Turns text into a vector. */
export interface EmbeddingProvider {
  embed(text: string): Promise<number[]>;
}

/** Persistence for the long-term workspace memory. */
export interface MemoryStore {
  insert(point: MemoryPoint): Promise<void>;
  search(
    workspaceId: string,
    embedding: number[],
    limit: number,
  ): Promise<MemoryPoint[]>;
  softDelete(
    workspaceId: string,
    filter: ForgetFilter,
    deletedAt: Date,
  ): Promise<number>;
  countActive(workspaceId: string): Promise<number>;
  hardDelete(deletedBefore: Date): Promise<number>;
}

/** The audit sink the erasure event is written to (Req 5.9, Req 11.3). */
export interface ContinuityAuditSink {
  writeAuditEvent(event: AuditEvent): Promise<unknown>;
}

// ── Pure helpers ──────────────────────────────────────────────────────────────

/** Cosine similarity of two vectors. Returns 0 for a zero vector. */
export function cosineSimilarity(a: number[], b: number[]): number {
  const length = Math.min(a.length, b.length);
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let index = 0; index < length; index += 1) {
    const left = a[index] ?? 0;
    const right = b[index] ?? 0;
    dot += left * right;
    normA += left * left;
    normB += right * right;
  }
  if (normA === 0 || normB === 0) return 0;
  return dot / (Math.sqrt(normA) * Math.sqrt(normB));
}

/** Whether a memory point belongs to the scope of a "forget" request. */
export function matchesForgetFilter(
  point: MemoryPoint,
  filter: ForgetFilter,
): boolean {
  if (
    filter.startupId !== undefined &&
    point.metadata.startupId !== filter.startupId
  ) {
    return false;
  }
  if (filter.tags !== undefined) {
    const wanted = new Set(filter.tags);
    const matches = point.metadata.tags.some((tag) => wanted.has(tag));
    if (!matches) return false;
  }
  if (
    filter.before !== undefined &&
    point.createdAt.getTime() >= filter.before.getTime()
  ) {
    return false;
  }
  return true;
}

/**
 * Hard deletes every embedding whose soft delete is older than the grace
 * period. The daily cron route calls this.
 */
export async function hardDeleteExpiredEmbeddings(
  store: MemoryStore,
  now: Date = new Date(),
  graceMs: number = HARD_DELETE_GRACE_MS,
): Promise<number> {
  const cutoff = new Date(now.getTime() - graceMs);
  return store.hardDelete(cutoff);
}

// ── The layer ─────────────────────────────────────────────────────────────────

export interface ContinuityLayerOptions {
  sessionStore: SessionStore;
  memoryStore: MemoryStore;
  embeddings: EmbeddingProvider;
  audit?: ContinuityAuditSink;
  /** The actor recorded on the erasure audit event. */
  actorId?: string;
  now?: () => Date;
  idFactory?: () => string;
  sessionTtlSeconds?: number;
}

export interface SessionMemory {
  set(sessionId: string, key: string, value: unknown): Promise<void>;
  get(sessionId: string, key: string): Promise<unknown>;
  clear(sessionId: string): Promise<void>;
}

export interface WorkspaceMemory {
  store(
    workspaceId: string,
    content: string,
    metadata: MemoryMetadata,
  ): Promise<void>;
  retrieve(
    workspaceId: string,
    query: string,
    limit?: number,
  ): Promise<MemoryPoint[]>;
  forget(workspaceId: string, filter: ForgetFilter): Promise<void>;
  countPoints(workspaceId: string): Promise<number>;
}

export class ContinuityLayer {
  readonly sessionMemory: SessionMemory;
  readonly workspaceMemory: WorkspaceMemory;

  private readonly _options: ContinuityLayerOptions;

  constructor(options: ContinuityLayerOptions) {
    this._options = options;

    this.sessionMemory = {
      set: async (sessionId, key, value) => {
        await this._options.sessionStore.set(
          sessionMemoryKey(sessionId, key),
          JSON.stringify(value ?? null),
          {
            EX:
              this._options.sessionTtlSeconds ?? SESSION_MEMORY_TTL_SECONDS,
          },
        );
      },
      get: async (sessionId, key) => {
        const raw = await this._options.sessionStore.get(
          sessionMemoryKey(sessionId, key),
        );
        if (raw === null || raw === undefined) return null;
        try {
          return JSON.parse(raw) as unknown;
        } catch {
          return raw;
        }
      },
      clear: async (sessionId) => {
        const keys = await this._options.sessionStore.keys(
          sessionMemoryPattern(sessionId),
        );
        for (const key of keys) {
          await this._options.sessionStore.del(key);
        }
      },
    };

    this.workspaceMemory = {
      store: async (workspaceId, content, metadata) => {
        const embedding = await this._options.embeddings.embed(content);
        const point: MemoryPoint = {
          id: this._nextId(),
          workspaceId,
          content,
          embedding,
          metadata: {
            ...metadata,
            tags: metadata.tags ?? [],
          },
          createdAt: this._now(),
        };
        await this._options.memoryStore.insert(point);
      },
      retrieve: async (workspaceId, query, limit) => {
        const embedding = await this._options.embeddings.embed(query);
        const capped = Math.max(
          0,
          Math.min(
            limit ?? MAX_SESSION_CONTEXT_POINTS,
            MAX_SESSION_CONTEXT_POINTS,
          ),
        );
        if (capped === 0) return [];
        return this._options.memoryStore.search(workspaceId, embedding, capped);
      },
      forget: async (workspaceId, filter) => {
        const deletedAt = this._now();
        const deleted = await this._options.memoryStore.softDelete(
          workspaceId,
          filter,
          deletedAt,
        );
        await this._options.audit?.writeAuditEvent({
          workspaceId,
          actorId: this._options.actorId ?? "system",
          actionType: AUDIT_ACTION_TYPES.DATA_ERASURE_REQUESTED,
          entityType: "continuity_memory",
          payload: {
            deleted,
            filter: {
              startupId: filter.startupId ?? null,
              tags: filter.tags ?? [],
              before: filter.before ? filter.before.toISOString() : null,
            },
            deletedAt: deletedAt.toISOString(),
          },
        });
      },
      countPoints: async (workspaceId) =>
        this._options.memoryStore.countActive(workspaceId),
    };
  }

  /**
   * The context a new session resumes with: the most relevant points of the
   * workspace, never more than `min(10, available)` (Req 5.2).
   */
  async loadSessionContext(
    workspaceId: string,
    intent: string,
  ): Promise<MemoryPoint[]> {
    const available = await this._options.memoryStore.countActive(workspaceId);
    const limit = Math.min(MAX_SESSION_CONTEXT_POINTS, available);
    if (limit <= 0) return [];
    const embedding = await this._options.embeddings.embed(intent);
    const points = await this._options.memoryStore.search(
      workspaceId,
      embedding,
      limit,
    );
    return points.slice(0, limit);
  }

  private _now(): Date {
    return this._options.now ? this._options.now() : new Date();
  }

  private _nextId(): string {
    if (this._options.idFactory) return this._options.idFactory();
    const webCrypto = globalThis.crypto;
    if (webCrypto && typeof webCrypto.randomUUID === "function") {
      return webCrypto.randomUUID();
    }
    return `mem-${this._now().getTime()}-${Math.floor(Math.random() * 1e9)}`;
  }
}
