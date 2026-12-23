import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

vi.mock("@/lib/supabase/server", () => ({
  createServerSupabaseClient: vi.fn(),
  createServiceRoleClient: vi.fn(),
}));

vi.mock("@/lib/rate-limit", () => ({
  checkRateLimit: vi.fn().mockResolvedValue({ limited: false, retryAfter: 0 }),
  resolveRateLimitKey: vi.fn().mockReturnValue("test-rate-key"),
  getClientIp: vi.fn().mockReturnValue("127.0.0.1"),
}));

vi.mock("@/lib/agent-workspace", () => ({
  resolveEffectiveWorkspaceId: vi.fn().mockResolvedValue("11111111-1111-4111-8111-111111111111"),
}));

vi.mock("@/lib/skill-registry", () => ({
  checkSkillEnabled: vi.fn().mockResolvedValue({ enabled: true, available: true }),
}));

import { NextRequest } from "next/server";
import { POST } from "../agent/media-360/route";
import { createServerSupabaseClient, createServiceRoleClient } from "@/lib/supabase/server";

const WORKSPACE_ID = "11111111-1111-4111-8111-111111111111";
const OTHER_WORKSPACE_ID = "33333333-3333-4333-8333-333333333333";
const insertJob = vi.fn();
const mockedClient = vi.mocked(createServerSupabaseClient);
const mockedService = vi.mocked(createServiceRoleClient);

function request(workspaceId = WORKSPACE_ID) {
  return new NextRequest("http://localhost/api/agent/media-360", {
    method: "POST",
    body: JSON.stringify({
      action: "schedule_monitoring_job",
      payload: {
        workspaceId,
        brandName: "Example Brand",
        keywords: ["Example"],
        frequency: "daily",
        lang: "en",
      },
    }),
  });
}

describe("Media 360 monitoring job route", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    insertJob.mockResolvedValue({ error: null });
    mockedClient.mockResolvedValue({
      auth: { getUser: vi.fn().mockResolvedValue({ data: { user: { id: "user-1" } } }) },
      from: vi.fn(() => ({ insert: insertJob })),
    } as never);
    mockedService.mockReturnValue({
      from: vi.fn(() => ({
        insert: () => ({ throwOnError: vi.fn().mockResolvedValue(undefined) }),
      })),
    } as never);
  });

  it("rejects a monitoring job that names a different workspace", async () => {
    const response = await POST(request(OTHER_WORKSPACE_ID));
    const json = await response.json();

    expect(response.status).toBe(403);
    expect(json.error.code).toBe("WORKSPACE_MISMATCH");
    expect(insertJob).not.toHaveBeenCalled();
  });

  it("returns a server error when the job cannot be persisted", async () => {
    insertJob.mockResolvedValueOnce({ error: { message: "database unavailable" } });

    const response = await POST(request());
    const json = await response.json();

    expect(response.status).toBe(500);
    expect(json.error.code).toBe("MONITORING_JOB_SAVE_FAILED");
  });

  it("reports scheduled only after successful persistence", async () => {
    const response = await POST(request());
    const json = await response.json();

    expect(response.status).toBe(200);
    expect(json.result.status).toBe("scheduled");
    expect(insertJob).toHaveBeenCalledOnce();
  });
});
