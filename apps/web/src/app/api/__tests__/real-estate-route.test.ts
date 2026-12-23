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
import { POST } from "../agent/real-estate/route";
import { createServerSupabaseClient, createServiceRoleClient } from "@/lib/supabase/server";
import { checkSkillEnabled } from "@/lib/skill-registry";

const mockedClient = vi.mocked(createServerSupabaseClient);
const mockedService = vi.mocked(createServiceRoleClient);
const traceInsert = vi.fn();

function request(body: unknown) {
  return new NextRequest("http://localhost/api/agent/real-estate", {
    method: "POST",
    body: JSON.stringify(body),
  });
}

describe("Real Estate Valuation API Route", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockedClient.mockResolvedValue({
      auth: { getUser: vi.fn().mockResolvedValue({ data: { user: { id: "user-1" } } }) },
    } as never);
    traceInsert.mockReturnValue({
      throwOnError: vi.fn().mockResolvedValue(undefined),
    });
    mockedService.mockReturnValue({
      from: vi.fn(() => ({ insert: traceInsert })),
    } as never);
  });

  it("rejects an aggregate valuation with no method instead of returning an internal error", async () => {
    const response = await POST(request({
      action: "aggregate_valuation",
      payload: {
        propertyId: "22222222-2222-4222-8222-222222222222",
        currency: "EGP",
      },
    }));

    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ error: "Validation error" });
    expect(checkSkillEnabled).toHaveBeenCalledWith(
      "11111111-1111-4111-8111-111111111111",
      "real-estate-valuation",
    );
    expect(mockedService).not.toHaveBeenCalled();
  });

  it("records pipeline_required for the comparable-search stub", async () => {
    const response = await POST(request({
      action: "find_comparables",
      payload: {
        locationCity: "Cairo",
        propertyType: "residential_apartment",
        areaSqm: 120,
        jurisdiction: "EG",
        grounded_search_query: "Verified apartment sale prices in Cairo",
        source_verification_required: true,
      },
    }));

    expect(response.status).toBe(200);
    expect((await response.json()).result.status).toBe("pipeline_required");
    expect(traceInsert).toHaveBeenCalledWith(expect.objectContaining({
      tool_name: "real_estate_find_comparables",
      result_summary: "pipeline_required",
    }));
  });
});
