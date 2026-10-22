/**
 * Right to Erasure completion job (Req 11.3).
 *
 * Runs daily. Every erasure request whose hard-delete deadline has arrived is
 * processed: the soft-deleted tenant rows are removed permanently and the
 * written confirmation is delivered to the requester.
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
export const CRON_SCHEDULE = "0 5 * * *";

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
    for (const erasure of due) {
      if (!withinErasureWindow(erasure.hardDeleteDueAt, now)) {
        // The contractual ceiling has been passed: the deletion is still due,
        // but the breach is reported instead of being hidden.
        overdue += 1;
      }
      const deletedTables = await store.hardDeleteWorkspace(erasure.workspaceId);
      await store.markCompleted(erasure.id, now.toISOString(), deletedTables);

      if (erasure.confirmationEmail) {
        const confirmation = buildErasureConfirmation({
          email: erasure.confirmationEmail,
          workspaceId: erasure.workspaceId,
          deletedTables,
          completedAt: now.toISOString(),
        });
        await sender.send(confirmation);
        await store.markConfirmed(erasure.id, now.toISOString());
      }
      completed += 1;
    }

    return NextResponse.json({
      ok: true,
      completed,
      overdue,
      ranAt: now.toISOString(),
    });
  } catch (err) {
    console.error("[cron/erasure-completion] the erasure sweep failed", err);
    return NextResponse.json({ error: "Internal error" }, { status: 500 });
  }
}
