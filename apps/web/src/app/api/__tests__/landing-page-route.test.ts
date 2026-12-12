import { describe, it, expect, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/agent/delegated-request", () => ({
  resolveAgentRequestIdentity: vi.fn(async () => ({
    supabase: { from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null, error: null }) }) }) }) },
    user: { id: "test-user" },
    workspaceId: null,
    delegated: false,
  })),
}));
vi.mock("@/lib/supabase/server", () => ({
  createServerSupabaseClient: vi.fn(async () => ({
    auth: { getUser: vi.fn().mockResolvedValue({ data: { user: { id: "test-user" } } }) },
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null, error: null }) }) }) }),
  })),
  createServiceRoleClient: vi.fn(() => ({
    rpc: async () => ({ error: null }),
    from: (table: string) => {
      const filters: Record<string, unknown> = {};
      const query: any = {
        select: () => query,
        order: () => query,
        limit: () => query,
        eq: (key: string, value: unknown) => { filters[key] = value; return query; },
        insert: async () => ({ error: null }),
        update: () => query,
        rpc: async () => ({ error: null }),
        maybeSingle: async () => ({
          data: table === "startups"
            ? { id: filters.id ?? "22222222-2222-4222-8222-222222222222", workspace_id: filters.workspace_id ?? "11111111-1111-4111-8111-111111111111", owner_id: "test-user" }
            : { id: filters.id ?? "test-page", workspace_id: "11111111-1111-4111-8111-111111111111", startup_id: "22222222-2222-4222-8222-222222222222", published_at: new Date().toISOString() },
          error: null,
        }),
        then: (resolve: (value: unknown) => unknown) => resolve({ data: null, error: null }),
      };
      return query;
    },
  })),
}));

import { NextRequest } from "next/server";
import { POST } from "../agent/landing-page/route";

vi.mock("@/lib/rate-limit", () => ({
  checkRateLimit: vi.fn().mockResolvedValue({ limited: false, retryAfter: 0 }),
  resolveRateLimitKey: vi.fn().mockReturnValue("test-rate-key"),
  getClientIp: vi.fn().mockReturnValue("127.0.0.1"),
}));

vi.mock("@/lib/company-context-helper", () => {
  const mockMerge = vi.fn().mockResolvedValue(undefined);
  const mockGet = vi.fn().mockResolvedValue({
    workspaceId: "11111111-1111-4111-8111-111111111111",
    startupId: "22222222-2222-4222-8222-222222222222",
    riskyAssumption: {
      id: "assumption-test",
      statement: "Users will join the waitlist",
      category: "desirability",
      riskLevel: "high",
      status: "untested",
    },
    startupProfile: { targetCustomer: { persona: "Founder", context: "Early stage", hairOnFirePain: "Slow validation" } },
    decisionMemo: { validatedValueProp: "Help founders validate ideas faster" },
    publishedLandingPage: null,
  });
  return {
    getCompanyContextService: () => ({
      merge: mockMerge,
      get: mockGet,
    }),
  };
});

describe("Landing Page Agent API Route (/api/agent/landing-page)", () => {
  const workspaceId = "11111111-1111-4111-8111-111111111111";
  const startupId = "22222222-2222-4222-8222-222222222222";

  it("generates landing page with mandatory validation sections and NO features section", async () => {
    const req = new NextRequest("http://localhost/api/agent/landing-page", {
      method: "POST",
      body: JSON.stringify({
        action: "generate_landing_page",
        payload: {
          workspace_id: workspaceId,
          startup_id: startupId,
          validated_value_prop: "Help founders validate ideas faster",
          riskiest_assumption_statement: "Freelancers lose clients due to contract friction",
          target_icp_description: "Egyptian freelance UI/UX designers working remotely",
          cta_goal: "waitlist_signup",
          language: "english",
        },
      }),
    });

    const res = await POST(req);
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.ok).toBe(true);

    const sections = json.data.sections;
    const sectionTypes = sections.map((s: any) => s.sectionType);
    expect(sectionTypes).toContain("hero");
    expect(sectionTypes).toContain("problem");
    expect(sectionTypes).toContain("solution");
    expect(sectionTypes).toContain("social_proof");
    expect(sectionTypes).toContain("cta");
    expect(sectionTypes).toContain("faq");
    // Strictly forbidden on validation landing page:
    expect(sectionTypes).not.toContain("features");
  });

  it("enforces Egypt PDPL 151/2020 consent check on lead capture", async () => {
    // Missing / short consent text should fail with 400
    const invalidReq = new NextRequest("http://localhost/api/agent/landing-page", {
      method: "POST",
      body: JSON.stringify({
        action: "record_lead_capture",
        payload: {
          workspace_id: workspaceId,
          startup_id: startupId,
          page_id: crypto.randomUUID(),
          email: "lead@example.com",
          consent_text: "short", // < 10 chars fails zod or handler
        },
      }),
    });

    const resInvalid = await POST(invalidReq);
    expect(resInvalid.status).toBe(400);

    // Valid explicit consent
    const validReq = new NextRequest("http://localhost/api/agent/landing-page", {
      method: "POST",
      body: JSON.stringify({
        action: "record_lead_capture",
        payload: {
          workspace_id: workspaceId,
          startup_id: startupId,
          page_id: crypto.randomUUID(),
          email: "lead@example.com",
          consent_text: "I explicitly consent to receive product update emails and agree to terms.",
        },
      }),
    });

    const resValid = await POST(validReq);
    expect(resValid.status).toBe(200);
    const json = await resValid.json();
    expect(json.ok).toBe(true);
    expect(json.data.consentVerified).toBe(true);
  });

  it("computes conversion metrics correctly", async () => {
    const req = new NextRequest("http://localhost/api/agent/landing-page", {
      method: "POST",
      body: JSON.stringify({
        action: "compute_conversion_metrics",
        payload: {
          workspace_id: workspaceId,
          startup_id: startupId,
          page_id: crypto.randomUUID(),
          raw_analytics: {
            page_views: 1200,
            unique_visitors: 1000,
            leads_captured: 120,
            bounce_rate_pct: 42.5,
            avg_time_on_page_seconds: 75,
            top_traffic_source: "linkedin_ad",
          },
        },
      }),
    });

    const res = await POST(req);
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.ok).toBe(true);
    expect(json.data.conversionRate).toBe(0.12);
    expect(json.data.uniqueVisitors).toBe(1000);
    expect(json.data.leadsCaptured).toBe(120);
  });

  it("rejects an A/B variant when the requested page is not the published page", async () => {
    const req = new NextRequest("http://localhost/api/agent/landing-page", {
      method: "POST",
      body: JSON.stringify({
        action: "generate_ab_variant",
        payload: {
          workspace_id: workspaceId,
          startup_id: startupId,
          page_id: "33333333-3333-4333-8333-333333333333",
          variant_hypothesis: "A shorter headline increases signups",
          element_to_change: "hero_headline",
        },
      }),
    });

    const res = await POST(req);
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({
      ok: false,
      error: { code: "PUBLISHED_PAGE_NOT_FOUND" },
    });
  });

  it("accepts simplified UI payload with sign_up and short assumption inputs", async () => {
    const req = new NextRequest("http://localhost/api/agent/landing-page", {
      method: "POST",
      body: JSON.stringify({
        validated_value_prop: "Help founders validate ideas faster",
        riskiest_assumption: "",
        icp_description: "",
        cta_goal: "sign_up",
        pdpl_consent: true,
      }),
    });
    const res = await POST(req);
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.ok).toBe(true);
    expect(json.data.sections).toHaveLength(6);
    expect(json.data.sections[0].sectionType).toBe("hero");
    expect(json.data.sections[0].ctaLabel).toBe("Get Early Access");
  });
});
