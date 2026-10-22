// Daily hard delete of the long-term memory embeddings (Professional AI Harness,
// Phase 5, task 5.3).
//
// The Right to Forget flow is two staged: a soft delete marks the embeddings
// immediately so they can no longer be retrieved, and this cron removes the
// rows themselves once the grace period of 24 hours has passed (Req 5.9).
//
// Schedule: daily at 03:00 UTC. The deployment has to register the cron job
// for this path; the schedule is exported as `CRON_SCHEDULE` so the
// registration and the route can never drift apart.
//
// GET /api/cron/hard-delete-embeddings -> 200 {ok, deleted, cutoff, ranAt}
// A missing or wrong `CRON_SECRET` is rejected with 401.

import { NextResponse } from "next/server";

import { createServiceRoleClient } from "@/lib/supabase/server";
import {
  createSupabaseMemoryStore,
} from "@/lib/continuity/continuity-server";
import {
  HARD_DELETE_GRACE_MS,
  hardDeleteExpiredEmbeddings,
} from "@/lib/continuity/continuity-layer";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** The schedule this route is registered with. */
export const CRON_SCHEDULE = "0 3 * * *";

export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  const provided = request.headers
    .get("authorization")
    ?.replace(/^Bearer\s+/i, "")
    .trim();

  // Fail closed: an unset `CRON_SECRET` must not open the route, otherwise the
  // embeddings that were promised to be deleted stay in the database.
  if (!secret || provided !== secret) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const now = new Date();
  const client = createServiceRoleClient();
  const store = createSupabaseMemoryStore(client);

  try {
    const deleted = await hardDeleteExpiredEmbeddings(store, now);
    return NextResponse.json({
      ok: true,
      deleted,
      graceMs: HARD_DELETE_GRACE_MS,
      ranAt: now.toISOString(),
    });
  } catch (error) {
    console.error("[cron/hard-delete-embeddings] the hard delete failed", error);
    return NextResponse.json({ error: "Internal error" }, { status: 500 });
  }
}
