import { NextResponse } from "next/server";

import { createServiceRoleClient } from "@/lib/supabase/server";
import { buildWeeklyRanges } from "@/lib/improvement/self-improvement-pipeline";
import {
  createServerSelfImprovementPipeline,
  listPackIdsWithSignals,
  listWorkspacesWithSignals,
} from "@/lib/improvement/improvement-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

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
    const { currentWeek, prevWeek } = buildWeeklyRanges(now);

    const workspaces = await listWorkspacesWithSignals(
      client,
      prevWeek.start,
      currentWeek.end
    );
    const reports: Array<{
      workspaceId: string;
      totalSignals: number;
      successRate: number;
      negativeFeedbackCount: number;
    }> = [];
    const regressions: Array<{
      packId: string;
      workspaceId: string;
      currentSuccessRate: number;
      previousSuccessRate: number;
      dropPoints: number;
    }> = [];
    const failures: Array<{ workspaceId: string; error: string }> = [];
    const concurrency = 4;

    for (let offset = 0; offset < workspaces.length; offset += concurrency) {
      const batch = workspaces.slice(offset, offset + concurrency);
      await Promise.all(batch.map(async (workspaceId) => {
        try {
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
            workspaceId,
            currentWeek.end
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
        } catch (error) {
          failures.push({
            workspaceId,
            error: error instanceof Error ? error.message : "Weekly analysis failed",
          });
        }
      }));
    }

    return NextResponse.json({
      ok: failures.length === 0,
      workspaces: workspaces.length,
      reports,
      regressions,
      failures,
      generatedAt: now.toISOString(),
    }, { status: failures.length === 0 ? 200 : 500 });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Weekly analysis failed";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
