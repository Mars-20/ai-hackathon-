// ─────────────────────────────────────────────────────────────────────────────
// GET /api/reports/[startupId]/export?format=csv
// Per-startup founder-report CSV export. Thin route: validate params → auth
// → workspace-membership gate → workspace-scoped detail read (same select
// shape as history detail mode + scorecard) → section-tagged rows.
//
// Gate mirrors /api/history exactly (auth + workspace membership, no
// entitlement check): foreign-or-missing id → 404 NOT_FOUND JSON, never 403,
// never leak existence. Errors: 401 unauthenticated, 400 invalid startupId
// or format.
//
// CSV contract (spec §3): stable English headers (section,item,field,value),
// UTF-8 BOM first (Arabic Excel requires it), localized values following the
// history-page precedent (formatNumber-style numbers, ar-EG-u-nu-latn/en-US
// dates by locale), filename report-<first-8-of-startup-id>.csv. The
// scorecard block shows the latest decision WITH a non-null scorecard,
// labeled with that decision's date; omitted when null everywhere. Footer
// carries grounding summary counts computed from persisted
// grounding_status/quarantined_at rows only — run verifier stats (SSE-only)
// are explicitly excluded and must never appear here.
// ─────────────────────────────────────────────────────────────────────────────
import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { workspaceIdSchema } from "@/lib/validation";
import { toCsvLine } from "@/lib/csv";
import { resolveLocale, buildRows, FILENAME_PREFIX } from "@/lib/reports-csv";
import type { StartupDetail } from "@/lib/reports-csv";

// Detail child selects mirror history detail mode exactly, plus the persisted
// scorecard on both decisions embeds (the ladder must stay consistent).
const detailChildSelectFull = `decisions(id, verdict, confidence, rationale, next_experiment, evidence_ids, sample_size, created_at, scorecard),
        experiments(id, type, status, design, created_at),
        assumptions(id, statement, category, risk_level, status, reasoning, created_at),
        evidence(id, assumption_id, evidence_type, source_type, source_url, claim, strength, sample_size, collected_at, grounding_status, quarantined_at)`;
const detailChildSelectLegacy = `decisions(id, verdict, confidence, rationale, next_experiment, evidence_ids, sample_size, created_at, scorecard),
        experiments(id, type, status, design, created_at),
        assumptions(id, statement, category, risk_level, status, reasoning, created_at),
        evidence(id, assumption_id, evidence_type, source_type, source_url, claim, strength, sample_size, collected_at)`;

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ startupId: string }> },
) {
  const supabase = await createServerSupabaseClient();

  // Auth check (history convention).
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  // Validate route param + format before any reads.
  const { startupId } = await context.params;
  if (!workspaceIdSchema.safeParse(startupId).success) {
    return NextResponse.json({ error: "Invalid startupId" }, { status: 400 });
  }
  const { searchParams } = new URL(request.url);
  if (searchParams.get("format") !== "csv") {
    return NextResponse.json({ error: "Invalid format" }, { status: 400 });
  }

  // Workspace-membership gate (history/route.ts:66-78 precedent).
  const { data: memberships } = await supabase
    .from("workspace_members")
    .select("workspace_id")
    .eq("user_id", user.id);

  const workspaceIds = ((memberships || []) as { workspace_id: string }[]).map((m) => m.workspace_id);

  if (workspaceIds.length === 0) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  // Workspace-scoped detail read — same three-generation ladder as history
  // detail mode; requires `decisions.scorecard` (apply
  // `20261010_decisions_scorecard.sql` before deploy).
  let startup: unknown = null;
  let detailError: unknown = null;
  {
    const attempt = await supabase
      .from("startups")
      .select(`id, name, one_liner, domain, target_customer, stage, stage_track, stage_order, business_model,
        created_at, updated_at, workspace_id, owner_id, ${detailChildSelectFull}`)
      .eq("id", startupId)
      .in("workspace_id", workspaceIds)
      .maybeSingle();
    startup = attempt.data;
    detailError = attempt.error;
  }
  if (detailError) {
    const attempt2 = await supabase
      .from("startups")
      .select(`id, name, one_liner, domain, target_customer, stage, business_model,
        created_at, updated_at, workspace_id, owner_id, ${detailChildSelectFull}`)
      .eq("id", startupId)
      .in("workspace_id", workspaceIds)
      .maybeSingle();
    startup = attempt2.data;
    detailError = attempt2.error;
  }
  if (detailError) {
    const legacy = await supabase
      .from("startups")
      .select(`id, name, one_liner, domain, target_customer, stage, business_model,
        created_at, updated_at, workspace_id, owner_id, ${detailChildSelectLegacy}`)
      .eq("id", startupId)
      .in("workspace_id", workspaceIds)
      .maybeSingle();
    startup = legacy.data;
    detailError = legacy.error;
  }
  if (detailError) {
    console.error("[Reports Export API] Detail error:", detailError);
    return NextResponse.json({ error: "Failed to fetch startup" }, { status: 500 });
  }
  if (!startup) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  const locale = resolveLocale(request);
  const lines = ["section,item,field,value", ...buildRows(startup as StartupDetail, locale).map((r) => toCsvLine(r))];
  const body = "\uFEFF" + lines.join("\n") + "\n";

  return new NextResponse(body, {
    status: 200,
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename=${FILENAME_PREFIX}${startupId.slice(0, 8)}.csv`,
    },
  });
}
