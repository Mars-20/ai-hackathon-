import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/server", () => ({ createServerSupabaseClient: vi.fn(), createServiceRoleClient: vi.fn() }));

import { NextRequest } from "next/server";
import { POST } from "../agent/landing-page/route";
import { createServerSupabaseClient, createServiceRoleClient } from "@/lib/supabase/server";
const mockedClient = vi.mocked(createServerSupabaseClient);
const mockedService = vi.mocked(createServiceRoleClient);
function chainable(data: unknown) { const self: Record<string, unknown> = {}; self.select = () => self; self.eq = () => self; self.order = () => self; self.limit = () => self; self.insert = () => self; self.update = () => self; self.delete = () => self; self.maybeSingle = async () => ({ data, error: null }); self.single = async () => ({ data, error: null }); return self; }
beforeEach(() => { const userClient = { auth: { getUser: vi.fn(async () => ({ data: { user: { id: "user-1" } } })) }, from: () => chainable({ role: "member" }) }; const serviceClient = { from: (table: string) => chainable(table === "startups" ? { id: "22222222-2222-4222-8222-222222222222", workspace_id: "11111111-1111-4111-8111-111111111111", owner_id: "user-1" } : table === "landing_pages" ? { id: "page-1", slug: "test-page", status: "draft" } : null), rpc: vi.fn(async () => ({ error: null })) }; mockedClient.mockResolvedValue(userClient as never); mockedService.mockReturnValue(serviceClient as never); });

vi.mock("@/lib/rate-limit", () => ({
  checkRateLimit: vi.fn().mockResolvedValue({ limited: false, retryAfter: 0 }),
  resolveRateLimitKey: vi.fn().mockReturnValue("test-rate-key"),
  getClientIp: vi.fn().mockReturnValue("127.0.0.1"),
}));

vi.mock("@/lib/company-context-helper", () => {
  const mockMerge = vi.fn().mockResolvedValue(undefined);
  const mockGet = vi.fn().mockResolvedValue({
    workspaceId: "1",
    startupId: "2",
    startupProfile: { targetCustomer: { persona: "Freelancers", context: "Egypt", hairOnFirePain: "Contract delays" } },
    decisionMemo: { validatedValueProp: "Close freelance design deals 3x faster with instant contracts" },
    riskyAssumption: { statement: "Freelancers lose clients due to contract friction" },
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
          validated_value_prop: "Close freelance design deals 3x faster with instant contracts",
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

  it("requires a consent statement and reports what was recorded", async () => {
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
    expect(json.data.consentRecorded).toBe(true);
    expect(json.data.consentVerified).toBeUndefined();
  });

  it("returns an A/B variant proposal without claiming it is active", async () => {
    const req = new NextRequest("http://localhost/api/agent/landing-page", {
      method: "POST",
      body: JSON.stringify({
        action: "generate_ab_variant",
        payload: {
          workspace_id: workspaceId,
          startup_id: startupId,
          page_id: crypto.randomUUID(),
          variant_hypothesis: "A shorter headline will improve completed signups.",
          element_to_change: "hero_headline",
        },
      }),
    });

    const res = await POST(req);
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.data.status).toBe("proposal_only");
    expect(json.data.variantId).toBeUndefined();
    expect(json.data.variant).toBeUndefined();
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

  it("accepts simplified UI payload with sign_up cta_goal and short inputs", async () => {
    const req = new NextRequest("http://localhost/api/agent/landing-page", {
      method: "POST",
      body: JSON.stringify({
        validated_value_prop: "Fast tool",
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
