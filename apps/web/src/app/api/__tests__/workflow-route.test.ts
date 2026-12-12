import { describe, it, expect, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/company-context-helper", () => ({
  getCompanyContextService: () => ({
    get: async () => ({}),
    merge: async () => undefined,
  }),
}));
vi.mock("@/lib/agent/delegated-request", () => ({
  resolveAgentRequestIdentity: vi.fn(async () => ({
    supabase: {
      from: () => ({
        select: () => ({
          eq: () => ({
            eq: () => ({ maybeSingle: async () => ({ data: { id: "22222222-2222-4222-8222-222222222222" }, error: null }) }),
            maybeSingle: async () => ({ data: { id: "22222222-2222-4222-8222-222222222222" }, error: null }),
          }),
        }),
      }),
    },
    user: { id: "11111111-1111-4111-8111-111111111111" },
    workspaceId: "11111111-1111-4111-8111-111111111111",
    delegated: true,
  })),
}));
vi.mock("@/lib/supabase/server", () => ({
  createServiceRoleClient: vi.fn(() => ({ from: vi.fn() })),
}));

import { NextRequest } from "next/server";
import { GET, POST } from "../agent/workflow/route";

vi.mock("@/lib/rate-limit", () => ({
  checkRateLimit: vi.fn().mockResolvedValue({ allowed: true }),
  resolveRateLimitKey: vi.fn().mockReturnValue("test-rate-key"),
  getClientIp: vi.fn().mockReturnValue("127.0.0.1"),
}));

describe("Workflow API Route (/api/agent/workflow)", () => {
  it("GET returns available workflows", async () => {
    const res = await GET();
    const json = await res.json();
    expect(res.status).toBe(200);
    expect(json.ok).toBe(true);
    expect(json.data.availableWorkflows).toBeDefined();
    expect(json.data.availableWorkflows[0].name).toBe("full-launch-workflow");
  });

  it("POST returns 400 on invalid JSON or missing parameters", async () => {
    const req = new NextRequest("http://localhost/api/agent/workflow", {
      method: "POST",
      body: JSON.stringify({ workspace_id: "not-a-uuid" }),
    });

    const res = await POST(req);
    const json = await res.json();
    expect(res.status).toBe(400);
    expect(json.ok).toBe(false);
    expect(json.error.code).toBe("VALIDATION_ERROR");
  });

  it("POST returns 404 on unknown workflow name", async () => {
    const req = new NextRequest("http://localhost/api/agent/workflow", {
      method: "POST",
      body: JSON.stringify({
        workspace_id: "11111111-1111-4111-8111-111111111111",
        startup_id: "22222222-2222-4222-8222-222222222222",
        workflow_name: "non-existent-flow",
      }),
    });

    const res = await POST(req);
    const json = await res.json();
    expect(res.status).toBe(404);
    expect(json.ok).toBe(false);
    expect(json.error.code).toBe("UNKNOWN_WORKFLOW");
  });

  it("POST runs full-launch-workflow and aborts if validation data missing", async () => {
    const req = new NextRequest("http://localhost/api/agent/workflow", {
      method: "POST",
      body: JSON.stringify({
        workspace_id: "11111111-1111-4111-8111-111111111111",
        startup_id: "22222222-2222-4222-8222-222222222222",
        workflow_name: "full-launch-workflow",
      }),
    });

    const res = await POST(req);
    const json = await res.json();
    expect(res.status).toBe(200);
    expect(json.ok).toBe(true);
    expect(json.data.status).toBe("aborted");
    expect(json.data.missingFields).toContain("decisionMemo.validatedValueProp");
  });
});
