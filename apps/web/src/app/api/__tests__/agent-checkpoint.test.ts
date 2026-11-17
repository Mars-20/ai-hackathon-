import { describe, it, expect, vi } from "vitest";
import { CheckpointService, type CheckpointRow } from "../../../../../../packages/context/checkpoint-service";

function makeDb(overrides: Partial<{
  upsertError: { message: string } | null;
  loadData: CheckpointRow[] | null;
  loadError: { message: string } | null;
  deleteError: { message: string } | null;
}> = {}) {
  const { upsertError = null, loadData = null, loadError = null, deleteError = null } = overrides;
  
  const eqChain2 = {
    order: (_col: string, _opts?: unknown) => ({
      limit: (_n: number) => Promise.resolve({ data: loadData, error: loadError }),
    }),
    eq: (_col: string, _val: string) => Promise.resolve({ error: deleteError }),
  };
  
  const eqChain1Select = {
    eq: (_col: string, _val: string) => eqChain2,
  };
  
  return {
    from: (_table: string) => ({
      upsert: (_row: unknown, _opts?: unknown) => Promise.resolve({ error: upsertError }),
      select: (_cols?: string) => ({
        eq: (_col: string, _val: string) => eqChain1Select,
      }),
      delete: () => ({
        eq: (_col: string, _val: string) => ({
          eq: (_col2: string, _val2: string) => Promise.resolve({ error: deleteError }),
        }),
      }),
    }),
  };
}

describe("CheckpointService", () => {
  it("save() upserts without throwing on success", async () => {
    const db = makeDb();
    const svc = new CheckpointService(db as never);
    await expect(
      svc.save("ws-1", "usr-1", "sess-1", "intake", { foo: "bar" })
    ).resolves.toBeUndefined();
  });

  it("save() swallows DB error and does not throw", async () => {
    const db = makeDb({ upsertError: { message: "db down" } });
    const svc = new CheckpointService(db as never);
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    await expect(svc.save("ws-1", "usr-1", "sess-1", "mapping", {})).resolves.toBeUndefined();
    expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining("CheckpointService"), "db down");
    warnSpy.mockRestore();
  });

  it("load() returns checkpoint row on success", async () => {
    const row = {
      id: "id-1",
      workspace_id: "ws-1",
      user_id: "usr-1",
      session_id: "sess-1",
      phase: "intake",
      phase_data: {},
      created_at: "2026-01-01T00:00:00Z",
      updated_at: "2026-01-01T00:00:00Z",
    };
    const db = makeDb({ loadData: [row] });
    const svc = new CheckpointService(db as never);
    const result = await svc.load("ws-1", "sess-1");
    expect(result?.phase).toBe("intake");
  });

  it("load() returns null when no rows", async () => {
    const db = makeDb({ loadData: [] });
    const svc = new CheckpointService(db as never);
    const result = await svc.load("ws-1", "sess-1");
    expect(result).toBeNull();
  });

  it("clear() calls delete without throwing", async () => {
    const db = makeDb();
    const svc = new CheckpointService(db as never);
    await expect(svc.clear("ws-1", "sess-1")).resolves.toBeUndefined();
  });
});
