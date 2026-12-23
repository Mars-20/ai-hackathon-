import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("server-only", () => ({}));

vi.mock("@/lib/supabase/server", () => ({
  createServerSupabaseClient: vi.fn(),
  createServiceRoleClient: vi.fn(),
}));

import { NextRequest } from "next/server";
import { GET, POST } from "../agent/workflow/route";
import {
  createServerSupabaseClient,
  createServiceRoleClient,
} from "@/lib/supabase/server";

vi.mock("@/lib/rate-limit", () => ({
  checkRateLimit: vi.fn().mockResolvedValue({ allowed: true }),
  resolveRateLimitKey: vi.fn().mockReturnValue("test-rate-key"),
  getClientIp: vi.fn().mockReturnValue("127.0.0.1"),
}));

const WORKSPACE_ID = "11111111-1111-4111-8111-111111111111";
const STARTUP_ID = "22222222-2222-4222-8222-222222222222";
const USER_ID = "user-1";

function chainable(data: unknown) {
  const chain: Record<string, unknown> = {};
  chain.select = () => chain;
  chain.eq = () => chain;
  chain.maybeSingle = () => Promise.resolve({ data, error: null });
  chain.single = () => Promise.resolve({ data, error: null });
  return chain;
}

const userClient = {
  auth: {
    getUser: vi.fn().mockResolvedValue({ data: { user: { id: USER_ID } } }),
  },
  from: () => chainable({ role: "member" }),
};

const serviceClient = {
  from: (table: string) =>
    chainable(
      table === "startups"
        ? { id: STARTUP_ID, workspace_id: WORKSPACE_ID, owner_id: USER_ID }
        : null,
    ),
};

const mockedClient = vi.mocked(createServerSupabaseClient);
const mockedService = vi.mocked(createServiceRoleClient);

beforeEach(() => {
  vi.clearAllMocks();
  mockedClient.mockResolvedValue(userClient as never);
  mockedService.mockReturnValue(serviceClient as never);
});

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
