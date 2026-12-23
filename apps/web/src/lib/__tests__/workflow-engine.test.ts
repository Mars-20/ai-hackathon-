import { describe, it, expect, vi } from "vitest";
import {
  executeWorkflowScript,
  createDefaultAgentDispatcher,
} from "../../../../../packages/skills/workflows/workflow-engine";
import {
  FULL_LAUNCH_WORKFLOW_SCRIPT,
  FULL_LAUNCH_WORKFLOW_META,
} from "../../../../../packages/skills/workflows/full-launch-workflow";
import { CompanyContextService } from "../../../../../packages/context/company-context-service";
import type { ContextStore, ContextRow } from "../../../../../packages/context/company-context-service";

class InMemoryContextStore implements ContextStore {
  private data: Map<string, ContextRow> = new Map();

  async upsertContext(row: ContextRow) {
    this.data.set(`${row.workspace_id}:${row.startup_id}`, row);
    return { error: null };
  }

  async fetchContext(workspaceId: string, startupId: string) {
    const row = this.data.get(`${workspaceId}:${startupId}`) || null;
    return { data: row, error: null };
  }
}

describe("WorkflowEngine Runner", () => {
  it("executes basic script with phases and logs", async () => {
    const script = `
      phase("Step 1");
      log("Doing work");
      const res = await agent("ping");
      phase("Step 2");
      return { done: true, reply: res };
    `;

    const result = await executeWorkflowScript(script, {
      workspaceId: "ws-1",
      startupId: "st-1",
      agentDispatcher: async (prompt) => `pong for ${prompt}`,
    });

    expect(result.success).toBe(true);
    expect(result.phases.map((p) => p.title)).toEqual(["Step 1", "Step 2"]);
    expect(result.logs.map((l) => l.message)).toEqual(["Doing work"]);
    expect(result.data).toEqual({ done: true, reply: "pong for ping" });
  });

  it("executes parallel and pipeline primitives correctly", async () => {
    const script = `
      phase("Parallel test");
      const results = await parallel([
        () => Promise.resolve(10),
        () => Promise.resolve(20),
      ]);
      const piped = await pipeline([1, 2, 3], (arr) => arr.map(x => x * 2));
      return { results, piped };
    `;

    const result = await executeWorkflowScript(script, {
      workspaceId: "ws-1",
      startupId: "st-1",
    });

    expect(result.success).toBe(true);
    expect(result.data).toEqual({
      results: [10, 20],
      piped: [2, 4, 6],
    });
  });

  it("handles script timeout properly", async () => {
    const script = `
      await new Promise(res => setTimeout(res, 200));
      return { ok: true };
    `;

    const result = await executeWorkflowScript(script, {
      workspaceId: "ws-1",
      startupId: "st-1",
      timeoutMs: 50,
    });

    expect(result.success).toBe(false);
    expect(result.error).toContain("timed out");
  });

  it("respects AbortSignal", async () => {
    const controller = new AbortController();
    const script = `
      phase("Phase 1");
      await new Promise(res => setTimeout(res, 50));
      phase("Phase 2");
      return { ok: true };
    `;

    setTimeout(() => controller.abort("User clicked stop"), 20);

    const result = await executeWorkflowScript(script, {
      workspaceId: "ws-1",
      startupId: "st-1",
      abortSignal: controller.signal,
    });

    expect(result.success).toBe(false);
    expect(result.aborted).toBe(true);
  });

  describe("Full Launch Workflow execution", () => {
    it("aborts when validation data is missing in CompanyContext", async () => {
      const store = new InMemoryContextStore();
      const service = new CompanyContextService(store);

      const result = await executeWorkflowScript(FULL_LAUNCH_WORKFLOW_SCRIPT, {
        workspaceId: "ws-100",
        startupId: "st-100",
        contextService: service,
      });

      expect(result.success).toBe(false);
      expect(result.aborted).toBe(true);
      expect(result.missingFields).toContain("decisionMemo.validatedValueProp");
      expect(result.missingFields).toContain("startupProfile.targetCustomer");
    });

    it("succeeds when validation data is present in CompanyContext", async () => {
      const store = new InMemoryContextStore();
      const service = new CompanyContextService(store);

      // Seed valid context
      await service.merge("ws-100", "st-100", {
        startupProfile: {
          workspaceId: "ws-100",
          startupId: "st-100",
          name: "Acme AI",
          oneLiner: "Validation AI for founders",
          domain: "saas",
          targetCustomer: {
            persona: "Startup founder",
            context: "Pre-seed phase",
            hairOnFirePain: "Building without validation",
            currentWorkaround: "Manual surveys",
          },
          stage: "idea",
          businessModel: {
            archetype: "vertical_saas",
            revenueMechanic: "Subscription",
            pricingHypothesis: "$49/month",
          },
        },
        decisionMemo: {
          verdict: "go",
          confidence: "high",
          racsScore: 0.85,
          validatedValueProp: "Validated B2B founder copilot reducing waste by 80%",
          createdAt: new Date().toISOString(),
        },
        riskyAssumption: {
          id: "risk-1",
          statement: "Founders build features without customer evidence",
          category: "desirability",
          riskLevel: "high",
          status: "untested",
        },
      });

      // Explicit fake dispatcher: production actions (landing/social) require a
      // real adapter by design; the engine default returns 'unsupported'.
      const fakeDispatcher = async (prompt: string): Promise<unknown> => {
        if (prompt.includes("Check CompanyContext")) {
          const ctx = await service.get("ws-100", "st-100");
          const missingFields = [
            ...(!ctx.decisionMemo?.validatedValueProp?.trim()
              ? ["decisionMemo.validatedValueProp"]
              : []),
            ...(!ctx.startupProfile?.targetCustomer
              ? ["startupProfile.targetCustomer"]
              : []),
            ...(!ctx.riskyAssumption?.statement?.trim()
              ? ["riskyAssumption.statement"]
              : []),
          ];
          return missingFields.length
            ? { ready: false, missingFields }
            : { ready: true };
        }
        if (prompt.includes("extract_brand_voice")) {
          const brandVoice = {
            toneKeywords: ["evidence-based", "clear"],
            avoidKeywords: ["hype"],
            writingSample: "",
            languagePreference: "english" as const,
            sample_posts: [],
            extracted_at: "2026-12-19T00:00:00.000Z",
          };
          await service.merge("ws-100", "st-100", { brandVoice });
          return {
            toneKeywords: brandVoice.toneKeywords,
            brandVoice,
            calendarBuilt: true,
            weeks: 4,
            postsPerWeek: 3,
          };
        }
        if (
          prompt.includes("landing-page-agent") &&
          prompt.includes("generate_landing_page")
        ) {
          const publishedLandingPage = {
            pageId: "test-page-1",
            url: "https://preview.ai-os.dev/p/test-page-1",
            heroHeadline: "Test headline",
            heroCta: "Join the Waitlist",
            activeVariant: "A" as const,
          };
          await service.merge("ws-100", "st-100", { publishedLandingPage });
          return { status: "draft", ...publishedLandingPage };
        }
        if (prompt.includes("generate_platform_post")) {
          return { postsGenerated: 3, platform: "linkedin" };
        }
        if (prompt.includes("build_question_bank")) {
          return { skipped: true };
        }
        return { ok: true, prompt };
      };

      const result = await executeWorkflowScript(FULL_LAUNCH_WORKFLOW_SCRIPT, {
        workspaceId: "ws-100",
        startupId: "st-100",
        contextService: service,
        agentDispatcher: fakeDispatcher,
      });

      expect(result.success).toBe(true);
      expect(result.data.brandVoice).toBeDefined();
      expect(result.data.landingPage?.pageId).toBeDefined();
      expect(result.data.socialPosts?.postsGenerated).toBe(3);

      // Verify CompanyContext was updated with brandVoice and landing page
      const updatedCtx = await service.get("ws-100", "st-100");
      expect(updatedCtx.brandVoice?.toneKeywords).toContain("evidence-based");
      expect(updatedCtx.publishedLandingPage?.url).toContain("preview.ai-os.dev");
    });
  });
});
