/**
 * Monthly data-retention sweep (Req 11.2).
 *
 * Each tenant keeps its data for the window configured in
 * `tenant_customizations.data_retention_months` (6 months to 7 years). Once a
 * month this route removes the rows that fell out of the window. The audit
 * trail is deliberately excluded so compliance history survives the sweep.
 *
 * Schedule: 04:00 on the first day of every month.
 */

import { NextResponse } from "next/server";
import { createRetentionStore } from "@/lib/compliance/compliance-server";
import { buildRetentionPlan } from "@/lib/compliance/retention";
import { createServiceRoleClient } from "@/lib/supabase/server";
import { AUDIT_ACTION_TYPES } from "@/lib/workspace/audit-writer";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const CRON_SCHEDULE = "0 4 1 * *";

export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  const header = request.headers.get("authorization") ?? "";
  const provided = header.startsWith("Bearer ") ? header.slice("Bearer ".length) : "";
  // Fail closed: an unset `CRON_SECRET` must not open the route, otherwise the
  // retention job silently stops running and the data is never purged.
  if (!secret || provided !== secret) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const now = new Date();
  try {
    const client = createServiceRoleClient();
    const store = createRetentionStore(client);
    const policies = await store.listPolicies();

    let purged = 0;
    let workspaces = 0;
    for (const policy of policies) {
      const plan = buildRetentionPlan(policy, undefined, now);
      let removed = 0;
      for (const target of plan.tables) {
        removed += await store.purgeTable(target, policy.workspaceId, plan.cutoff);
      }
      purged += removed;
      workspaces += 1;
      if (removed > 0) {
        const { error } = await client.from("audit_trail").insert({
          workspace_id: policy.workspaceId,
          actor_id: "system:data-retention-cron",
          action_type: AUDIT_ACTION_TYPES.DATA_RETENTION_PURGED,
          entity_type: "retention",
          entity_id: policy.workspaceId,
          payload: {
            months: plan.months,
            cutoff: plan.cutoff,
            tables: plan.tables.map((target) => target.table),
            rows: removed,
          },
        });
        if (error) {
          throw new Error(`retention audit write failed: ${error.message}`);
        }
      }
    }

    return NextResponse.json({
      ok: true,
      workspaces,
      purged,
      ranAt: now.toISOString(),
    });
  } catch (err) {
    console.error("[cron/data-retention-cleanup] the retention sweep failed", err);
    return NextResponse.json({ error: "Internal error" }, { status: 500 });
  }
}
