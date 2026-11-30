/**
 * Right to Erasure completion job (Req 11.3).
 *
 * Runs daily. Every erasure request whose hard-delete deadline has arrived is
 * processed: the soft-deleted tenant rows are removed permanently and a
 * written confirmation is recorded in the workspace audit trail.
 *
 * Schedule: 05:00 every day.
 */

import { NextResponse } from "next/server";
import {
  createErasureConfirmationSender,
  createErasureStore,
} from "@/lib/compliance/compliance-server";
import {
  buildErasureConfirmation,
  withinErasureWindow,
} from "@/lib/compliance/erasure";
import { erasureManagedTables } from "@/lib/compliance/tenant-tables";
import { createServiceRoleClient } from "@/lib/supabase/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  const header = request.headers.get("authorization") ?? "";
  const provided = header.startsWith("Bearer ") ? header.slice("Bearer ".length) : "";
  // Fail closed: an unset `CRON_SECRET` must not open the route, otherwise the
  // staged erasure never reaches its hard delete deadline.
  if (!secret || provided !== secret) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const now = new Date();
  try {
    const client = createServiceRoleClient();
    const store = createErasureStore(client, erasureManagedTables());
    const sender = createErasureConfirmationSender(client);
    const due = await store.findDue(now.toISOString());

    let completed = 0;
    let overdue = 0;
    let failed = 0;
    for (const erasure of due) {
      try {
        if (!withinErasureWindow(erasure.hardDeleteDueAt, now)) {
          // The contractual ceiling has been passed: the deletion is still due,
          // but the breach is reported instead of being hidden.
          overdue += 1;
        }
        // Retrying the staging pass repairs requests that were partially staged
        // before a database/network failure, and catches rows written before the
        // workspace lost access. The pass is idempotent: it only stamps nulls.
        const newlyStaged = erasure.status === "completed"
          ? []
          : await store.softDeleteWorkspace(
              erasure.workspaceId,
              erasure.softDeletedAt ?? now.toISOString(),
            );
        const deletedTables = [...new Set([...erasure.deletedTables, ...newlyStaged])];
        if (erasure.status !== "completed") {
          await store.markSoftDeleted(
            erasure.id,
            erasure.workspaceId,
            erasure.softDeletedAt ?? now.toISOString(),
            deletedTables,
          );
        }
        let hardDeleted: string[] = [];
        if (erasure.status !== "completed") {
          if (!await store.canHardDeleteWorkspace(erasure.workspaceId)) {
            throw new Error("erasure blocked by pending OR privacy policy");
          }
          hardDeleted = await store.hardDeleteWorkspace(erasure.workspaceId);
        }
        const allDeletedTables = [...new Set([...deletedTables, ...hardDeleted])];

        if (erasure.status !== "completed") {
          await store.markCompleted(erasure.id, erasure.workspaceId, now.toISOString(), allDeletedTables);
        }

        if (erasure.confirmationEmail) {
          const confirmation = buildErasureConfirmation({
            requestId: erasure.id,
            email: erasure.confirmationEmail,
            workspaceId: erasure.workspaceId,
            deletedTables: allDeletedTables,
            completedAt: now.toISOString(),
          });
          await sender.send(confirmation);
          await store.markConfirmationRecorded(erasure.id, now.toISOString());
        }
        completed += 1;
      } catch (err) {
        // Isolate failures so one malformed workspace cannot starve other due
        // deletions; the cron returns 500 so the scheduler records a retry.
        failed += 1;
        console.error("[cron/erasure-completion] request failed", {
          requestId: erasure.id,
          errorName: err instanceof Error ? err.name : "UnknownError",
        });
      }
    }

    const response = {
      ok: true,
      completed,
      failed,
      overdue,
      ranAt: now.toISOString(),
    };
    return NextResponse.json(response, { status: failed > 0 ? 500 : 200 });
  } catch (err) {
    console.error("[cron/erasure-completion] the erasure sweep failed", err);
    return NextResponse.json({ error: "Internal error" }, { status: 500 });
  }
}
