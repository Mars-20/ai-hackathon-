import { NextResponse } from "next/server";

import { createServiceRoleClient } from "@/lib/supabase/server";
import {
  WEEK_WINDOW_MS,
  type DateRange,
} from "@/lib/improvement/self-improvement-pipeline";
import {
  createServerSelfImprovementPipeline,
  listPackIdsWithSignals,
  listWorkspacesWithSignals,
} from "@/lib/improvement/improvement-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Every Sunday at midnight (Req 6.2). */
export const CRON_SCHEDULE = "0 0 * * 0";

function buildRanges(now: Date): {
  currentWeek: DateRange;
  prevWeek: DateRange;
} {
  const currentStart = new Date(now.getTime() - WEEK_WINDOW_MS);
  const previousEnd = currentStart;
  const previousStart = new Date(previousEnd.getTime() - WEEK_WINDOW_MS);
  return {
    currentWeek: { start: currentStart, end: now },
    prevWeek: { start: previousStart, end: previousEnd },
  };
}

export async function GET(request: Request): Promise<NextResponse> {
  const secret = process.env.CRON_SECRET;
  const authorization = request.headers.get("authorization") ?? "";
  const presented = authorization.replace(/^Bearer\s+/i, "").trim();
  if (!secret || presented !== secret) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const client = createServiceRoleClient();
    const pipeline = createServerSelfImprovementPipeline(client);
    const now = new Date();
    const { currentWeek, prevWeek } = buildRanges(now);

    const workspaces = await listWorkspacesWithSignals(client);
    const reports = [];
    const regressions = [];

    for (const workspaceId of workspaces) {
      const report = await pipeline.runWeeklyAnalysis(workspaceId);
      reports.push({
        workspaceId: report.workspaceId,
        totalSignals: report.totalSignals,
        successRate: report.successRate,
        negativeFeedbackCount: report.negativeFeedbackCount,
      });

      const packIds = await listPackIdsWithSignals(
        client,
        prevWeek.start,
        workspaceId
      );
      for (const packId of packIds) {
        const diff = await pipeline.comparePerformance(
          packId,
          currentWeek,
          prevWeek,
          workspaceId
        );
        if (diff.regressed) {
          regressions.push({
            packId: diff.packId,
            workspaceId,
            currentSuccessRate: diff.currentSuccessRate,
            previousSuccessRate: diff.previousSuccessRate,
            dropPoints: diff.dropPoints,
          });
        }
      }
    }

    return NextResponse.json({
      ok: true,
      workspaces: workspaces.length,
      reports,
      regressions,
      generatedAt: now.toISOString(),
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Weekly analysis failed";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
