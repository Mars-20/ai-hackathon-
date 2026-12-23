import { describe, it, expect, vi } from "vitest";
import {
  stressTestThesis,
  auditLandingPage,
  simulateCustomerPanel,
  AdversarialToolError,
} from "../../../../../packages/tools/adversarial.ts";
import type { GuardDb, GuardQuery } from "../../../../../packages/tools/tool-guard.ts";

function createMockDb(overrides?: {
  startup?: Record<string, unknown> | null;
  assumptions?: Array<Record<string, unknown>>;
  evidence?: Array<Record<string, unknown>>;
  memberships?: Array<Record<string, unknown>>;
}): GuardDb {
  const startup = overrides?.startup !== undefined
    ? overrides.startup
    : {
        id: "123e4567-e89b-12d3-a456-426614174000",
        name: "Test Healthtech AI",
        stage: "idea",
        domain: "healthtech",
        one_liner: "AI clinic manager for Saudi medical centers",
        owner_id: "user_owner",
        workspace_id: "ws_1",
      };

  const assumptions = overrides?.assumptions ?? [
    {
      id: "a1",
      statement: "Clinics will switch from paper/Excel to our portal",
      category: "value",
      risk_level: "high",
      status: "untested",
    },
  ];

  const evidence = overrides?.evidence ?? [];
  const memberships = overrides?.memberships ?? [{ workspace_id: "ws_1" }];

  return {
    rpc: vi.fn(),
    from: (table: string) => {
      let filterId: string | null = null;
      const chain: GuardQuery = {
        select: () => chain,
        eq: (col: string, val: unknown) => {
          if (col === "id" && typeof val === "string") filterId = val;
          return chain;
        },
        in: () => chain,
        order: () => chain,
        limit: () => chain,
        insert: () => chain,
        maybeSingle: async () => {
          if (table === "startups") {
            if (startup && (!filterId || startup.id === filterId)) {
              return { data: startup, error: null };
            }
            return { data: null, error: null };
          }
          return { data: null, error: null };
        },
        single: async () => chain.maybeSingle(),
        all: async () => {
          if (table === "workspace_members") {
            return { data: memberships, error: null };
          }
          if (table === "assumptions") {
            return { data: assumptions, error: null };
          }
          if (table === "evidence") {
            return { data: evidence, error: null };
          }
          return { data: [], error: null };
        },
      };
      return chain;
    },
  };
}

describe("stressTestThesis (Adversarial VC Devil's Advocate)", () => {
  it("throws NOT_FOUND when startup does not exist or user is not a member", async () => {
    const db = createMockDb({ startup: null });
    await expect(
      stressTestThesis(db, "unauthorized_user", {
        startup_id: "123e4567-e89b-12d3-a456-426614174000",
      })
    ).rejects.toThrow(AdversarialToolError);
  });

  it("detects fatal vulnerabilities and high lethality score for ungrounded ideas", async () => {
    const db = createMockDb({ evidence: [] }); // No evidence collected
    const res = await stressTestThesis(db, "user_owner", {
      startup_id: "123e4567-e89b-12d3-a456-426614174000",
      intensity: "brutal",
    });

    expect(res.startup_id).toBe("123e4567-e89b-12d3-a456-426614174000");
    expect(res.intensity).toBe("brutal");
    expect(res.overall_lethality_score).toBeGreaterThanOrEqual(7);
    expect(res.fatal_vectors_count).toBeGreaterThanOrEqual(2);
    expect(res.verdict).toContain("VC REJECT");
    expect(res.vectors).toHaveLength(5);
    expect(res.deterministic?.kind).toBe("table");
    expect(res.deterministic?.table.columns).toContain("VC Partner Critique");
  });

  it("reflects lowered vulnerability when high-commitment evidence exists", async () => {
    const db = createMockDb({
      evidence: [
        {
          id: "e1",
          claim: "3 clinic directors signed paid pilot LOIs",
          strength: "commitment",
          source_type: "interview",
          source_url: "https://drive.google.com/loi.pdf",
          grounding_status: "verified",
        },
        {
          id: "e2",
          claim: "5 clinics provided 10 hours of historical Excel data",
          strength: "time_given",
          source_type: "interview",
          source_url: "https://example.com/e2",
          grounding_status: "verified",
        },
        {
          id: "e3",
          claim: "Organic inbound from 20 clinic managers via Riyadh medical forum",
          strength: "contact_shared",
          source_type: "survey",
          source_url: "https://example.com/e3",
          grounding_status: "verified",
        },
      ],
      assumptions: [
        {
          id: "a1",
          statement: "Proprietary workflow integration with local hospital ERP creates deep moat",
          category: "moat",
          risk_level: "low",
        },
      ],
    });

    const res = await stressTestThesis(db, "user_owner", {
      startup_id: "123e4567-e89b-12d3-a456-426614174000",
      intensity: "rigorous",
    });

    expect(res.overall_lethality_score).toBeLessThanOrEqual(5);
    expect(res.fatal_vectors_count).toBe(0);
    expect(res.verdict).not.toContain("VC REJECT");
  });
});

describe("auditLandingPage (Live Teardown & Conversion Audit)", () => {
  it("blocks SSRF attempts to private networks or localhost", async () => {
    await expect(
      auditLandingPage({ url: "http://localhost:3000/internal" })
    ).rejects.toThrow(/Blocked private\/internal host/);

    await expect(
      auditLandingPage({ url: "http://127.0.0.2:8000/probe" })
    ).rejects.toThrow(/Blocked private\/internal host/);

    await expect(
      auditLandingPage({ url: "http://0.0.0.0:9000/probe" })
    ).rejects.toThrow(/Blocked private\/internal host/);

    await expect(
      auditLandingPage({ url: "http://169.254.169.254/latest/meta-data/" })
    ).rejects.toThrow(/Blocked private\/internal host/);

    await expect(
      auditLandingPage({ url: "http://169.254.170.2/v2/metadata" })
    ).rejects.toThrow(/Blocked private\/internal host/);

    await expect(
      auditLandingPage({ url: "http://admin.localhost:3000" })
    ).rejects.toThrow(/Blocked private\/internal host/);

    await expect(
      auditLandingPage({ url: "http://[::ffff:169.254.169.254]/latest/meta-data/" })
    ).rejects.toThrow(/Blocked private\/internal host/);

    await expect(
      auditLandingPage({ url: "http://[::ffff:127.0.0.1]:8000" })
    ).rejects.toThrow(/Blocked private\/internal host/);

    await expect(
      auditLandingPage({ url: "http://[fd00:ec2::254]/latest/meta-data/" })
    ).rejects.toThrow(/Blocked private\/internal host/);

    await expect(
      auditLandingPage({ url: "http://metadata.google.internal/computeMetadata/v1/" })
    ).rejects.toThrow(/Blocked private\/internal host/);

    await expect(
      auditLandingPage({ url: "http://2130706433/" })
    ).rejects.toThrow(/Blocked private\/internal host/);
  });

  it("handles valid external URLs and produces structured diagnostic results", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const requestedUrl = String(input);
      if (requestedUrl.endsWith("/robots.txt")) {
        return new Response("", { status: 404 });
      }
      return new Response(
        `<html><head><title>Simple project planning for growing teams</title></head>
          <body><h1>Plan your next launch in one clear workspace</h1>
            <p>Bring your team, milestones, and evidence together.</p>
            <a href="/start">Start your free workspace</a>
            <blockquote>Trusted by teams building better products</blockquote>
          </body></html>`,
        { status: 200, headers: { "content-type": "text/html" } },
      );
    });
    vi.stubGlobal("fetch", fetchMock);

    try {
      const res = await auditLandingPage({
        url: "https://example.com",
        focus_elements: ["5_second_clarity", "value_prop_sharpness", "social_proof_audit"],
      });

      expect(res.url).toBe("https://example.com");
      expect(res.conversion_readiness_score).toBeGreaterThan(0);
      expect(res.audit_items).toHaveLength(3);
      expect(res.suggested_ab_headlines.length).toBeGreaterThanOrEqual(1);
      expect(res.deterministic?.kind).toBe("table");
      expect(fetchMock).toHaveBeenCalledTimes(2);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe("simulateCustomerPanel (Synthetic Panel with Anti-Yes-Man Guard)", () => {
  it("simulates panel of personas with strict operational objections", async () => {
    const db = createMockDb();
    const res = await simulateCustomerPanel(db, "user_owner", {
      startup_id: "123e4567-e89b-12d3-a456-426614174000",
      panel_size: 4,
      simulation_scenario: "pricing_pushback",
    });

    expect(res.startup_id).toBe("123e4567-e89b-12d3-a456-426614174000");
    expect(res.panel_size).toBe(4);
    expect(res.personas).toHaveLength(4);
    expect(res.average_buying_probability_pct).toBeGreaterThan(0);
    expect(res.average_buying_probability_pct).toBeLessThan(50); // Anti-Yes-Man guard enforces realistic conservative odds
    expect(res.personas[0].archetype).toBe("Budget Hawk");
    expect(res.deterministic?.table.columns).toContain("Mom Test Verdict");
  });
});
