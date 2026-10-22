// GET /api/cron/proactive-insights — the daily proactive insight scan.
//
// Spec: Professional AI Harness  |  Requirements: 5.3, 5.4
//
// The scan runs every day. It detects the signals of every workspace — a
// survey that lost momentum, a survey that stopped receiving answers, an
// assumption that was falsified — and reports the high-priority ones to the
// owner as an alert, within the hour of the detection.
import { NextResponse } from "next/server";

import {
  detectAndReportInsights,
  listWorkspacesForInsights,
} from "@/lib/assistant/insights-server";
import { getHermasSupervisor } from "@/lib/hermas/supervisor";
import { HERMAS_EVENT_TYPES } from "@/lib/hermas/wiring";
import { createServiceRoleClient } from "@/lib/supabase/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Every day at 03:00 (Req 5.4). */
export const CRON_SCHEDULE = "0 3 * * *";

export async function GET(request: Request): Promise<NextResponse> {
  const secret = process.env.CRON_SECRET;
  const authorization = request.headers.get("authorization") ?? "";
  const presented = authorization.replace(/^Bearer\s+/i, "").trim();
  if (!secret || presented !== secret) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const client = createServiceRoleClient();
    // The supervisor publishes through HERMAS when it is healthy and through
    // the platform's own Integration Harness when it is not — the alert must
    // reach the subscribers either way.
    const supervisor = getHermasSupervisor();
    const now = new Date();

    const workspaces = await listWorkspacesForInsights(client);
    let detected = 0;
    let reported = 0;

    for (const workspaceId of workspaces) {
      const result = await detectAndReportInsights(client, workspaceId, now);
      detected += result.detected;
      reported += result.reported;

      // A high-priority insight is a health signal of the workspace — the
      // subscribers learn about it through the Integration Harness (Req 4.5).
      if (result.reported > 0) {
        await supervisor.publishEvent({
          eventType: HERMAS_EVENT_TYPES.HEALTH_ALERT,
          workspaceId,
          payload: {
            kind: "proactive_insight",
            detected: result.detected,
            reported: result.reported,
            detectedAt: now.toISOString(),
          },
        });
      }
    }

    return NextResponse.json({
      ok: true,
      workspaces: workspaces.length,
      detected,
      reported,
      generatedAt: now.toISOString(),
    });
  } catch (error) {
    console.error("[cron/proactive-insights] scan failed", {
      error: error instanceof Error ? error.message : String(error),
    });
    return NextResponse.json({ error: "Internal error" }, { status: 500 });
  }
}
