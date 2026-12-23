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
import { z } from "zod";
import { apiSuccess, apiError, apiRateLimited } from "@/lib/api-response";
import { checkRateLimit, resolveRateLimitKey, getClientIp } from "@/lib/rate-limit";
import { getCompanyContextService } from "@/lib/company-context-helper";
import { createServerSupabaseClient, createServiceRoleClient } from "@/lib/supabase/server";
import { detectLanguageFromText } from "@/lib/agent/ui-adapter";
import type { LandingPageSection } from "../../../../../../../packages/tools/landing-page";
import {
  executeWorkflowScript,
  type WorkflowExecutionResult,
} from "../../../../../../../packages/skills/workflows/workflow-engine";
import {
  FULL_LAUNCH_WORKFLOW_SCRIPT,
  FULL_LAUNCH_WORKFLOW_META,
} from "../../../../../../../packages/skills/workflows/full-launch-workflow";

const workflowRequestSchema = z.object({
  workspace_id: z.string().uuid(),
  startup_id: z.string().uuid(),
  workflow_name: z.string().default("full-launch-workflow"),
  timeout_ms: z.number().int().min(1000).max(120000).optional(),
});

export async function POST(req: NextRequest) {
  // Authenticate before rate limiting or resolving tenant supplied identifiers.
  const userClient = await createServerSupabaseClient();
  const { data: { user } } = await userClient.auth.getUser();
  if (!user) return apiError("UNAUTHORIZED", "Authentication required", { status: 401 });

  // 1. Rate limiting
  const ip = getClientIp(req.headers);
  const rateKey = resolveRateLimitKey({ userId: user.id, ip, route: "/api/agent/workflow" });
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

  const { workspace_id, startup_id, workflow_name, timeout_ms } = parseResult.data;

  const admin = createServiceRoleClient();
  const { data: startup } = await admin.from("startups")
    .select("id, workspace_id, owner_id")
    .eq("id", startup_id).eq("workspace_id", workspace_id).maybeSingle();
  if (!startup) return apiError("STARTUP_NOT_FOUND", "Startup not found in this workspace", { status: 404 });
  if (startup.owner_id !== user.id) {
    const { data: membership } = await userClient.from("workspace_members")
      .select("role").eq("workspace_id", workspace_id).eq("user_id", user.id).maybeSingle();
    if (!membership || !["owner", "admin", "manager", "member"].includes(membership.role)) {
      return apiError("FORBIDDEN", "You cannot run workflows for this workspace", { status: 403 });
    }
  }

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
    const workflowDispatcher = async (prompt: string, options?: unknown) => {
      if (prompt.includes("Check CompanyContext")) {
        const ctx = await contextService.get(workspace_id, startup_id);
        const missingFields = [
          ...(!ctx.decisionMemo?.validatedValueProp?.trim() ? ["decisionMemo.validatedValueProp"] : []),
          ...(!ctx.startupProfile?.targetCustomer ? ["startupProfile.targetCustomer"] : []),
          ...(!ctx.riskyAssumption?.statement?.trim() ? ["riskyAssumption.statement"] : []),
        ];
        return missingFields.length ? { ready: false, missingFields } : { ready: true };
      }
      if (prompt.includes("landing-page-agent") && prompt.includes("generate_landing_page")) {
        const context = await contextService.get(workspace_id, startup_id);
        const validatedValueProp = context.decisionMemo?.validatedValueProp?.trim();
        const target = context.startupProfile?.targetCustomer;
        const riskyAssumption = context.riskyAssumption?.statement?.trim();
        if (!validatedValueProp || !target || !riskyAssumption) {
          const missingFields = [
            ...(!validatedValueProp ? ["decisionMemo.validatedValueProp"] : []),
            ...(!target ? ["startupProfile.targetCustomer"] : []),
            ...(!riskyAssumption ? ["riskyAssumption.statement"] : []),
          ];
          return { status: "blocked", reason: "Required validated CompanyContext fields are missing", missingFields };
        }
        const language = detectLanguageFromText(context.brandVoice?.languagePreference, validatedValueProp);
        const direction = language === "arabic" ? "rtl" : "ltr";
        const icp = [target.persona, target.context, target.hairOnFirePain].filter(Boolean).join(" — ");
        const ar = language === "arabic";
        const unresolvedObjection = context.rankedAssumptions?.find((assumption) =>
          assumption.status === "untested" || assumption.status === "partially_supported"
        )?.statement;
        const sections: LandingPageSection[] = [
          { sectionType: "hero", headline: validatedValueProp, bodyText: ar ? `مصمم لـ ${icp}. نختبر: ${riskyAssumption}` : `Designed for ${icp}. Testing: ${riskyAssumption}`, ctaLabel: ar ? "انضم لقائمة الانتظار" : "Join the Waitlist", ctaUrl: "#signup", layoutNotes: `${direction.toUpperCase()} responsive layout` },
          { sectionType: "problem", headline: ar ? "التحدي" : "The challenge", bodyText: target.hairOnFirePain, layoutNotes: "Exact customer pain language" },
          { sectionType: "solution", headline: ar ? "الحل" : "The approach", bodyText: validatedValueProp, layoutNotes: "No unvalidated product claims" },
          { sectionType: "social_proof", headline: ar ? "ما نعرفه حتى الآن" : "What we know so far", bodyText: ar ? "ستظهر هنا إشارات موثقة من العملاء عند توفرها." : "Verified customer evidence will appear here when available.", layoutNotes: "Do not invent testimonials" },
          { sectionType: "cta", headline: ar ? "ابدأ الخطوة التالية" : "Take the next step", bodyText: ar ? "سجل اهتمامك لتلقي التحديثات." : "Sign up to receive updates.", ctaLabel: ar ? "انضم لقائمة الانتظار" : "Join the Waitlist", ctaUrl: "#signup", layoutNotes: "Consent-based email capture" },
          { sectionType: "faq", headline: ar ? "ما تحتاج إلى معرفته" : "What you should know", bodyText: unresolvedObjection ?? (ar ? "سنضيف إجابات إضافية بعد التحقق منها." : "We will add more answers as details are validated."), layoutNotes: "Responsive disclosure" },
        ];
        const pageId = crypto.randomUUID();
        const { error } = await admin.from("landing_pages").insert({
          id: pageId, workspace_id, startup_id, url: null, hero_headline: validatedValueProp,
          hero_cta: ar ? "انضم لقائمة الانتظار" : "Join the Waitlist", sections_json: sections,
          component_code: null, active_variant: "A", language, layout_direction: direction,
          cta_goal: "waitlist_signup", published_at: null,
        });
        if (error) throw new Error("Could not save the landing page draft");
        await contextService.merge(workspace_id, startup_id, {
          publishedLandingPage: { pageId, url: "", heroHeadline: validatedValueProp,
            heroCta: ar ? "انضم لقائمة الانتظار" : "Join the Waitlist", status: "draft", activeVariant: "A" },
        });
        return { pageId, status: "draft", url: null };
      }
      void options;
      return { status: "unsupported", reason: "No production adapter is configured for this workflow action" };
    };
    const result: WorkflowExecutionResult = await executeWorkflowScript(script, {
      workspaceId: workspace_id,
      startupId: startup_id,
      timeoutMs: timeout_ms ?? 90000,
      abortSignal: req.signal,
      contextService,
      agentDispatcher: workflowDispatcher,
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
      status: result.data?.status === "partial" ? "partial" : "completed",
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
