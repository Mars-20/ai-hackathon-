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
          id: "assumption-100",
          statement: "Founders will pay for a validation workflow",
          category: "viability",
          riskLevel: "high",
          status: "untested",
        },
      });

      const result = await executeWorkflowScript(FULL_LAUNCH_WORKFLOW_SCRIPT, {
        workspaceId: "ws-100",
        startupId: "st-100",
        contextService: service,
      });

      expect(result.success).toBe(true);
      expect(result.data.brandVoice).toBeDefined();
      expect(result.data.landingPage?.status).toBe("simulated");
      expect(result.data.landingPage?.pageId).toBeDefined();
      expect(result.data.socialPosts?.postsGenerated).toBe(3);

      // Verify only persistent workflow data was merged into CompanyContext.
      const updatedCtx = await service.get("ws-100", "st-100");
      expect(updatedCtx.brandVoice?.toneKeywords).toContain("evidence-based");
      expect(updatedCtx.publishedLandingPage).toBeUndefined();
    });
  });
});
