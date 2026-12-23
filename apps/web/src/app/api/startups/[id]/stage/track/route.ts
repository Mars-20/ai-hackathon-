// ─────────────────────────────────────────────────────────────────────────────
// PATCH /api/startups/[id]/stage/track
// Switches the project's stage track template: { track: "<known key>" }.
// Narrow by design: it updates ONLY stage_track (and clears any custom
// stage_order, which would otherwise shadow the new template) — never the
// name/one_liner/domain/workspace columns. The full-save upsert must not be
// used for track switches: absent fields there resolve to defaults and would
// clobber the row.
// ─────────────────────────────────────────────────────────────────────────────

import { NextRequest, NextResponse } from "next/server";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import {
  normalizeKey,
  isStageInOrder,
  resolveOrder,
  sanitizeCustomOrder,
  TRACKS,
  type StageStep,
} from "@/lib/progress/tracks";
import {
  canWriteStartup,
  fetchStageRow,
  frozenResponse,
  stageTransitionErrorResponse,
} from "@/lib/progress/stage-context";

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const supabase = await createServerSupabaseClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  let body: { track?: unknown; order?: unknown };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  const key =
    typeof body.track === "string" && body.track.trim()
      ? normalizeKey(body.track)
      : null;
  if (!key || TRACKS[key] === undefined) {
    return NextResponse.json(
      { error: "Unknown stage track", code: "INVALID" },
      { status: 400 },
    );
  }

  const row = await fetchStageRow(supabase, id);
  if (!row) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }
  if (!(await canWriteStartup(supabase, row, user.id))) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  if (row.is_frozen) {
    return frozenResponse();
  }

  // Optional custom order: stored as-is (shadowing the template), cleared
  // when omitted so a previous customization cannot shadow the new template.
  let customOrder: StageStep[] | null = null;
  if (body.order !== undefined) {
    if (key === "venture_journey") {
      return NextResponse.json(
        { error: "Venture journey gate stages cannot be customized", code: "INVALID" },
        { status: 400 },
      );
    }
    customOrder = sanitizeCustomOrder(body.order);
    if (!customOrder) {
      return NextResponse.json(
        { error: "Invalid custom stage order", code: "INVALID" },
        { status: 400 },
      );
    }
  }

  const enteringVentureJourney = key === "venture_journey" && normalizeKey(row.stage_track ?? "") !== "venture_journey";
  const nextStage = enteringVentureJourney
    ? resolveOrder(key, customOrder)[0]?.key
    : isStageInOrder(key, customOrder, row.stage)
      ? row.stage
      : resolveOrder(key, customOrder)[0]?.key;
  if (!nextStage) {
    return NextResponse.json({ error: "Stage track has no stages", code: "INVALID" }, { status: 400 });
  }

  const { error } = await supabase.rpc("commit_startup_stage_transition", {
    p_startup_id: id,
    p_mode: "track",
    p_expected_stage: row.stage,
    p_expected_track: row.stage_track,
    p_target_stage: nextStage,
    p_target_track: key,
    p_target_order: customOrder,
    p_gate_version: null,
  });
  if (error) {
    return stageTransitionErrorResponse(error.code);
  }
  return NextResponse.json({ track: key });
}
