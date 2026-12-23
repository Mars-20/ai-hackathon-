// ─────────────────────────────────────────────────────────────────────────────
// PUT /api/startups/[id]/stage
// Advances a project to the next stage in its track order.
// Body: { to }
// The database locks the startup, validates the next stage and any venture
// gate, then commits the stage and its audit entry together.
//
// GET /api/startups/[id]/stage
// Progress payload for the suggestion card: { stage, track, order,
// position, suggestion }. Suggestions are computed, never stored.
// ─────────────────────────────────────────────────────────────────────────────

import { NextRequest, NextResponse } from "next/server";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { isStageInOrder, normalizeKey, resolveOrder, stagePosition } from "@/lib/progress/tracks";
import {
  canReadStartup,
  canWriteStartup,
  computeStageBasis,
  fetchStageRow,
  frozenResponse,
  stageTransitionErrorResponse,
} from "@/lib/progress/stage-context";
import {
  getVentureGate,
  isVentureGateComplete,
  nextVentureStage,
  VENTURE_GATE_VERSION,
  type GateAssessment,
  type GateEvidence,
} from "@/lib/progress/venture-gates";

export async function GET(
  _request: NextRequest,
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
  const row = await fetchStageRow(supabase, id);
  if (!row) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }
  if (!(await canReadStartup(supabase, row, user.id))) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  const basis = await computeStageBasis(supabase, row);
  const order = resolveOrder(row.stage_track, row.stage_order);
  return NextResponse.json({
    stage: row.stage,
    track: row.stage_track,
    order,
    position: stagePosition(order, row.stage),
    suggestion: basis.suggestion,
  });
}

export async function PUT(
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

  let body: { to?: unknown };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  const to = typeof body.to === "string" && body.to.trim() ? body.to.trim() : null;
  if (!to) {
    return NextResponse.json({ error: "Missing target stage", code: "INVALID" }, { status: 400 });
  }
  const targetStage = normalizeKey(to);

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

  if (
    !isStageInOrder(row.stage_track, row.stage_order, targetStage) ||
    targetStage === normalizeKey(row.stage)
  ) {
    return NextResponse.json(
      { error: "Invalid stage for this project's track", code: "INVALID" },
      { status: 400 },
    );
  }

  let passedVentureGate = false;
  if (normalizeKey(row.stage_track ?? "") === "venture_journey") {
    const expectedNext = nextVentureStage(row.stage);
    if (expectedNext !== targetStage) {
      return NextResponse.json(
        { error: "Venture stages must be completed in order", code: "INVALID" },
        { status: 400 },
      );
    }
    const criteria = getVentureGate(row.stage) ?? [];
    const assessmentResult = await supabase.from("startup_stage_gate_assessments")
      .select("criterion_key,gate_version,status,planned_experiment,due_date,owner_id,target,observed,rationale,evidence_ids")
      .eq("startup_id", id).eq("stage_key", row.stage);
    if (assessmentResult.error) {
      return NextResponse.json({ error: "Stage gate storage is unavailable", code: "GATE_UNAVAILABLE" }, { status: 503 });
    }
    const assessments = (assessmentResult.data ?? []) as unknown as GateAssessment[];
    const currentAssessments = assessments.filter((assessment) => assessment.gate_version === VENTURE_GATE_VERSION);
    const evidenceIds = [...new Set(currentAssessments.flatMap((a) => a.evidence_ids ?? []))];
    let evidence: GateEvidence[] = [];
    if (evidenceIds.length > 0) {
      const evidenceResult = await supabase.from("evidence")
        .select("id,evidence_type,strength,source_type,grounding_status")
        .eq("startup_id", id).in("id", evidenceIds);
      if (evidenceResult.error) {
        return NextResponse.json({ error: "Evidence could not be verified", code: "GATE_UNAVAILABLE" }, { status: 503 });
      }
      evidence = (evidenceResult.data ?? []) as unknown as GateEvidence[];
    }
    const byCriterion = new Map(criteria.map((criterion) => [criterion.key, criterion]));
    const verifiedEvidence = new Map(evidence.map((item) => [item.id, item]));
    const evidenceForGate = new Map<string, GateEvidence>();
    for (const assessment of currentAssessments) {
      const criterion = byCriterion.get(assessment.criterion_key);
      if (!criterion) continue;
      for (const evidenceId of assessment.evidence_ids ?? []) {
        const item = verifiedEvidence.get(evidenceId);
        if (item) evidenceForGate.set(evidenceId, item);
      }
    }
    if (!isVentureGateComplete(row.stage, currentAssessments, evidenceForGate)) {
      return NextResponse.json({ error: "Complete every evidence-backed criterion before advancing", code: "GATE_INCOMPLETE" }, { status: 409 });
    }
    passedVentureGate = true;
  }

  const { data, error } = await supabase.rpc("commit_startup_stage_transition", {
    p_startup_id: id,
    p_mode: "advance",
    p_expected_stage: row.stage,
    p_expected_track: row.stage_track,
    p_target_stage: targetStage,
    p_target_track: row.stage_track,
    p_target_order: null,
    p_gate_version: passedVentureGate ? VENTURE_GATE_VERSION : null,
  });
  if (error) {
    return stageTransitionErrorResponse(error.code);
  }
  const transition = Array.isArray(data) ? data[0] : data;
  if (!transition?.history_id) {
    return NextResponse.json({ error: "Stage transition returned no audit record" }, { status: 500 });
  }

  return NextResponse.json({
    stage: targetStage,
    history_id: transition.history_id,
  });
}
