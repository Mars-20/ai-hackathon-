import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("server-only", () => ({}));

vi.mock("@/lib/supabase/server", () => ({
  createServerSupabaseClient: vi.fn(),
  createServiceRoleClient: vi.fn(),
}));

import { NextRequest } from "next/server";
import { POST } from "../agent/social-media/route";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { authorizeStartupScope } from "@/lib/agent/startup-scope-access";
import { checkSkillEnabled } from "@/lib/skill-registry";

const mockedClient = vi.mocked(createServerSupabaseClient);

vi.mock("@/lib/rate-limit", () => ({
  checkRateLimit: vi.fn().mockResolvedValue({ limited: false, retryAfter: 0 }),
  resolveRateLimitKey: vi.fn().mockReturnValue("test-rate-key"),
  getClientIp: vi.fn().mockReturnValue("127.0.0.1"),
}));

vi.mock("@/lib/agent-workspace", () => ({
  resolveEffectiveWorkspaceId: vi.fn().mockResolvedValue("11111111-1111-4111-8111-111111111111"),
}));
vi.mock("@/lib/agent/startup-scope-access", () => ({
  authorizeStartupScope: vi.fn().mockResolvedValue(true),
}));
vi.mock("@/lib/skill-registry", () => ({
  checkSkillEnabled: vi.fn().mockResolvedValue({ enabled: true, available: true }),
}));

vi.mock("@/lib/company-context-helper", () => {
  const mockMerge = vi.fn().mockResolvedValue(undefined);
  const mockGet = vi.fn().mockResolvedValue({ workspaceId: "1", startupId: "2" });
  return {
    getCompanyContextService: () => ({
      merge: mockMerge,
      get: mockGet,
    }),
    __mockGet: mockGet,
  };
});

describe("Social Media Agent API Route (/api/agent/social-media)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockedClient.mockResolvedValue({ auth: { getUser: vi.fn(async () => ({ data: { user: { id: "user-1" } } })) } } as never);
  });
  const workspaceId = "11111111-1111-4111-8111-111111111111";
  const startupId = "22222222-2222-4222-8222-222222222222";

  it("extracts brand voice from founder writing samples", async () => {
    const req = new NextRequest("http://localhost/api/agent/social-media", {
      method: "POST",
      body: JSON.stringify({
        action: "extract_brand_voice",
        payload: {
          workspace_id: workspaceId,
          startup_id: startupId,
          writing_samples: [
            "We built this because we spent 3 months validating actual customer pain before writing a single line of code.",
            "Real metrics beat vanity projections every single time. Here is what happened.",
          ],
        },
      }),
    });

    const res = await POST(req);
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.ok).toBe(true);
    expect(json.data.toneKeywords).toBeDefined();
    expect(json.data.inferredLanguage).toBe("english");
    expect(json.data.avoidKeywords).toContain("revolutionary");
  });

  it("denies an unauthorized startup before checking entitlement", async () => {
    vi.mocked(authorizeStartupScope).mockResolvedValueOnce(false);
    const req = new NextRequest("http://localhost/api/agent/social-media", {
      method: "POST",
      body: JSON.stringify({
        action: "build_content_calendar",
        payload: {
          workspace_id: workspaceId,
          startup_id: startupId,
          horizon_weeks: 1,
          platforms: ["linkedin"],
          posts_per_week: 1,
        },
      }),
    });

    const res = await POST(req);
    expect(res.status).toBe(403);
    expect(checkSkillEnabled).not.toHaveBeenCalled();
  });

  it("fails closed when workspace entitlement cannot be checked", async () => {
    vi.mocked(checkSkillEnabled).mockResolvedValueOnce({
      enabled: false,
      available: false,
      reason: "database unavailable",
    });
    const req = new NextRequest("http://localhost/api/agent/social-media", {
      method: "POST",
      body: JSON.stringify({
        action: "build_content_calendar",
        payload: {
          workspace_id: workspaceId,
          startup_id: startupId,
          horizon_weeks: 1,
          platforms: ["linkedin"],
          posts_per_week: 1,
        },
      }),
    });

    const res = await POST(req);
    expect(res.status).toBe(503);
  });

  it("generates platform-specific post respecting character limits", async () => {
    const req = new NextRequest("http://localhost/api/agent/social-media", {
      method: "POST",
      body: JSON.stringify({
        action: "generate_platform_post",
        payload: {
          workspace_id: workspaceId,
          startup_id: startupId,
          platform: "linkedin",
          core_message: "78% of freelance designers in Cairo lose at least 1 client per quarter due to payment delivery delays.",
          post_format: "text",
          language: "english",
        },
      }),
    });

    const res = await POST(req);
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.ok).toBe(true);
    expect(json.data.platform).toBe("linkedin");
    expect(json.data.content).toContain("78% of freelance designers in Cairo");
    expect(json.data.characterCount).toBeLessThanOrEqual(3000);
  });

  it("builds multi-week content calendar across requested platforms", async () => {
    const req = new NextRequest("http://localhost/api/agent/social-media", {
      method: "POST",
      body: JSON.stringify({
        action: "build_content_calendar",
        payload: {
          workspace_id: workspaceId,
          startup_id: startupId,
          horizon_weeks: 2,
          platforms: ["linkedin", "x"],
          posts_per_week: 3,
        },
      }),
    });

    const res = await POST(req);
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.ok).toBe(true);
    expect(json.data.totalPosts).toBe(6);
    expect(json.data.horizonWeeks).toBe(2);
    expect(json.data.scheduledPosts).toHaveLength(6);
  });

  it("analyzes raw engagement metrics and computes benchmark rating", async () => {
    const req = new NextRequest("http://localhost/api/agent/social-media", {
      method: "POST",
      body: JSON.stringify({
        action: "analyze_engagement",
        payload: {
          workspace_id: workspaceId,
          startup_id: startupId,
          platform: "linkedin",
          raw_metrics: [
            { post_id: "p1", likes: 50, comments: 10, shares: 5, views: 1000 },
            { post_id: "p2", likes: 80, comments: 20, shares: 10, views: 1500 },
          ],
        },
      }),
    });

    const res = await POST(req);
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.ok).toBe(true);
    expect(json.data.platform).toBe("linkedin");
    expect(json.data.postsAnalyzed).toBe(2);
    expect(json.data.averageEngagementRate).toBeGreaterThan(0);
    expect(json.data.icpMatchScore).toBeNull();
    expect(json.data.contentFormatsRanked).toEqual([]);
    expect(json.data.recommendation).toContain("No comparison baseline or audience data was provided");
  });

  it("requires real writing samples for simplified brand_voice requests", async () => {
    const bvReq = new NextRequest("http://localhost/api/agent/social-media", {
      method: "POST",
      body: JSON.stringify({ task_type: "brand_voice", brand_name: "Acme Corp" }),
    });
    const bvRes = await POST(bvReq);
    expect(bvRes.status).toBe(400);
    const bvJson = await bvRes.json();
    expect(bvJson.ok).toBe(false);

    const sampleReq = new NextRequest("http://localhost/api/agent/social-media", {
      method: "POST",
      body: JSON.stringify({
        task_type: "brand_voice",
        brand_name: "Acme Corp",
        writing_sample: "We explain what customers need and how our product helps them.",
      }),
    });
    const sampleRes = await POST(sampleReq);
    expect(sampleRes.status).toBe(200);
    expect((await sampleRes.json()).data.toneKeywords).toBeDefined();

    const postReq = new NextRequest("http://localhost/api/agent/social-media", {
      method: "POST",
      body: JSON.stringify({
        task_type: "post",
        platform: "Twitter/X",
        core_message: "Short",
      }),
    });
    const postRes = await POST(postReq);
    expect(postRes.status).toBe(200);
    const postJson = await postRes.json();
    expect(postJson.ok).toBe(true);
    expect(postJson.data.platform).toBe("x");

    const calReq = new NextRequest("http://localhost/api/agent/social-media", {
      method: "POST",
      body: JSON.stringify({ task_type: "calendar", platform: "Instagram", brand_name: "Acme" }),
    });
    const calRes = await POST(calReq);
    expect(calRes.status).toBe(200);
    const calJson = await calRes.json();
    expect(calJson.ok).toBe(true);
    expect(calJson.data.totalPosts).toBe(12);
  });
});
