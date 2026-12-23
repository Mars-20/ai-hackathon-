import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { apiError } from "@/lib/api-response";
import { createServerSupabaseClient, createServiceRoleClient } from "@/lib/supabase/server";
import { checkRateLimit, resolveRateLimitKey, getClientIp } from "@/lib/rate-limit";
import { checkSkillEnabled } from "@/lib/skill-registry";
import { resolveEffectiveWorkspaceId } from "@/lib/agent-workspace";
import {
  analyzeSentiment,
  analyzeSentimentArgs,
  computeAdsRoi,
  computeAdsRoiArgs,
  computeShareOfVoice,
  computeShareOfVoiceArgs,
  detectCrisisSignal,
  detectCrisisSignalArgs,
  ingestAdsCampaign,
  ingestAdsCampaignArgs,
  monitorBrandMentionsArgs,
  scheduleMonitoringJobArgs,
} from "../../../../../../../packages/tools/media-360";

// ── Request schema ────────────────────────────────────────────────────────────

const requestSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("analyze_sentiment"), payload: analyzeSentimentArgs }),
  z.object({ action: z.literal("detect_crisis_signal"), payload: detectCrisisSignalArgs }),
  z.object({ action: z.literal("compute_share_of_voice"), payload: computeShareOfVoiceArgs }),
  z.object({ action: z.literal("ingest_ads_campaign"), payload: ingestAdsCampaignArgs }),
  z.object({ action: z.literal("compute_ads_roi"), payload: computeAdsRoiArgs }),
  z.object({ action: z.literal("monitor_brand_mentions"), payload: monitorBrandMentionsArgs }),
  z.object({ action: z.literal("schedule_monitoring_job"), payload: scheduleMonitoringJobArgs }),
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
  const skillCheck = await checkSkillEnabled(workspaceId, "media-360");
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
        message: skillCheck.reason || "Media 360 is not enabled for your workspace",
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
    route: "/api/agent/media-360",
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
  if (action === "schedule_monitoring_job" && payload.workspaceId !== workspaceId) {
    return apiError("WORKSPACE_MISMATCH", "Monitoring jobs can only be scheduled in your active workspace", { status: 403 });
  }
  const startMs = Date.now();

  try {
    let result: unknown;

    switch (action) {
      case "analyze_sentiment":
        result = analyzeSentiment(payload);
        break;

      case "detect_crisis_signal": {
        const crisisResult = detectCrisisSignal(payload);
        // L3 gate: medium/high crisis pauses auto-action
        if (crisisResult.requiresL3Approval) {
          result = {
            ...crisisResult,
            _l3Notice:
              "Crisis severity requires explicit founder/leadership approval before any public response. Auto-reply is BLOCKED.",
          };
        } else {
          result = crisisResult;
        }
        break;
      }

      case "compute_share_of_voice":
        result = computeShareOfVoice(payload);
        break;

      case "ingest_ads_campaign":
        result = ingestAdsCampaign(payload);
        break;

      case "compute_ads_roi":
        result = computeAdsRoi(payload);
        break;

      case "monitor_brand_mentions":
        // This action requires grounded_search to be called by the Planner —
        // the route returns a stub with instructions for the pipeline
        result = {
          status: "pipeline_required",
          message: "monitor_brand_mentions requires the full agent pipeline (grounded_search + analyze_sentiment). Call via /api/agent with skill=media-360.",
        };
        break;

      case "schedule_monitoring_job": {
        const jobPayload = payload;
        const { error } = await supabase.from("media_monitoring_jobs").insert({
          workspace_id: workspaceId,
          brand_name: jobPayload.brandName,
          keywords: jobPayload.keywords,
          frequency: jobPayload.frequency,
          lang: jobPayload.lang,
          is_active: true,
        });
        if (error) {
          return apiError("MONITORING_JOB_SAVE_FAILED", "The monitoring job could not be scheduled", { status: 500 });
        }
        result = { status: "scheduled", frequency: jobPayload.frequency, brandName: jobPayload.brandName };
        break;
      }
    }

    // Trace
    try {
      await createServiceRoleClient().from("trace_events").insert({
        workspace_id: workspaceId,
        tool_name: `media_360_${action}`,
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
