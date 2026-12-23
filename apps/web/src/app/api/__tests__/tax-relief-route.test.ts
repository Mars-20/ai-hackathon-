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
import { POST } from "../agent/tax-relief/route";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { checkSkillEnabled } from "@/lib/skill-registry";

const client = vi.mocked(createServerSupabaseClient);

function request(body: unknown = {
  action: "compute_tax_liability",
  payload: { jurisdiction: "EG", entityType: "llc", grossIncome: 100000, fiscalYear: 2026 },
}) {
  return new NextRequest("http://localhost/api/agent/tax-relief", {
    method: "POST", body: JSON.stringify(body),
  });
}

describe("Tax Relief route contract", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(checkSkillEnabled).mockResolvedValue({ enabled: true, available: true } as never);
    client.mockResolvedValue({
      auth: { getUser: vi.fn().mockResolvedValue({ data: { user: { id: "user-1" } } }) },
    } as never);
  });

  it("requires authentication before entitlement or tax calculation", async () => {
    client.mockResolvedValueOnce({
      auth: { getUser: vi.fn().mockResolvedValue({ data: { user: null } }) },
    } as never);

    const response = await POST(request());
    expect(response.status).toBe(401);
    expect(checkSkillEnabled).not.toHaveBeenCalled();
  });

  it("fails closed when the workspace entitlement is disabled", async () => {
    vi.mocked(checkSkillEnabled).mockResolvedValueOnce({ enabled: false, available: true, reason: "Disabled" } as never);

    const response = await POST(request());
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ action: "enable_skill" });
  });

  it("rejects invalid jurisdiction and action payloads", async () => {
    const response = await POST(request({
      action: "compute_tax_liability",
      payload: { jurisdiction: "XX", entityType: "llc", grossIncome: 100000 },
    }));
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ error: "Validation error" });
  });
});
