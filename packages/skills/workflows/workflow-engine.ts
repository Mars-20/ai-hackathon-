/**
 * WorkflowEngine — DSH workflow execution runner.
 *
 * Implements the execution runtime for DSH-pattern multi-agent workflows
 * (such as full-launch-workflow.ts).
 *
 * Primitives exposed to workflow scripts:
 *   - agent(prompt, options?)
 *   - pipeline(items, ...stages)
 *   - parallel(thunks)
 *   - phase(title)
 *   - log(message)
 *   - args: { workspaceId, startupId }
 */

import type { CompanyContextService } from "../../context/company-context-service";

export interface WorkflowPhaseEvent {
  title: string;
  timestamp: string;
}

export interface WorkflowLogEvent {
  message: string;
  timestamp: string;
}

export interface WorkflowExecutionContext {
  workspaceId: string;
  startupId: string;
  abortSignal?: AbortSignal;
  timeoutMs?: number;
  agentDispatcher?: (prompt: string, options?: any) => Promise<any>;
  contextService?: CompanyContextService;
}

export interface WorkflowExecutionResult<T = any> {
  success: boolean;
  data?: T;
  aborted?: boolean;
  reason?: string;
  missingFields?: string[];
  phases: WorkflowPhaseEvent[];
  logs: WorkflowLogEvent[];
  durationMs: number;
  error?: string;
}

export class WorkflowTimeoutError extends Error {
  constructor(timeoutMs: number) {
    super(`Workflow execution timed out after ${timeoutMs}ms.`);
    this.name = "WorkflowTimeoutError";
  }
}

export class WorkflowAbortError extends Error {
  constructor(reason?: string) {
    super(`Workflow execution aborted: ${reason || "User aborted"}`);
    this.name = "WorkflowAbortError";
  }
}

/**
 * Creates a default agent dispatcher that resolves prompts against CompanyContextService
 * and deterministic mock/tool responses if no external AI agent is plugged in.
 */
export function createDefaultAgentDispatcher(
  contextService?: CompanyContextService,
  workspaceId?: string,
  startupId?: string
) {
  return async (prompt: string, _options?: any): Promise<any> => {
    // 1. Context validation check
    if (prompt.includes("Check CompanyContext")) {
      if (!contextService || !workspaceId || !startupId) {
        return { ready: true };
      }
      const ctx = await contextService.get(workspaceId, startupId);
      const missing: string[] = [];
      if (!ctx.decisionMemo?.validatedValueProp) {
        missing.push("decisionMemo.validatedValueProp");
      }
      if (!ctx.startupProfile?.targetCustomer) {
        missing.push("startupProfile.targetCustomer");
      }
      if (missing.length > 0) {
        return { ready: false, missingFields: missing };
      }
      return { ready: true };
    }

    // 2. Social Media: Brand voice & content calendar
    if (prompt.includes("social-media-agent") && prompt.includes("extract_brand_voice")) {
      const brandVoice = {
        toneKeywords: ["bold", "evidence-based", "clear"],
        avoidKeywords: ["synergy", "paradigm", "disruptive"],
        writingSample: "Building startups with real validation.",
        languagePreference: "english" as const,
        sample_posts: [],
        extracted_at: new Date().toISOString(),
      };

      if (contextService && workspaceId && startupId) {
        await contextService.merge(workspaceId, startupId, {
          brandVoice,
        });
      }

      return {
        brandVoice,
        calendarBuilt: true,
        weeks: 4,
        postsPerWeek: 3,
      };
    }

    // 3. Landing page generation
    if (prompt.includes("landing-page-agent") && prompt.includes("generate_landing_page")) {
      const pageId = "11111111-1111-1111-1111-111111111111";
      if (contextService && workspaceId && startupId) {
        await contextService.merge(workspaceId, startupId, {
          publishedLandingPage: {
            pageId,
            url: `https://preview.ai-os.dev/p/${pageId}`,
            heroHeadline: "Validated Value Prop for Early Adopters",
            heroCta: "Join Waitlist",
            publishedAt: new Date().toISOString(),
            activeVariant: "A",
          },
        });
      }
      return { pageId, status: "generated" };
    }

    // 4. Social post generation
    if (prompt.includes("social-media-agent") && prompt.includes("generate_platform_post")) {
      return { postsGenerated: 3, platform: "linkedin" };
    }

    // 5. HR interview question bank
    if (prompt.includes("hr-interview-agent") && prompt.includes("build_question_bank")) {
      if (contextService && workspaceId && startupId) {
        const ctx = await contextService.get(workspaceId, startupId);
        if (!ctx.openRoles || ctx.openRoles.length === 0) {
          return { skipped: true };
        }
        return { banksBuilt: ctx.openRoles.length };
      }
      return { skipped: true };
    }

    // Generic fallback response
    return { ok: true, prompt };
  };
}

/**
 * Executes a DSH workflow script in a controlled, isolated async environment.
 */
export async function executeWorkflowScript<T = any>(
  script: string,
  context: WorkflowExecutionContext
): Promise<WorkflowExecutionResult<T>> {
  const startTime = Date.now();
  const phases: WorkflowPhaseEvent[] = [];
  const logs: WorkflowLogEvent[] = [];
  const timeoutMs = context.timeoutMs ?? 60000;

  const phase = (title: string) => {
    if (context.abortSignal?.aborted) {
      throw new WorkflowAbortError(context.abortSignal.reason);
    }
    phases.push({ title, timestamp: new Date().toISOString() });
  };

  const log = (message: string) => {
    logs.push({ message, timestamp: new Date().toISOString() });
  };

  const dispatcher =
    context.agentDispatcher ??
    createDefaultAgentDispatcher(
      context.contextService,
      context.workspaceId,
      context.startupId
    );

  const agent = async (prompt: string, options?: any) => {
    if (context.abortSignal?.aborted) {
      throw new WorkflowAbortError(context.abortSignal.reason);
    }
    return await dispatcher(prompt, options);
  };

  const parallel = async <R = any>(thunks: Array<() => Promise<R>>): Promise<R[]> => {
    if (context.abortSignal?.aborted) {
      throw new WorkflowAbortError(context.abortSignal.reason);
    }
    return Promise.all(thunks.map((fn) => fn()));
  };

  const pipeline = async <R = any>(items: any[], ...stages: Array<(arg: any) => any>): Promise<R> => {
    let current: any = items;
    for (const stage of stages) {
      if (context.abortSignal?.aborted) {
        throw new WorkflowAbortError(context.abortSignal.reason);
      }
      current = await stage(current);
    }
    return current;
  };

  const args = {
    workspaceId: context.workspaceId,
    startupId: context.startupId,
  };

  // Compile the workflow function
  // We use the AsyncFunction constructor to safely evaluate the JS body
  const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
  const runner = new AsyncFunction(
    "phase",
    "log",
    "agent",
    "parallel",
    "pipeline",
    "args",
    script
  );

  let timer: NodeJS.Timeout | undefined;
  const timeoutPromise = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new WorkflowTimeoutError(timeoutMs)), timeoutMs);
  });

  try {
    const executionPromise = runner(phase, log, agent, parallel, pipeline, args);
    const result = await Promise.race([executionPromise, timeoutPromise]);
    clearTimeout(timer);

    const isAborted = Boolean(result && typeof result === "object" && (result as any).aborted);

    return {
      success: !isAborted,
      data: result,
      aborted: isAborted,
      reason: isAborted ? (result as any).reason : undefined,
      missingFields: isAborted ? (result as any).missingFields : undefined,
      phases,
      logs,
      durationMs: Date.now() - startTime,
    };
  } catch (err: any) {
    clearTimeout(timer);
    return {
      success: false,
      aborted: err instanceof WorkflowAbortError,
      reason: err?.message,
      phases,
      logs,
      durationMs: Date.now() - startTime,
      error: err?.message || String(err),
    };
  }
}
