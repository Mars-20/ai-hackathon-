import * as fc from "fast-check";
import { describe, expect, test } from "vitest";

import {
  AUDIT_ACTION_TYPES,
  type AuditEvent,
} from "@/lib/workspace/audit-writer";
import {
  ContinuityLayer,
  cosineSimilarity,
  hardDeleteExpiredEmbeddings,
  matchesForgetFilter,
  sessionMemoryKey,
  sessionMemoryPattern,
  MAX_SESSION_CONTEXT_POINTS,
  SESSION_MEMORY_TTL_SECONDS,
  type ContinuityAuditSink,
  type EmbeddingProvider,
  type ForgetFilter,
  type MemoryPoint,
  type MemoryStore,
  type SessionStore,
} from "@/lib/continuity/continuity-layer";

const FC_SEED = process.env.FC_SEED ? Number(process.env.FC_SEED) : undefined;

// ── Fakes ─────────────────────────────────────────────────────────────────────

const EMBEDDING_SIZE = 32;

class FakeEmbeddingProvider implements EmbeddingProvider {
  async embed(text: string): Promise<number[]> {
    const vector = new Array<number>(EMBEDDING_SIZE).fill(0);
    for (const char of text.toLowerCase()) {
      vector[char.charCodeAt(0) % EMBEDDING_SIZE] += 1;
    }
    return vector;
  }
}

interface StoredPoint extends MemoryPoint {
  deletedAt?: Date;
}

class FakeMemoryStore implements MemoryStore {
  points: StoredPoint[] = [];

  async insert(point: MemoryPoint): Promise<void> {
    this.points.push({ ...point });
  }

  async search(
    workspaceId: string,
    embedding: number[],
    limit: number,
  ): Promise<MemoryPoint[]> {
    return this.points
      .filter((point) => point.workspaceId === workspaceId && !point.deletedAt)
      .map((point) => ({
        point,
        score: cosineSimilarity(embedding, point.embedding),
      }))
      .sort((left, right) => right.score - left.score)
      .slice(0, limit)
      .map((entry) => entry.point);
  }

  async softDelete(
    workspaceId: string,
    filter: ForgetFilter,
    deletedAt: Date,
  ): Promise<number> {
    let deleted = 0;
    for (const point of this.points) {
      if (point.workspaceId !== workspaceId) continue;
      if (point.deletedAt) continue;
      if (!matchesForgetFilter(point, filter)) continue;
      point.deletedAt = deletedAt;
      deleted += 1;
    }
    return deleted;
  }

  async countActive(workspaceId: string): Promise<number> {
    return this.points.filter(
      (point) => point.workspaceId === workspaceId && !point.deletedAt,
    ).length;
  }

  async hardDelete(deletedBefore: Date): Promise<number> {
    const before = this.points.length;
    this.points = this.points.filter(
      (point) => !point.deletedAt || point.deletedAt >= deletedBefore,
    );
    return before - this.points.length;
  }
}

class FakeSessionStore implements SessionStore {
  readonly values = new Map<string, string>();
  readonly ttls = new Map<string, number>();

  async get(key: string): Promise<string | null> {
    return this.values.get(key) ?? null;
  }

  async set(
    key: string,
    value: string,
    options?: { EX?: number },
  ): Promise<unknown> {
    this.values.set(key, value);
    if (options?.EX !== undefined) this.ttls.set(key, options.EX);
    return "OK";
  }

  async del(key: string): Promise<unknown> {
    this.values.delete(key);
    this.ttls.delete(key);
    return 1;
  }

  async keys(pattern: string): Promise<string[]> {
    const prefix = pattern.endsWith("*") ? pattern.slice(0, -1) : pattern;
    return [...this.values.keys()].filter((key) => key.startsWith(prefix));
  }
}

class FakeAuditSink implements ContinuityAuditSink {
  readonly events: AuditEvent[] = [];

  async writeAuditEvent(event: AuditEvent): Promise<unknown> {
    this.events.push(event);
    return { id: `audit-${this.events.length}` };
  }
}

interface World {
  layer: ContinuityLayer;
  memory: FakeMemoryStore;
  sessions: FakeSessionStore;
  audit: FakeAuditSink;
}

function buildWorld(): World {
  const memory = new FakeMemoryStore();
  const sessions = new FakeSessionStore();
  const audit = new FakeAuditSink();
  const layer = new ContinuityLayer({
    sessionStore: sessions,
    memoryStore: memory,
    embeddings: new FakeEmbeddingProvider(),
    audit,
    actorId: "user-1",
    now: () => new Date("2026-10-20T08:30:00.000Z"),
    idFactory: (() => {
      let counter = 0;
      return () => {
        counter += 1;
        return `mem-${counter}`;
      };
    })(),
  });
  return { layer, memory, sessions, audit };
}

// ── Arbitraries ──────────────────────────────────────────────────────────────

const WORDS = "abcdefghijklmnopqrstuvwxyz ".split("");

const textArbitrary = fc
  .array(fc.constantFrom(...WORDS), { minLength: 1, maxLength: 48 })
  .map((chars) => chars.join(""));

const tagArbitrary = fc
  .array(fc.constantFrom(...WORDS.slice(0, 26)), {
    minLength: 1,
    maxLength: 4,
  })
  .map((chars) => chars.join(""));

// ── Property 11 - continuity round trip ───────────────────────────────────────

describe("Property 11 - continuity round trip", () => {
  test(
    "a stored point is retrieved with the same content",
    async () => {
      await fc.assert(
        fc.asyncProperty(textArbitrary, fc.uuid(), async (content, workspaceId) => {
          const world = buildWorld();
          await world.layer.workspaceMemory.store(workspaceId, content, {
            type: "decision",
            priority: "medium",
            tags: ["seed"],
          });

          const points = await world.layer.workspaceMemory.retrieve(
            workspaceId,
            content,
            MAX_SESSION_CONTEXT_POINTS,
          );

          expect(points.length).toBeGreaterThan(0);
          expect(points[0].content).toBe(content);
          expect(points[0].workspaceId).toBe(workspaceId);
        }),
        { numRuns: 200, seed: FC_SEED },
      );
    },
    60_000,
  );

  test(
    "loadSessionContext never returns more than min(10, N) points",
    async () => {
      await fc.assert(
        fc.asyncProperty(
          fc.integer({ min: 0, max: 15 }),
          fc.uuid(),
          async (count, workspaceId) => {
            const world = buildWorld();
            for (let index = 0; index < count; index += 1) {
              await world.layer.workspaceMemory.store(
                workspaceId,
                `point number ${index}`,
                { type: "context", priority: "medium", tags: ["seed"] },
              );
            }

            const context = await world.layer.loadSessionContext(
              workspaceId,
              "resume the work",
            );

            expect(context.length).toBeLessThanOrEqual(
              Math.min(MAX_SESSION_CONTEXT_POINTS, count),
            );
            expect(context.length).toBe(
              Math.min(MAX_SESSION_CONTEXT_POINTS, count),
            );
          },
        ),
        { numRuns: 200, seed: FC_SEED },
      );
    },
    60_000,
  );
});

// ── Property 12 - right to forget ────────────────────────────────────────────

describe("Property 12 - right to forget", () => {
  test(
    "a soft delete blocks the retrieval immediately and is audit logged",
    async () => {
      await fc.assert(
        fc.asyncProperty(
          textArbitrary,
          fc.uuid(),
          tagArbitrary,
          async (content, workspaceId, tag) => {
            const world = buildWorld();
            await world.layer.workspaceMemory.store(workspaceId, content, {
              type: "context",
              priority: "medium",
              tags: [tag],
            });

            await world.layer.workspaceMemory.forget(workspaceId, { tags: [tag] });

            const points = await world.layer.workspaceMemory.retrieve(
              workspaceId,
              content,
              MAX_SESSION_CONTEXT_POINTS,
            );
            expect(points).toHaveLength(0);
            expect(await world.layer.workspaceMemory.countPoints(workspaceId)).toBe(
              0,
            );

            const erasure = world.audit.events.find(
              (event) =>
                event.actionType ===
                AUDIT_ACTION_TYPES.DATA_ERASURE_REQUESTED,
            );
            expect(erasure).toBeDefined();
            expect(erasure?.workspaceId).toBe(workspaceId);
            expect(erasure?.entityType).toBe("continuity_memory");
            expect(erasure?.actorId).toBe("user-1");
          },
        ),
        { numRuns: 100, seed: FC_SEED },
      );
    },
    60_000,
  );
});

// ── Supporting behaviour ─────────────────────────────────────────────────────

describe("continuity layer - short term session memory", () => {
  test("uses the session key pattern and a TTL", async () => {
    const world = buildWorld();
    await world.layer.sessionMemory.set("session-1", "draft", { a: 1 });

    expect(world.sessions.values.has("session:session-1:draft")).toBe(true);
    expect(world.sessions.ttls.get("session:session-1:draft")).toBe(
      SESSION_MEMORY_TTL_SECONDS,
    );
    expect(sessionMemoryKey("session-1", "draft")).toBe(
      "session:session-1:draft",
    );
    expect(sessionMemoryPattern("session-1")).toBe("session:session-1:*");
  });

  test("reads a value back and clears only the session it was asked for", async () => {
    const world = buildWorld();
    await world.layer.sessionMemory.set("session-1", "draft", { a: 1 });
    await world.layer.sessionMemory.set("session-2", "draft", { b: 2 });

    expect(await world.layer.sessionMemory.get("session-1", "draft")).toEqual({
      a: 1,
    });

    await world.layer.sessionMemory.clear("session-1");

    expect(await world.layer.sessionMemory.get("session-1", "draft")).toBeNull();
    expect(await world.layer.sessionMemory.get("session-2", "draft")).toEqual({
      b: 2,
    });
  });
});

describe("continuity layer - hard delete", () => {
  test("removes only the rows whose soft delete is older than the grace period", async () => {
    const world = buildWorld();
    await world.layer.workspaceMemory.store("ws-1", "old memory", {
      type: "context",
      priority: "medium",
      tags: ["seed"],
    });
    await world.layer.workspaceMemory.store("ws-1", "new memory", {
      type: "context",
      priority: "medium",
      tags: ["seed"],
    });

    const now = new Date("2026-10-20T08:30:00.000Z");
    await world.layer.workspaceMemory.forget("ws-1", { tags: ["seed"] });

    // Both points were soft deleted at the same moment, so nothing is old
    // enough to be hard deleted yet.
    const deletedNow = await hardDeleteExpiredEmbeddings(world.memory, now);
    expect(deletedNow).toBe(0);
    expect(world.memory.points).toHaveLength(2);

    const deletedLater = await hardDeleteExpiredEmbeddings(
      world.memory,
      new Date(now.getTime() + 25 * 60 * 60 * 1000),
    );
    expect(deletedLater).toBe(2);
    expect(world.memory.points).toHaveLength(0);
  });
});
