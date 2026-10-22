// GET /api/cron/weekly-summary — the weekly summary of every workspace.
//
// Spec: Professional AI Harness  |  Requirements: 5.6
//
// The job runs on Sunday. For each workspace it produces the summary of the
// week: what was accomplished, what is still pending and what the next
// recommendation is. The summary is stored in the continuity memory, so the
// next session of the workspace resumes with it, and the subscribers are
// notified through the Integration Harness (Req 4.5).
import { NextResponse } from "next/server";

import {
  createWeeklySummary,
  listWorkspacesForInsights,
} from "@/lib/assistant/insights-server";
import { getHermasSupervisor } from "@/lib/hermas/supervisor";
import { HERMAS_EVENT_TYPES } from "@/lib/hermas/wiring";
import { createServiceRoleClient } from "@/lib/supabase/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Every Sunday at midnight (Req 5.6). */
export const CRON_SCHEDULE = "0 0 * * 0";

/** The window the summary covers. */
export const WEEKLY_SUMMARY_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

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
    // the platform's own Integration Harness when it is not — the summary must
    // reach the subscribers either way.
    const supervisor = getHermasSupervisor();
    const now = new Date();
    const rangeStart = new Date(now.getTime() - WEEKLY_SUMMARY_WINDOW_MS);

    const workspaces = await listWorkspacesForInsights(client);
    const summaries = [];

    for (const workspaceId of workspaces) {
      const summary = await createWeeklySummary(
        client,
        workspaceId,
        rangeStart.toISOString(),
        now.toISOString()
      );
      summaries.push({
        workspaceId: summary.workspaceId,
        accomplished: summary.accomplished.length,
        pending: summary.pending.length,
        recommendation: summary.recommendation,
      });

      await supervisor.publishEvent({
        eventType: HERMAS_EVENT_TYPES.WEEKLY_SUMMARY_READY,
        workspaceId,
        payload: {
          rangeStart: summary.rangeStart,
          rangeEnd: summary.rangeEnd,
          accomplished: summary.accomplished.length,
          pending: summary.pending.length,
          recommendation: summary.recommendation,
        },
      });
    }

    return NextResponse.json({
      ok: true,
      workspaces: workspaces.length,
      summaries,
      generatedAt: now.toISOString(),
    });
  } catch (error) {
    console.error("[cron/weekly-summary] summary failed", {
      error: error instanceof Error ? error.message : String(error),
    });
    return NextResponse.json({ error: "Internal error" }, { status: 500 });
  }
}
