import { describe, test, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

vi.mock("@/lib/supabase/server", () => ({
  createServerSupabaseClient: vi.fn(),
  createServiceRoleClient: vi.fn(),
}));

import {
  createServerSupabaseClient,
  createServiceRoleClient,
} from "@/lib/supabase/server";

import {
  POST as publishPOST,
  GET as publishGET,
  DELETE as publishDELETE,
} from "@/app/api/startups/[id]/publish/route";

const mockedClient = vi.mocked(createServerSupabaseClient);
const mockedService = vi.mocked(createServiceRoleClient);
type ServerClientMock = Awaited<ReturnType<typeof createServerSupabaseClient>>;
type ServiceClientMock = ReturnType<typeof createServiceRoleClient>;

describe("Startup Publish & Shareable Memo API", () => {
  const startupId = "33333333-3333-3333-3333-333333333333";
  const userId = "user_owner_1";

  beforeEach(() => {
    vi.clearAllMocks();
  });

  test("GET returns 401 when unauthenticated", async () => {
    mockedClient.mockResolvedValue({
      auth: { getUser: vi.fn().mockResolvedValue({ data: { user: null } }) },
    } as unknown as ServerClientMock);

    const req = new NextRequest(`http://localhost/api/startups/${startupId}/publish`);
    const res = await publishGET(req, { params: Promise.resolve({ id: startupId }) });
    expect(res.status).toBe(401);
  });

  test("GET returns 403 for non-owner non-member", async () => {
    mockedClient.mockResolvedValue({
      auth: { getUser: vi.fn().mockResolvedValue({ data: { user: { id: "intruder" } } }) },
    } as unknown as ServerClientMock);
    const fakeAdmin = {
      from: vi.fn((table: string) => {
        if (table === "startups") {
          return {
            select: vi.fn().mockReturnThis(),
            eq: vi.fn().mockReturnThis(),
            maybeSingle: vi.fn().mockResolvedValue({
              data: { id: startupId, owner_id: userId, workspace_id: "ws_1", public_id: "pub1", is_public: true, published_at: new Date().toISOString() },
              error: null,
            }),
          };
        }
        if (table === "workspace_members") {
          return {
            select: vi.fn().mockReturnThis(),
            eq: vi.fn().mockReturnThis(),
            maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
          };
        }
        return {};
      }),
    };
    mockedService.mockReturnValue(fakeAdmin as unknown as ServiceClientMock);

    const req = new NextRequest(`http://localhost/api/startups/${startupId}/publish`);
    const res = await publishGET(req, { params: Promise.resolve({ id: startupId }) });
    expect([403, 404]).toContain(res.status);
  });

  test("DELETE returns 403 for non-owner", async () => {
    mockedClient.mockResolvedValue({
      auth: { getUser: vi.fn().mockResolvedValue({ data: { user: { id: "intruder" } } }) },
    } as unknown as ServerClientMock);
    const fakeAdmin = {
      from: vi.fn((table: string) => {
        if (table === "startups") {
          return {
            select: vi.fn().mockReturnThis(),
            eq: vi.fn().mockReturnThis(),
            maybeSingle: vi.fn().mockResolvedValue({
              data: { id: startupId, owner_id: userId, workspace_id: "ws_1" },
              error: null,
            }),
            update: vi.fn().mockReturnThis(),
          };
        }
        if (table === "workspace_members") {
          return {
            select: vi.fn().mockReturnThis(),
            eq: vi.fn().mockReturnThis(),
            maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
          };
        }
        return { select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(), maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }), update: vi.fn().mockReturnThis() };
      }),
    };
    mockedService.mockReturnValue(fakeAdmin as unknown as ServiceClientMock);

    const req = new NextRequest(`http://localhost/api/startups/${startupId}/publish`, {
      method: "DELETE",
    });
    const res = await publishDELETE(req, { params: Promise.resolve({ id: startupId }) });
    expect([403, 404]).toContain(res.status);
  });

  test("POST publishes memo and generates public_id", async () => {
    mockedClient.mockResolvedValue({
      auth: { getUser: vi.fn().mockResolvedValue({ data: { user: { id: userId } } }) },
    } as unknown as ServerClientMock);

    const updatedPayload: { value?: Record<string, unknown> } = {};
    const fakeAdmin = {
      from: vi.fn(() => ({
        select: vi.fn().mockReturnThis(),
        eq: vi.fn().mockReturnThis(),
        maybeSingle: vi.fn().mockResolvedValue({
          data: { id: startupId, owner_id: userId, workspace_id: null, is_public: false, public_id: null },
          error: null,
        }),
        update: vi.fn().mockImplementation((p: Record<string, unknown>) => {
          updatedPayload.value = p;
          return { eq: vi.fn().mockResolvedValue({ error: null }) };
        }),
      })),
    };
    mockedService.mockReturnValue(fakeAdmin as unknown as ServiceClientMock);

    const req = new NextRequest(`http://localhost/api/startups/${startupId}/publish`, {
      method: "POST",
    });

    const res = await publishPOST(req, { params: Promise.resolve({ id: startupId }) });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.success).toBe(true);
    expect(body.is_public).toBe(true);
    expect(body.public_id).toBeDefined();
    expect(updatedPayload.value?.is_public).toBe(true);
    expect(updatedPayload.value?.public_id).toBeDefined();
  });

  test("DELETE revokes public access", async () => {
    mockedClient.mockResolvedValue({
      auth: { getUser: vi.fn().mockResolvedValue({ data: { user: { id: userId } } }) },
    } as unknown as ServerClientMock);

    let revoked = false;
    const fakeAdmin = {
      from: vi.fn(() => ({
        select: vi.fn().mockReturnThis(),
        eq: vi.fn().mockReturnThis(),
        maybeSingle: vi.fn().mockResolvedValue({
          data: { id: startupId, owner_id: userId, workspace_id: null, public_id: "pub1", is_public: true },
          error: null,
        }),
        update: vi.fn().mockImplementation((p: Record<string, unknown>) => {
          if (p.is_public === false) revoked = true;
          return { eq: vi.fn().mockResolvedValue({ error: null }) };
        }),
      })),
    };
    mockedService.mockReturnValue(fakeAdmin as unknown as ServiceClientMock);

    const req = new NextRequest(`http://localhost/api/startups/${startupId}/publish`, {
      method: "DELETE",
    });

    const res = await publishDELETE(req, { params: Promise.resolve({ id: startupId }) });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.is_public).toBe(false);
    expect(revoked).toBe(true);
  });
});
