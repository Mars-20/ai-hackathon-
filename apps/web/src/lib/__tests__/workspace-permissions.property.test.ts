import * as fc from "fast-check";
import { describe, expect, test } from "vitest";

import {
  ALL_AUDIT_ACTION_TYPES,
  AUDIT_ACTION_TYPES,
  AuditWriter,
  type AuditRecord,
  type AuditTrailStore,
} from "@/lib/workspace/audit-writer";
import {
  ALL_WORKSPACE_ACTIONS,
  ALL_WORKSPACE_ROLES,
  InMemoryPermissionCache,
  PERMISSION_MATRIX,
  WorkspaceManager,
  checkPermissionSync,
  isWorkspaceRole,
  permissionCacheKey,
  type WorkspaceAction,
  type WorkspaceRole,
} from "@/lib/workspace/workspace-manager";

const FC_SEED = process.env.FC_SEED ? Number(process.env.FC_SEED) : undefined;

// ── Fakes ─────────────────────────────────────────────────────────────────────

class MemoryAuditStore implements AuditTrailStore {
  readonly rows: AuditRecord[] = [];

  async insert(record: AuditRecord): Promise<{ id: string }> {
    this.rows.push(record);
    return { id: record.id };
  }

  async list(query: {
    workspaceId: string;
    actorId?: string;
    actionType?: string;
    from?: Date;
    to?: Date;
  }): Promise<AuditRecord[]> {
    return this.rows.filter((row) => {
      if (row.workspaceId !== query.workspaceId) return false;
      if (query.actorId && row.actorId !== query.actorId) return false;
      if (query.actionType && row.actionType !== query.actionType) return false;
      if (query.from && row.createdAt.getTime() < query.from.getTime()) {
        return false;
      }
      if (query.to && row.createdAt.getTime() > query.to.getTime()) return false;
      return true;
    });
  }
}

interface FakeRoleResolver {
  roles: Map<string, string>;
  calls: number;
}

function fakeRoleResolver(roles: Record<string, string>): FakeRoleResolver {
  return {
    roles: new Map(Object.entries(roles)),
    calls: 0,
  };
}

// ── Property 5 - the permission matrix is deny-by-default ─────────────────────

describe("Property 5 - the permission matrix is deny-by-default", () => {
  test(
    "every (role, action) pair answers exactly like the matrix",
    () => {
      fc.assert(
        fc.property(
          fc.constantFrom(...ALL_WORKSPACE_ROLES),
          fc.constantFrom(...ALL_WORKSPACE_ACTIONS),
          (role, action) =>
            checkPermissionSync(role, action) ===
            PERMISSION_MATRIX[role].includes(action),
        ),
        { numRuns: 500, seed: FC_SEED },
      );
    },
    60_000,
  );

  test(
    "an action that is not listed for the role is always denied",
    () => {
      fc.assert(
        fc.property(
          fc.constantFrom(...ALL_WORKSPACE_ROLES),
          fc.constantFrom(...ALL_WORKSPACE_ACTIONS),
          (role, action) => {
            if (PERMISSION_MATRIX[role].includes(action)) return true;
            return checkPermissionSync(role, action) === false;
          },
        ),
        { numRuns: 500, seed: FC_SEED },
      );
    },
    60_000,
  );

  test(
    "an unknown role or an unknown action is always denied",
    () => {
      fc.assert(
        fc.property(
          fc.string({ minLength: 0, maxLength: 24 }),
          fc.string({ minLength: 0, maxLength: 24 }),
          (role, action) => {
            const known = isWorkspaceRole(role);
            if (known) {
              return checkPermissionSync(role, action) === false;
            }
            return checkPermissionSync(role, action) === false;
          },
        ),
        { numRuns: 500, seed: FC_SEED },
      );
    },
    60_000,
  );
});

// ── Property 6 - every defined activity type is recorded ──────────────────────

describe("Property 6 - every defined activity type is recorded", () => {
  test(
    "the event is stored with its actor and a millisecond timestamp",
    async () => {
      await fc.assert(
        fc.asyncProperty(
          fc.constantFrom(...ALL_AUDIT_ACTION_TYPES),
          fc.uuid(),
          fc.uuid(),
          fc.integer({ min: 0, max: 1_900_000_000_000 }),
          async (actionType, workspaceId, actorId, epochMs) => {
            const store = new MemoryAuditStore();
            const writer = new AuditWriter({
              store,
              now: () => new Date(epochMs),
            });

            const record = await writer.writeAuditEvent({
              workspaceId,
              actorId,
              actionType,
            });

            expect(record.actionType).toBe(actionType);
            expect(record.actorId).toBe(actorId);
            expect(record.workspaceId).toBe(workspaceId);
            // Millisecond precision: the exact millisecond survives.
            expect(record.createdAt.getTime()).toBe(epochMs);
            expect(record.createdAt.toISOString()).toMatch(/\.\d{3}Z$/);

            const rows = await writer.queryAuditTrail(workspaceId, {});
            expect(rows).toHaveLength(1);
            expect(rows[0].actorId).toBe(actorId);
            expect(rows[0].actionType).toBe(actionType);
            expect(rows[0].createdAt.getTime()).toBe(epochMs);
          },
        ),
        { numRuns: 200, seed: FC_SEED },
      );
    },
    60_000,
  );

  test("every defined action type is unique and non empty", () => {
    const seen = new Set<string>();
    for (const actionType of ALL_AUDIT_ACTION_TYPES) {
      expect(actionType.length).toBeGreaterThan(0);
      expect(seen.has(actionType)).toBe(false);
      seen.add(actionType);
    }
    expect(seen.size).toBe(ALL_AUDIT_ACTION_TYPES.length);
  });
});

// ── Matrix shape ──────────────────────────────────────────────────────────────

describe("the permission matrix", () => {
  test("every role of the matrix is a known role", () => {
    for (const role of ALL_WORKSPACE_ROLES) {
      expect(isWorkspaceRole(role)).toBe(true);
      expect(PERMISSION_MATRIX[role]).toBeDefined();
    }
  });

  test("the matrix never lists an action that does not exist", () => {
    for (const role of ALL_WORKSPACE_ROLES) {
      for (const action of PERMISSION_MATRIX[role]) {
        expect(ALL_WORKSPACE_ACTIONS).toContain(action);
      }
    }
  });

  test("the matrix never lists the same action twice for a role", () => {
    for (const role of ALL_WORKSPACE_ROLES) {
      const actions = PERMISSION_MATRIX[role];
      expect(new Set(actions).size).toBe(actions.length);
    }
  });

  test("only the owner may delete the workspace", () => {
    const allowed = ALL_WORKSPACE_ROLES.filter((role) =>
      PERMISSION_MATRIX[role].includes("workspace:delete"),
    );
    expect(allowed).toEqual(["owner"]);
  });

  test("a viewer may never create a session or use a tool", () => {
    expect(PERMISSION_MATRIX.viewer).toEqual(["sessions:view", "reports:view"]);
  });
});

// ── The three layers of the permission check ──────────────────────────────────

describe("the permission check", () => {
  test("the role is cached and the cache is dropped on a role change", async () => {
    const resolver = fakeRoleResolver({ "ws-1:user-1": "viewer" });
    const cache = new InMemoryPermissionCache();
    const manager = new WorkspaceManager({
      roleResolver: {
        async resolveRole(userId, workspaceId) {
          resolver.calls += 1;
          return resolver.roles.get(`${workspaceId}:${userId}`) ?? null;
        },
      },
      cache,
    });

    expect(await manager.checkPermission("user-1", "ws-1", "sessions:view")).toBe(
      true,
    );
    expect(await manager.checkPermission("user-1", "ws-1", "sessions:view")).toBe(
      true,
    );
    // The second call was answered by the cache.
    expect(resolver.calls).toBe(1);

    // The role changes: the cache must be dropped immediately.
    resolver.roles.set("ws-1:user-1", "member");
    await manager.invalidateRoleCache("user-1", "ws-1");
    expect(await manager.checkPermission("user-1", "ws-1", "sessions:view")).toBe(
      true,
    );
    expect(resolver.calls).toBe(2);
    expect(
      await manager.checkPermission("user-1", "ws-1", "sessions:create"),
    ).toBe(true);
  });

  test("a user without a role is denied every action", async () => {
    const manager = new WorkspaceManager({
      roleResolver: { async resolveRole() { return null; } },
    });
    expect(await manager.checkPermission("ghost", "ws-1", "sessions:view")).toBe(
      false,
    );
  });

  test("the cache key is scoped to the workspace and the user", () => {
    expect(permissionCacheKey("ws-1", "user-1")).toBe("perm:ws-1:user-1");
  });
});

// ── The audit trail ───────────────────────────────────────────────────────────

describe("the audit trail", () => {
  test("the trail filters by actor, by type and by date", async () => {
    const store = new MemoryAuditStore();
    const base = new Date("2026-10-01T00:00:00.000Z");
    const writer = new AuditWriter({ store, now: () => base });

    await writer.writeAuditEvent({
      workspaceId: "ws-1",
      actorId: "user-1",
      actionType: AUDIT_ACTION_TYPES.ENTITY_CREATED,
    });
    await writer.writeAuditEvent({
      workspaceId: "ws-1",
      actorId: "user-2",
      actionType: AUDIT_ACTION_TYPES.TOOL_INVOKED,
    });
    await writer.writeAuditEvent({
      workspaceId: "ws-2",
      actorId: "user-1",
      actionType: AUDIT_ACTION_TYPES.ENTITY_CREATED,
    });

    const byActor = await writer.queryAuditTrail("ws-1", { actorId: "user-1" });
    expect(byActor).toHaveLength(1);
    expect(byActor[0].actorId).toBe("user-1");

    const byType = await writer.queryAuditTrail("ws-1", {
      actionType: AUDIT_ACTION_TYPES.TOOL_INVOKED,
    });
    expect(byType).toHaveLength(1);
    expect(byType[0].actionType).toBe(AUDIT_ACTION_TYPES.TOOL_INVOKED);

    const byDate = await writer.queryAuditTrail("ws-1", {
      from: new Date(base.getTime() + 1000),
    });
    expect(byDate).toHaveLength(0);

    const limited = await writer.queryAuditTrail("ws-1", { limit: 1 });
    expect(limited).toHaveLength(1);
  });

  test("the export writes CSV and JSON of the filtered trail", async () => {
    const store = new MemoryAuditStore();
    const writer = new AuditWriter({
      store,
      now: () => new Date("2026-10-20T08:30:00.500Z"),
    });
    await writer.writeAuditEvent({
      workspaceId: "ws-1",
      actorId: "user-1",
      actionType: AUDIT_ACTION_TYPES.HERMAS_DECISION,
      entityType: "startup",
      entityId: "entity-1",
      payload: { decision: "proceed" },
    });

    const csv = await writer.exportAuditTrail("ws-1", {}, "csv");
    expect(csv.split("\n")[0]).toContain("action_type");
    expect(csv).toContain("hermas:decision");
    expect(csv).toContain("user-1");

    const json = await writer.exportAuditTrail("ws-1", {}, "json");
    const parsed = JSON.parse(json) as (Omit<AuditRecord, "createdAt"> & {
      createdAt: string;
    })[];
    expect(parsed).toHaveLength(1);
    expect(parsed[0].actionType).toBe(AUDIT_ACTION_TYPES.HERMAS_DECISION);
    expect(parsed[0].createdAt).toBe("2026-10-20T08:30:00.500Z");
  });
});
