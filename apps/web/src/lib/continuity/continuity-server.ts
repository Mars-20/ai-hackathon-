import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import {
  ContinuityLayer,
  type ContinuityAuditSink,
  type ContinuityLayerOptions,
  type EmbeddingProvider,
  type ForgetFilter,
  type MemoryPoint,
  type MemoryStore,
  type SessionStore,
} from "./continuity-layer";
import {
  CONTEXT_CANDIDATE_WINDOW,
  MAX_SESSION_CONTEXT_POINTS,
  selectSessionContextRows,
  toContextPoints,
  type SessionContextRow,
} from "./session-context";
import type { SessionContextLoader } from "@/lib/hermas/wiring";

// ── Session store ─────────────────────────────────────────────────────────────

/**
 * The subset of a Redis-like client the short-term memory needs.
 *
 * The repository ships no Redis dependency, so the store is a port: production
 * wires a real client, tests use the in-process implementation.
 */
export interface RedisLikeClient {
  get(key: string): Promise<string | null>;
  set(key: string, value: string, options?: { EX?: number }): Promise<unknown>;
  del(key: string): Promise<unknown>;
  keys(pattern: string): Promise<string[]>;
}

/** The Redis-backed short-term session memory. */
export function createRedisSessionStore(client: RedisLikeClient): SessionStore {
  return {
    async get(key) {
      return client.get(key);
    },
    async set(key, value, options) {
      await client.set(key, value, options);
    },
    async del(key) {
      await client.del(key);
    },
    async keys(pattern) {
      return client.keys(pattern);
    },
  };
}

// ── Embeddings ────────────────────────────────────────────────────────────────

/** The embedding model used for the long-term memory (768 dimensions). */
export const DEFAULT_EMBEDDING_MODEL = "text-embedding-004";

/**
 * The Gemini embedding provider.
 *
 * The provider keys are read lazily so the module can be imported without a
 * configured key; the key is only needed when a text is embedded.
 */
export function createGeminiEmbeddingProvider(
  modelName: string = DEFAULT_EMBEDDING_MODEL,
): EmbeddingProvider {
  return {
    async embed(text: string): Promise<number[]> {
      const { getGeminiKeys } = await import("@/lib/provider-keys");
      const keys = getGeminiKeys();
      if (keys.length === 0) {
        throw new Error("No Gemini API key is configured");
      }
      const { GoogleGenerativeAI } = await import("@google/generative-ai");
      const model = new GoogleGenerativeAI(keys[0]).getGenerativeModel({
        model: modelName,
      });
      const result = await model.embedContent(text);
      const values = result?.embedding?.values;
      if (!values || values.length === 0) {
        throw new Error("The embedding provider returned no values");
      }
      return values;
    },
  };
}

// ── Memory store ──────────────────────────────────────────────────────────────

interface MemoryRow {
  id: string;
  workspace_id: string;
  startup_id: string | null;
  content: string;
  embedding: number[] | null;
  memory_type: string;
  source_pack_id: string | null;
  priority: string;
  tags: string[] | null;
  expires_at: string | null;
  created_at: string;
}

function rowToMemoryPoint(row: MemoryRow): MemoryPoint {
  return {
    id: row.id,
    workspaceId: row.workspace_id,
    content: row.content,
    embedding: row.embedding ?? [],
    metadata: {
      type: row.memory_type as MemoryPoint["metadata"]["type"],
      sourcePackId: row.source_pack_id ?? undefined,
      startupId: row.startup_id ?? undefined,
      priority: (row.priority ?? "medium") as MemoryPoint["metadata"]["priority"],
      tags: row.tags ?? [],
    },
    createdAt: new Date(row.created_at),
    expiresAt: row.expires_at ? new Date(row.expires_at) : undefined,
  };
}

/**
 * The Supabase-backed long-term memory.
 *
 * Searches go through the `match_continuity_memory` function, which runs with
 * the caller's rights so row level security keeps applying. The other
 * statements run with the service role, so every write is scoped to one
 * workspace explicitly.
 */
export function createSupabaseMemoryStore(client: SupabaseClient): MemoryStore {
  return {
    async insert(point: MemoryPoint): Promise<void> {
      const { error } = await client.from("continuity_memory").insert({
        id: point.id,
        workspace_id: point.workspaceId,
        startup_id: point.metadata.startupId ?? null,
        content: point.content,
        embedding: point.embedding,
        memory_type: point.metadata.type,
        source_pack_id: point.metadata.sourcePackId ?? null,
        priority: point.metadata.priority,
        tags: point.metadata.tags,
        expires_at: point.expiresAt ? point.expiresAt.toISOString() : null,
        created_at: point.createdAt.toISOString(),
      });
      if (error) throw new Error(`Failed to store the memory: ${error.message}`);
    },
    async search(
      workspaceId: string,
      embedding: number[],
      limit: number,
    ): Promise<MemoryPoint[]> {
      const { data, error } = await client.rpc("match_continuity_memory", {
        p_workspace_id: workspaceId,
        p_query_embedding: embedding,
        p_match_count: limit,
      });
      if (error) {
        throw new Error(`The memory search failed: ${error.message}`);
      }
      return ((data ?? []) as unknown as MemoryRow[]).map(rowToMemoryPoint);
    },
    async softDelete(
      workspaceId: string,
      filter: ForgetFilter,
      deletedAt: Date,
    ): Promise<number> {
      let query = client
        .from("continuity_memory")
        .update({ deleted_at: deletedAt.toISOString() })
        .eq("workspace_id", workspaceId)
        .is("deleted_at", null);
      if (filter.startupId !== undefined) {
        query = query.eq("startup_id", filter.startupId);
      }
      if (filter.tags !== undefined && filter.tags.length > 0) {
        query = query.contains("tags", filter.tags);
      }
      if (filter.before !== undefined) {
        query = query.lt("created_at", filter.before.toISOString());
      }
      const { data, error } = await query.select("id");
      if (error) {
        throw new Error(`The memory deletion failed: ${error.message}`);
      }
      return ((data ?? []) as unknown as { id: string }[]).length;
    },
    async countActive(workspaceId: string): Promise<number> {
      const { count, error } = await client
        .from("continuity_memory")
        .select("id", { count: "exact", head: true })
        .eq("workspace_id", workspaceId)
        .is("deleted_at", null);
      if (error) {
        throw new Error(`The memory count failed: ${error.message}`);
      }
      return count ?? 0;
    },
    async hardDelete(deletedBefore: Date): Promise<number> {
      const { data, error } = await client
        .from("continuity_memory")
        .delete()
        .not("deleted_at", "is", null)
        .lt("deleted_at", deletedBefore.toISOString())
        .select("id");
      if (error) {
        throw new Error(`The hard delete failed: ${error.message}`);
      }
      return ((data ?? []) as unknown as { id: string }[]).length;
    },
  };
}

// ── Wiring ────────────────────────────────────────────────────────────────────

export interface ServerContinuityLayerOptions {
  sessionStore?: SessionStore;
  memoryStore?: MemoryStore;
  embeddings?: EmbeddingProvider;
  audit?: ContinuityAuditSink;
  actorId?: string;
  now?: () => Date;
  idFactory?: () => string;
  sessionTtlSeconds?: number;
}

/**
 * Builds the continuity layer with the Supabase implementations.
 *
 * The session store is not provided by default because the repository ships no
 * Redis client: the caller injects one.
 */
export function createServerContinuityLayer(
  client: SupabaseClient,
  options: ServerContinuityLayerOptions = {},
): ContinuityLayer {
  const layerOptions: ContinuityLayerOptions = {
    sessionStore: options.sessionStore ?? createInProcessSessionStore(),
    memoryStore: options.memoryStore ?? createSupabaseMemoryStore(client),
    embeddings: options.embeddings ?? createGeminiEmbeddingProvider(),
    ...(options.audit ? { audit: options.audit } : {}),
    ...(options.actorId ? { actorId: options.actorId } : {}),
    ...(options.now ? { now: options.now } : {}),
    ...(options.idFactory ? { idFactory: options.idFactory } : {}),
    ...(options.sessionTtlSeconds !== undefined
      ? { sessionTtlSeconds: options.sessionTtlSeconds }
      : {}),
  };
  return new ContinuityLayer(layerOptions);
}

/**
 * Reads the continuity points a new session resumes with (Req 5.2).
 *
 * The rows are the most recent ones of the workspace; the ranking happens in
 * the pure selector, so the adapter stays a plain read. Row level security
 * keeps the tenant boundary when the user-scoped client is passed in.
 */
export function createSupabaseSessionContextLoader(
  client: SupabaseClient,
  limit: number = MAX_SESSION_CONTEXT_POINTS
): SessionContextLoader {
  const maxPoints = Math.max(1, Math.trunc(limit) || MAX_SESSION_CONTEXT_POINTS);

  return async (workspaceId, intent) => {
    // The workspace is the tenant boundary of the continuity layer, so a
    // missing workspace is never widened into "everything": the load stops.
    if (!workspaceId || !workspaceId.trim()) return [];

    const { data, error } = await client
      .from("continuity_memory")
      .select("id, content, memory_type, priority, created_at")
      .eq("workspace_id", workspaceId)
      .is("deleted_at", null)
      .order("created_at", { ascending: false })
      .limit(Math.max(maxPoints, CONTEXT_CANDIDATE_WINDOW));

    if (error || !data) {
      return [];
    }

    const rows: SessionContextRow[] = (
      data as Array<{
        id: string;
        content: string;
        memory_type: string;
        priority: string;
        created_at: string;
      }>
    ).map((row) => ({
      id: String(row.id),
      content: String(row.content),
      memoryType: String(row.memory_type),
      priority: String(row.priority),
      createdAt: new Date(String(row.created_at)),
    }));

    return toContextPoints(selectSessionContextRows(rows, intent, maxPoints));
  };
}

/** A process-local session store, used until a Redis client is wired in. */
export function createInProcessSessionStore(): SessionStore {
  const values = new Map<string, { value: string; expiresAt?: number }>();
  return {
    async get(key) {
      const entry = values.get(key);
      if (!entry) return null;
      if (entry.expiresAt !== undefined && entry.expiresAt <= Date.now()) {
        values.delete(key);
        return null;
      }
      return entry.value;
    },
    async set(key, value, setOptions) {
      const expiresAt =
        setOptions?.EX !== undefined ? Date.now() + setOptions.EX * 1000 : undefined;
      values.set(key, { value, ...(expiresAt !== undefined ? { expiresAt } : {}) });
      return "OK";
    },
    async del(key) {
      return values.delete(key) ? 1 : 0;
    },
    async keys(pattern) {
      const prefix = pattern.endsWith("*") ? pattern.slice(0, -1) : pattern;
      return [...values.keys()].filter((key) => key.startsWith(prefix));
    },
  };
}
