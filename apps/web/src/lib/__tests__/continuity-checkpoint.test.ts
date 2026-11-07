import fs from "node:fs";
import path from "node:path";

import { describe, expect, test } from "vitest";

import {
  ContinuityLayer,
  hardDeleteExpiredEmbeddings,
  matchesForgetFilter,
  MAX_SESSION_CONTEXT_POINTS,
  HARD_DELETE_GRACE_MS,
  type ContinuityAuditSink,
  type EmbeddingProvider,
  type MemoryPoint,
  type MemoryStore,
} from "@/lib/continuity/continuity-layer";
import { AUDIT_ACTION_TYPES, type AuditEvent } from "@/lib/workspace/audit-writer";
import { CRON_SCHEDULES } from "@/lib/cron-schedules";

const ROUTE_PATH = path.resolve(
  process.cwd(),
  "src",
  "app",
  "api",
  "cron",
  "hard-delete-embeddings",
  "route.ts",
);

// ── Fakes ─────────────────────────────────────────────────────────────────────

class FakeEmbeddingProvider implements EmbeddingProvider {
  async embed(text: string): Promise<number[]> {
    const vector = new Array<number>(8).fill(0);
    for (const char of text) {
      vector[char.charCodeAt(0) % 8] += 1;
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
    _embedding: number[],
    limit: number,
  ): Promise<MemoryPoint[]> {
    return this.points
      .filter((point) => point.workspaceId === workspaceId && !point.deletedAt)
      .slice(0, limit);
  }

  async softDelete(
    workspaceId: string,
    filter: { startupId?: string; tags?: string[]; before?: Date },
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

class FakeAuditSink implements ContinuityAuditSink {
  readonly events: AuditEvent[] = [];

  async writeAuditEvent(event: AuditEvent): Promise<unknown> {
    this.events.push(event);
    return { id: `audit-${this.events.length}` };
  }
}

function buildLayer(): {
  layer: ContinuityLayer;
  memory: FakeMemoryStore;
  audit: FakeAuditSink;
} {
  const memory = new FakeMemoryStore();
  const audit = new FakeAuditSink();
  const layer = new ContinuityLayer({
    sessionStore: {
      get: async () => null,
      set: async () => "OK",
      del: async () => 1,
      keys: async () => [],
    },
    memoryStore: memory,
    embeddings: new FakeEmbeddingProvider(),
    audit,
    now: () => new Date("2026-10-20T08:30:00.000Z"),
  });
  return { layer, memory, audit };
}

// ── Checkpoint 5.6 ────────────────────────────────────────────────────────────

describe("continuity checkpoint", () => {
  test("loadSessionContext returns at most ten points", async () => {
    const { layer } = buildLayer();
    for (let index = 0; index < 25; index += 1) {
      await layer.workspaceMemory.store("ws-1", `point ${index}`, {
        type: "context",
        priority: "medium",
        tags: ["seed"],
      });
    }

    const context = await layer.loadSessionContext("ws-1", "resume the work");

    expect(context).toHaveLength(MAX_SESSION_CONTEXT_POINTS);
    expect(MAX_SESSION_CONTEXT_POINTS).toBe(10);
  });

  test("a soft delete prevents the retrieval immediately", async () => {
    const { layer } = buildLayer();
    await layer.workspaceMemory.store("ws-1", "secret plan", {
      type: "context",
      priority: "medium",
      tags: ["secret"],
    });

    expect(
      (await layer.workspaceMemory.retrieve("ws-1", "secret plan")).length,
    ).toBe(1);

    await layer.workspaceMemory.forget("ws-1", { tags: ["secret"] });

    expect(
      (await layer.workspaceMemory.retrieve("ws-1", "secret plan")).length,
    ).toBe(0);
    expect(await layer.workspaceMemory.countPoints("ws-1")).toBe(0);
  });

  test("the erasure is written to the audit trail", async () => {
    const { layer, audit } = buildLayer();
    await layer.workspaceMemory.store("ws-1", "secret plan", {
      type: "context",
      priority: "medium",
      tags: ["secret"],
    });

    await layer.workspaceMemory.forget("ws-1", { tags: ["secret"] });

    expect(audit.events).toHaveLength(1);
    expect(audit.events[0].actionType).toBe(
      AUDIT_ACTION_TYPES.DATA_ERASURE_REQUESTED,
    );
    expect(audit.events[0].entityType).toBe("continuity_memory");
  });

  test("the hard delete only removes the rows past the grace period", async () => {
    const { layer, memory } = buildLayer();
    await layer.workspaceMemory.store("ws-1", "secret plan", {
      type: "context",
      priority: "medium",
      tags: ["secret"],
    });
    await layer.workspaceMemory.forget("ws-1", { tags: ["secret"] });

    const deleted = await hardDeleteExpiredEmbeddings(
      memory,
      new Date("2026-10-20T08:30:00.000Z"),
    );

    expect(deleted).toBe(0);
    expect(memory.points).toHaveLength(1);
  });

  test("the hard delete cron route is registered and delegates the cleanup", () => {
    const source = fs.readFileSync(ROUTE_PATH, "utf8");

    expect(source).toContain("export async function GET(");
    expect(source).toContain("hardDeleteExpiredEmbeddings");
    expect(source).toContain("CRON_SECRET");
    expect(source).toContain("HARD_DELETE_GRACE_MS");
    // The grace period is 24 hours.
    expect(HARD_DELETE_GRACE_MS).toBe(24 * 60 * 60 * 1000);
    expect(CRON_SCHEDULES.hardDeleteEmbeddings).toBe("0 3 * * *");
  });
});
