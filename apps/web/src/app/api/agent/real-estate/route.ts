import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { createServerSupabaseClient, createServiceRoleClient } from "@/lib/supabase/server";
import { checkRateLimit, resolveRateLimitKey, getClientIp } from "@/lib/rate-limit";
import { checkSkillEnabled } from "@/lib/skill-registry";
import { resolveEffectiveWorkspaceId } from "@/lib/agent-workspace";
import {
  aggregateValuation,
  aggregateValuationArgs,
  assessInvestmentRisk,
  assessInvestmentRiskArgs,
  computeCapRateValue,
  computeCapRateValueArgs,
  computeCmaValue,
  computeCmaValueArgs,
  computeDcfValue,
  computeDcfValueArgs,
  computeReplacementCost,
  computeReplacementCostArgs,
  findComparablesArgs,
} from "../../../../../../../packages/tools/real-estate";

// ── Request schema ────────────────────────────────────────────────────────────

const requestSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("find_comparables"),        payload: findComparablesArgs }),
  z.object({ action: z.literal("compute_cma_value"),       payload: computeCmaValueArgs }),
  z.object({ action: z.literal("compute_cap_rate_value"),  payload: computeCapRateValueArgs }),
  z.object({ action: z.literal("compute_dcf_value"),       payload: computeDcfValueArgs }),
  z.object({ action: z.literal("compute_replacement_cost"),payload: computeReplacementCostArgs }),
  z.object({ action: z.literal("aggregate_valuation"),     payload: aggregateValuationArgs }),
  z.object({ action: z.literal("assess_investment_risk"),  payload: assessInvestmentRiskArgs }),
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
  const skillCheck = await checkSkillEnabled(workspaceId, "real-estate-valuation");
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
        message: skillCheck.reason || "Real Estate Valuation is not enabled for your workspace",
        action: "enable_skill",
        settingsUrl: "/settings/skills",
      },
      { status: 403 }
    );
  }

  // Rate limit
  const rateLimitKey = resolveRateLimitKey({
    userId: user.id,
    ip: getClientIp(req.headers),
    route: "/api/agent/real-estate",
  });
  const rl = await checkRateLimit({ key: rateLimitKey });
  if (rl.limited) {
    return NextResponse.json(
      { error: "Rate limit exceeded", retryAfter: rl.retryAfter },
      { status: 429 }
    );
  }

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
      case "find_comparables":
        // Requires grounded_search — returns pipeline stub
        result = {
          status: "pipeline_required",
          message:
            "find_comparables requires grounded_search + fetch_page verification. Call via /api/agent with skill=real-estate-valuation.",
        };
        break;

      case "compute_cma_value":
        result = computeCmaValue(payload);
        break;

      case "compute_cap_rate_value":
        result = computeCapRateValue(payload);
        break;

      case "compute_dcf_value":
        result = computeDcfValue(payload);
        break;

      case "compute_replacement_cost":
        result = computeReplacementCost(payload);
        break;

      case "aggregate_valuation": {
        const agg = aggregateValuation(payload);
        // Add low-confidence disclaimer
        const disclaimer =
          agg.confidence === "low"
            ? "This valuation is indicative only due to insufficient grounded market data. Professional appraisal by a licensed valuator is recommended before any financial commitment."
            : null;
        result = { ...agg, disclaimer };
        break;
      }

      case "assess_investment_risk":
        result = assessInvestmentRisk(payload);
        break;
    }

    // Trace
    try {
      await createServiceRoleClient()
        .from("trace_events")
        .insert({
        workspace_id: workspaceId,
        tool_name: `real_estate_${action}`,
        input_summary: action,
        result_summary: action === "find_comparables" ? "pipeline_required" : "ok",
        cost_usd: 0,
        latency_ms: Date.now() - startMs,
        user_id: user.id,
        })
        .throwOnError();
    } catch {
      // Trace persistence is best-effort and must not fail the tool response.
    }

    return NextResponse.json({ result });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Internal error";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
