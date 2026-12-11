/**
 * F-042: Workflow Agent Route
 * 
 * Status: IMPLEMENTED ✅
 * 
 * This route orchestrates multi-step workflows across skills.
 * Currently supports "full-launch-workflow" which chains:
 * 1. startup-intake
 * 2. assumption-mapping
 * 3. market-research
 * 4. experiment-designer
 * 
 * Future workflows can be added by:
 * 1. Creating workflow script in packages/skills/workflows/
 * 2. Exporting WORKFLOW_SCRIPT and WORKFLOW_META constants
 * 3. Adding case to workflow resolver below
 */

import { NextRequest } from "next/server";
import { resolveAgentRequestIdentity } from "@/lib/agent/delegated-request";
import { resolveEffectiveWorkspaceId } from "@/lib/agent-workspace";
import { z } from "zod";
import { apiSuccess, apiError, apiRateLimited } from "@/lib/api-response";
import { checkRateLimit, resolveRateLimitKey, getClientIp } from "@/lib/rate-limit";
import { getCompanyContextService } from "@/lib/company-context-helper";
import {
  executeWorkflowScript,
  type WorkflowExecutionResult,
} from "../../../../../../../packages/skills/workflows/workflow-engine";
import {
  FULL_LAUNCH_WORKFLOW_SCRIPT,
  FULL_LAUNCH_WORKFLOW_META,
} from "../../../../../../../packages/skills/workflows/full-launch-workflow";

export const runtime = "nodejs";
export const maxDuration = 150;

const workflowRequestSchema = z.object({
  workspace_id: z.string().uuid(),
  startup_id: z.string().uuid(),
  workflow_name: z.string().default("full-launch-workflow"),
  timeout_ms: z.number().int().min(1000).max(120000).optional(),
});

export async function POST(req: NextRequest) {
  const identity = await resolveAgentRequestIdentity(req);
  if (!identity) return apiError("UNAUTHORIZED", "Authentication required", { status: 401 });

  // 1. Rate limiting
  const ip = getClientIp(req.headers);
  const rateKey = resolveRateLimitKey({ userId: identity.user.id, ip, route: "/api/agent/workflow" });
  const rateLimit = await checkRateLimit({ key: rateKey });
  if (rateLimit.limited) {
    return apiRateLimited(rateLimit.retryAfter);
  }

  // 2. Validate request body
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return apiError("INVALID_JSON", "Invalid JSON request body", { status: 400 });
  }

  const parseResult = workflowRequestSchema.safeParse(body);
  if (!parseResult.success) {
    return apiError("VALIDATION_ERROR", "Invalid workflow arguments", {
      status: 400,
      details: parseResult.error.flatten(),
    });
  }

  const { startup_id, workflow_name, timeout_ms } = parseResult.data;
  const workspace_id = identity.workspaceId ?? await resolveEffectiveWorkspaceId(
    identity.supabase,
    identity.user.id,
    parseResult.data.workspace_id
  );
  if (!workspace_id || (identity.workspaceId && parseResult.data.workspace_id !== identity.workspaceId)) {
    return apiError("FORBIDDEN", "Workspace access denied", { status: 403 });
  }
  const { data: startup } = await identity.supabase.from("startups")
    .select("id").eq("id", startup_id).eq("workspace_id", workspace_id).maybeSingle();
  if (!startup) return apiError("FORBIDDEN", "Company access denied", { status: 403 });

  // 3. Resolve workflow script
  let script: string;
  if (workflow_name === "full-launch-workflow") {
    script = FULL_LAUNCH_WORKFLOW_SCRIPT;
  } else {
    return apiError("UNKNOWN_WORKFLOW", `Workflow "${workflow_name}" is not registered.`, {
      status: 404,
    });
  }

  // 4. Execute workflow with abortSignal from request
  const contextService = getCompanyContextService();
  try {
    const result: WorkflowExecutionResult = await executeWorkflowScript(script, {
      workspaceId: workspace_id,
      startupId: startup_id,
      timeoutMs: timeout_ms ?? 90000,
      abortSignal: req.signal,
      contextService,
    });

    if (result.aborted) {
      return apiSuccess({
        status: "aborted",
        reason: result.reason,
        missingFields: result.missingFields,
        phases: result.phases,
        logs: result.logs,
        durationMs: result.durationMs,
      });
    }

    if (!result.success) {
      return apiError("WORKFLOW_FAILED", result.error || "Workflow failed during execution.", {
        status: 500,
        details: { logs: result.logs, phases: result.phases },
      });
    }

    return apiSuccess({
      status: "completed",
      data: result.data,
      phases: result.phases,
      logs: result.logs,
      durationMs: result.durationMs,
    });
  } catch (err: any) {
    return apiError("EXECUTION_ERROR", err?.message || "Internal error executing workflow", {
      status: 500,
    });
  }
}

export async function GET() {
  return apiSuccess({
    availableWorkflows: [FULL_LAUNCH_WORKFLOW_META],
  });
}
