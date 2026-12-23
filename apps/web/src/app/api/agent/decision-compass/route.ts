import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { createServerSupabaseClient, createServiceRoleClient } from "@/lib/supabase/server";
import { checkRateLimit, resolveRateLimitKey, getClientIp } from "@/lib/rate-limit";
import { checkSkillEnabled } from "@/lib/skill-registry";
import { resolveEffectiveWorkspaceId } from "@/lib/agent-workspace";
import {
  analyzeStrategicOptions,
  analyzeStrategicOptionsArgs,
  buildOkrAlignment,
  buildOkrAlignmentArgs,
  collectStakeholderVotes,
  collectStakeholderVotesArgs,
  computeCostBenefit,
  computeCostBenefitArgs,
  runSensitivityAnalysis,
  runSensitivityAnalysisArgs,
  runSwotAnalysis,
  runSwotAnalysisArgs,
  simulateMonteCarlo,
  simulateMonteCarloArgs,
  trackDecisionOutcome,
  trackDecisionOutcomeArgs,
} from "../../../../../../../packages/tools/decision-compass";

// ── Request schema ────────────────────────────────────────────────────────────

const requestSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("analyze_strategic_options"), payload: analyzeStrategicOptionsArgs, lang: z.enum(["ar", "en"]).default("en") }),
  z.object({ action: z.literal("run_swot_analysis"), payload: runSwotAnalysisArgs, lang: z.enum(["ar", "en"]).default("en") }),
  z.object({ action: z.literal("build_okr_alignment"), payload: buildOkrAlignmentArgs, lang: z.enum(["ar", "en"]).default("en") }),
  z.object({ action: z.literal("compute_cost_benefit"), payload: computeCostBenefitArgs, lang: z.enum(["ar", "en"]).default("en") }),
  z.object({ action: z.literal("run_sensitivity_analysis"), payload: runSensitivityAnalysisArgs, lang: z.enum(["ar", "en"]).default("en") }),
  z.object({ action: z.literal("collect_stakeholder_votes"), payload: collectStakeholderVotesArgs, lang: z.enum(["ar", "en"]).default("en") }),
  z.object({ action: z.literal("track_decision_outcome"), payload: trackDecisionOutcomeArgs, lang: z.enum(["ar", "en"]).default("en") }),
  z.object({ action: z.literal("simulate_monte_carlo"), payload: simulateMonteCarloArgs, lang: z.enum(["ar", "en"]).default("en") }),
]);

// ── POST handler ──────────────────────────────────────────────────────────────

export async function POST(req: NextRequest) {
  // Auth gate
  const supabase = await createServerSupabaseClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  // Resolve workspace
  const workspaceId = await resolveEffectiveWorkspaceId(supabase, user.id, "");
  if (!workspaceId) {
    return NextResponse.json({ error: "No workspace found" }, { status: 400 });
  }

  // Skill enablement check
  const skillCheck = await checkSkillEnabled(workspaceId, "decision-compass");
  if (skillCheck.available === false) {
    return NextResponse.json(
      { error: "Skill entitlement service unavailable", code: "SKILL_CHECK_UNAVAILABLE", retryAfter: 30 },
      { status: 503, headers: { "Retry-After": "30" } }
    );
  }
  if (!skillCheck.enabled) {
    return NextResponse.json(
      {
        error: "Skill not enabled",
        message: skillCheck.reason || "Decision Compass is not enabled for your workspace",
        action: "enable_skill",
        settingsUrl: "/settings/skills",
      },
      { status: 403 }
    );
  }

  // Rate limit by user ID
  const rateLimitKey = resolveRateLimitKey({
    userId: user.id,
    ip: getClientIp(req.headers),
    route: "/api/agent/decision-compass",
  });
  const rl = await checkRateLimit({ key: rateLimitKey });
  if (rl.limited) {
    return NextResponse.json(
      { error: "Rate limit exceeded", retryAfter: rl.retryAfter },
      { status: 429 }
    );
  }

  // Parse and validate
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const parsed = requestSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Validation error", details: parsed.error.flatten() },
      { status: 400 }
    );
  }

  const { action, payload } = parsed.data;
  const startMs = Date.now();

  try {
    let result: unknown;

    switch (action) {
      case "analyze_strategic_options":
        result = analyzeStrategicOptions(payload);
        break;
      case "run_swot_analysis":
        result = runSwotAnalysis(payload);
        break;
      case "build_okr_alignment":
        result = buildOkrAlignment(payload);
        break;
      case "compute_cost_benefit":
        result = computeCostBenefit(payload);
        break;
      case "run_sensitivity_analysis":
        result = runSensitivityAnalysis(payload);
        break;
      case "collect_stakeholder_votes":
        // L3: surface result for human review — verdict requires authorized decision-maker confirmation
        result = {
          ...collectStakeholderVotes(payload),
          _l3Notice: "Stakeholder votes surfaced for founder/leadership review. Verdict must be confirmed by an authorized decision-maker.",
        };
        break;
      case "track_decision_outcome":
        result = trackDecisionOutcome(payload);
        break;
      case "simulate_monte_carlo":
        result = simulateMonteCarlo(payload);
        break;
    }

    // Write trace event
    try {
      await createServiceRoleClient().from("trace_events").insert({
        workspace_id: workspaceId,
        tool_name: `decision_compass_${action}`,
        input_summary: action,
        result_summary: "ok",
        cost_usd: 0,
        latency_ms: Date.now() - startMs,
        user_id: user.id,
      }).throwOnError();
    } catch {
      // Trace persistence is best-effort and must not fail the tool response.
    }

    return NextResponse.json({ result });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Internal error";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
