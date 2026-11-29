// The Right to Erasure endpoint.
//
// Erasing a tenant is irreversible, so the authorisation is an explicit allow
// list of roles. A role the platform does not know (the database also carries
// `manager`) can never win a comparison against an undefined rank.

import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

vi.mock("@/lib/supabase/server", () => ({
  createServerSupabaseClient: vi.fn(),
  createServiceRoleClient: vi.fn(),
}));

vi.mock("@/lib/compliance/compliance-server", () => ({
  createErasureStore: vi.fn(),
}));

vi.mock("@/lib/compliance/tenant-tables", () => ({
  erasureManagedTables: vi.fn(() => []),
}));

vi.mock("@/lib/workspace/audit-writer", () => ({
  AUDIT_ACTION_TYPES: { DATA_ERASURE_REQUESTED: "data.erasure_requested" },
}));

import {
  createServerSupabaseClient,
  createServiceRoleClient,
} from "@/lib/supabase/server";
import { createErasureStore } from "@/lib/compliance/compliance-server";

import {
  GET as erasureGET,
  POST as erasurePOST,
} from "@/app/api/workspace/[id]/erasure/route";

const mockedUserClient = vi.mocked(createServerSupabaseClient);
const mockedService = vi.mocked(createServiceRoleClient);
const mockedStore = vi.mocked(createErasureStore);

function userClientWithRole(role: string | null, userId = "user-1") {
  const query = {
    select: vi.fn(() => query),
    eq: vi.fn(() => query),
    maybeSingle: vi.fn(async () => ({ data: role ? { role } : null })),
  };
  return {
    auth: {
      getUser: vi.fn(async () => ({
        data: { user: { id: userId, email: "owner@example.com" } },
      })),
    },
    from: vi.fn(() => query),
  } as never;
}

function serviceClientWithRequest(data: Record<string, unknown> | null = null) {
  const query = {
    select: vi.fn(() => query),
    eq: vi.fn(() => query),
    in: vi.fn(() => query),
    order: vi.fn(() => query),
    limit: vi.fn(() => query),
    maybeSingle: vi.fn(async () => ({ data, error: null })),
    insert: vi.fn(async () => ({ error: null })),
  };
  return { from: vi.fn(() => query) } as never;
}

function request(): Request {
  return new Request("http://localhost/api/workspace/ws-1/erasure", {
    method: "POST",
  });
}

const params = Promise.resolve({ id: "ws-1" });

describe("the erasure endpoint only accepts an owner", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockedService.mockReturnValue(serviceClientWithRequest());
    mockedStore.mockReturnValue({
      insert: vi.fn(async () => {}),
      softDeleteWorkspace: vi.fn(async () => []),
      markSoftDeleted: vi.fn(async () => {}),
      enqueue: vi.fn(async () => {}),
    } as never);
  });

  it("rejects an unauthenticated caller", async () => {
    mockedUserClient.mockReturnValue({
      auth: { getUser: vi.fn(async () => ({ data: { user: null } })) },
    } as never);
    const res = await erasurePOST(request(), { params });
    expect(res.status).toBe(401);
  });

  for (const role of ["admin", "manager", "member", "viewer", "unknown-role"]) {
    it(`rejects a ${role}`, async () => {
      mockedUserClient.mockReturnValue(userClientWithRole(role));
      const res = await erasurePOST(request(), { params });
      expect(res.status).toBe(403);
      await expect(res.json()).resolves.toEqual({
        error: "Insufficient permissions",
      });
    });
  }

  it("rejects a caller who is not a member at all", async () => {
    mockedUserClient.mockReturnValue(userClientWithRole(null));
    const res = await erasurePOST(request(), { params });
    expect(res.status).toBe(403);
  });

  it("accepts an owner and stages the erasure", async () => {
    mockedUserClient.mockReturnValue(userClientWithRole("owner"));
    const res = await erasurePOST(request(), { params });
    expect(res.status).toBe(202);
    await expect(res.json()).resolves.toMatchObject({
      ok: true,
      status: "soft_deleted",
    });
  });

  it("returns the existing open request instead of duplicating deletion work", async () => {
    mockedUserClient.mockReturnValue(userClientWithRole("owner"));
    mockedService.mockReturnValue(serviceClientWithRequest({
      id: "request-1",
      status: "soft_deleted",
      requested_at: "2026-11-01T00:00:00.000Z",
      soft_deleted_at: "2026-11-01T00:00:00.000Z",
      hard_delete_due_at: "2026-12-01T00:00:00.000Z",
      deleted_tables: ["startups"],
    }));

    const res = await erasurePOST(request(), { params });
    expect(res.status).toBe(202);
    await expect(res.json()).resolves.toMatchObject({
      ok: true,
      duplicate: true,
      request_id: "request-1",
      status: "soft_deleted",
    });
    const store = mockedStore.mock.results[0]?.value;
    expect(store.insert).not.toHaveBeenCalled();
    expect(store.softDeleteWorkspace).not.toHaveBeenCalled();
  });

  it("does not leak the reason of a failure", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    mockedUserClient.mockReturnValue(userClientWithRole("owner"));
    mockedStore.mockReturnValue({
      insert: vi.fn(async () => {
        throw new Error("erasure row 7 could not be written");
      }),
    } as never);
    const res = await erasurePOST(request(), { params });
    expect(res.status).toBe(500);
    await expect(res.json()).resolves.toEqual({ error: "Internal error" });
    logged.mockRestore();
  });
});

describe("the erasure request list is private to the workspace owner", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("rejects an unauthenticated caller", async () => {
    mockedUserClient.mockReturnValue({
      auth: { getUser: vi.fn(async () => ({ data: { user: null } })) },
    } as never);
    const res = await erasureGET(request(), { params });
    expect(res.status).toBe(401);
  });

  it("rejects a caller who is not a member", async () => {
    mockedUserClient.mockReturnValue(userClientWithRole(null));
    const res = await erasureGET(request(), { params });
    expect(res.status).toBe(403);
  });

  it("rejects a non-owner member", async () => {
    mockedUserClient.mockReturnValue(userClientWithRole("admin"));
    const res = await erasureGET(request(), { params });
    expect(res.status).toBe(403);
  });
});
