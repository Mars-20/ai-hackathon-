import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/server", () => ({
  createServiceRoleClient: vi.fn(),
}));

import { createServiceRoleClient } from "@/lib/supabase/server";
import { authorizeStartupScope } from "@/lib/agent/startup-scope-access";

const FALLBACK_WORKSPACE_ID = "00000000-0000-4000-8000-000000000001";
const FALLBACK_STARTUP_ID = "00000000-0000-4000-8000-000000000002";

function query(result: { data: unknown; error: unknown }) {
  const chain: {
    select: ReturnType<typeof vi.fn>;
    eq: ReturnType<typeof vi.fn>;
    maybeSingle: ReturnType<typeof vi.fn>;
  } = {
    select: vi.fn(),
    eq: vi.fn(),
    maybeSingle: vi.fn().mockResolvedValue(result),
  };
  chain.select.mockImplementation(() => chain);
  chain.eq.mockImplementation(() => chain);
  return chain;
}

const userClient = (builder: ReturnType<typeof query>) => {
  const from = vi.fn().mockReturnValue(builder);
  const client = { from } as unknown as Parameters<typeof authorizeStartupScope>[0];
  return { client, from };
};

describe("authorizeStartupScope", () => {
  beforeEach(() => vi.clearAllMocks());

  it("authorizes a startup owner after matching both startup and workspace", async () => {
    const startupQuery = query({
      data: { id: "startup-1", workspace_id: "workspace-1", owner_id: "user-1" },
      error: null,
    });
    const serviceClient = { from: vi.fn().mockReturnValue(startupQuery) };
    vi.mocked(createServiceRoleClient).mockReturnValue(serviceClient as never);
    const caller = userClient(query({ data: null, error: null }));

    await expect(
      authorizeStartupScope(caller.client, "user-1", "workspace-1", "startup-1"),
    ).resolves.toBe(true);
    expect(startupQuery.eq).toHaveBeenNthCalledWith(1, "id", "startup-1");
    expect(startupQuery.eq).toHaveBeenNthCalledWith(2, "workspace_id", "workspace-1");
    expect(caller.from).not.toHaveBeenCalled();
  });

  it("authorizes a workspace member only after the startup scope is confirmed", async () => {
    const startupQuery = query({
      data: { id: "startup-1", workspace_id: "workspace-1", owner_id: "other-user" },
      error: null,
    });
    const membershipQuery = query({ data: { role: "member" }, error: null });
    vi.mocked(createServiceRoleClient).mockReturnValue(
      { from: vi.fn().mockReturnValue(startupQuery) } as never,
    );
    const caller = userClient(membershipQuery);

    await expect(
      authorizeStartupScope(caller.client, "user-1", "workspace-1", "startup-1"),
    ).resolves.toBe(true);
    expect(membershipQuery.eq).toHaveBeenNthCalledWith(1, "workspace_id", "workspace-1");
    expect(membershipQuery.eq).toHaveBeenNthCalledWith(2, "user_id", "user-1");
  });

  it("denies missing, mismatched, or unreadable startup scope without checking membership", async () => {
    const caller = userClient(query({ data: { role: "owner" }, error: null }));
    const cases = [
      { data: null, error: null },
      { data: null, error: { message: "lookup failed" } },
    ];

    for (const result of cases) {
      const startupQuery = query(result);
      vi.mocked(createServiceRoleClient).mockReturnValue(
        { from: vi.fn().mockReturnValue(startupQuery) } as never,
      );
      await expect(
        authorizeStartupScope(caller.client, "user-1", "workspace-1", "startup-1"),
      ).resolves.toBe(false);
    }

    expect(caller.from).not.toHaveBeenCalled();
  });

  it("denies a user without a workspace membership and fails closed on membership errors", async () => {
    vi.mocked(createServiceRoleClient).mockReturnValue({
      from: vi.fn().mockReturnValue(query({
        data: { id: "startup-1", workspace_id: "workspace-1", owner_id: "other-user" },
        error: null,
      })),
    } as never);

    for (const result of [
      { data: null, error: null },
      { data: { role: "member" }, error: { message: "membership lookup failed" } },
    ]) {
      const caller = userClient(query(result));
      await expect(
        authorizeStartupScope(caller.client, "user-1", "workspace-1", "startup-1"),
      ).resolves.toBe(false);
    }
  });

  it("denies roles outside the agent scope allowlist and service-client failures", async () => {
    vi.mocked(createServiceRoleClient).mockReturnValue({
      from: vi.fn().mockReturnValue(query({
        data: { id: "startup-1", workspace_id: "workspace-1", owner_id: "other-user" },
        error: null,
      })),
    } as never);
    const viewer = userClient(query({ data: { role: "viewer" }, error: null }));
    await expect(
      authorizeStartupScope(viewer.client, "user-1", "workspace-1", "startup-1"),
    ).resolves.toBe(false);

    vi.mocked(createServiceRoleClient).mockImplementation(() => {
      throw new Error("service client unavailable");
    });
    await expect(
      authorizeStartupScope(viewer.client, "user-1", "workspace-1", "startup-1"),
    ).resolves.toBe(false);
  });

  it("allows only the paired non-persisted fallback sentinels", async () => {
    const caller = userClient(query({ data: null, error: null }));

    await expect(
      authorizeStartupScope(caller.client, "user-1", FALLBACK_WORKSPACE_ID, FALLBACK_STARTUP_ID),
    ).resolves.toBe(true);
    await expect(
      authorizeStartupScope(caller.client, "user-1", FALLBACK_WORKSPACE_ID, "startup-1"),
    ).resolves.toBe(false);
    await expect(
      authorizeStartupScope(caller.client, "user-1", "workspace-1", FALLBACK_STARTUP_ID),
    ).resolves.toBe(false);
    expect(createServiceRoleClient).not.toHaveBeenCalled();
    expect(caller.from).not.toHaveBeenCalled();
  });
});
