import { NextRequest, NextResponse } from "next/server";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { canWriteStartup, fetchStageRow, frozenResponse } from "@/lib/progress/stage-context";
import {
  evidenceMeetsGateRule,
  getVentureGate,
  VENTURE_GATE_VERSION,
  type GateAssessment,
  type GateEvidence,
} from "@/lib/progress/venture-gates";

type RouteContext = { params: Promise<{ id: string }> };
const STATUSES = new Set(["pending", "testing", "passed", "needs_work"]);
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function isCalendarDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(date.valueOf()) && date.toISOString().slice(0, 10) === value;
}

async function context(id: string) {
  const db = await createServerSupabaseClient();
  const { data: { user } } = await db.auth.getUser();
  if (!user) return { response: NextResponse.json({ error: "Unauthorized" }, { status: 401 }) };
  const row = await fetchStageRow(db, id);
  if (!row) return { response: NextResponse.json({ error: "Not found" }, { status: 404 }) };
  if (!(await canWriteStartup(db, row, user.id))) {
    return { response: NextResponse.json({ error: "Forbidden" }, { status: 403 }) };
  }
  if (row.is_frozen) return { response: frozenResponse() };
  if (row.stage_track !== "venture_journey") {
    return { response: NextResponse.json({ error: "Gate assessments require the venture journey track" }, { status: 409 }) };
  }
  return { db, row, user };
}

export async function GET(_request: NextRequest, { params }: RouteContext) {
  const { id } = await params;
  const ctx = await context(id);
  if ("response" in ctx) return ctx.response;

  const criteria = getVentureGate(ctx.row.stage);
  if (!criteria) {
    return NextResponse.json({ error: "No gate is defined for the current stage" }, { status: 409 });
  }

  const [checkResult, evidenceResult] = await Promise.all([
    ctx.db.from("startup_stage_gate_assessments")
      .select("criterion_key,gate_version,status,planned_experiment,due_date,owner_id,target,observed,rationale,evidence_ids,updated_at")
      .eq("startup_id", id).eq("stage_key", ctx.row.stage),
    ctx.db.from("evidence")
      .select("id,claim,evidence_type,strength,source_type,source_url,sample_size,grounding_status")
      .eq("startup_id", id),
  ]);
  if (checkResult.error || evidenceResult.error) {
    return NextResponse.json({ error: "Stage gate storage is unavailable" }, { status: 503 });
  }

  const assessments = (checkResult.data ?? []) as unknown as GateAssessment[];
  const evidence = (evidenceResult.data ?? []) as unknown as Array<GateEvidence & {
      claim: string; source_url: string | null; sample_size: number | null;
  }>;
  const byKey = new Map(assessments.map((a) => [a.criterion_key, a]));
  const assessed = criteria.map((criterion) => {
    const saved = byKey.get(criterion.key);
    const assessment = saved?.gate_version === VENTURE_GATE_VERSION ? saved : undefined;
    const eligibleEvidence = evidence.filter((item) => evidenceMeetsGateRule(criterion, item));
    return {
      ...criterion,
      assessment: assessment ?? {
        criterion_key: criterion.key,
        planned_experiment: "",
        due_date: null,
        owner_id: null,
        status: "pending",
        target: "",
        observed: "",
        rationale: "",
        evidence_ids: [],
      },
      evidence: eligibleEvidence,
    };
  });
  return NextResponse.json({ stage: ctx.row.stage, criteria: assessed });
}

export async function PATCH(request: NextRequest, { params }: RouteContext) {
  const { id } = await params;
  const ctx = await context(id);
  if ("response" in ctx) return ctx.response;

  let body: { checks?: unknown };
  try { body = await request.json(); } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  const criteria = getVentureGate(ctx.row.stage);
  if (!criteria || !Array.isArray(body.checks) || body.checks.length > criteria.length) {
    return NextResponse.json({ error: "Invalid gate assessment" }, { status: 400 });
  }

  const criterionMap = new Map(criteria.map((c) => [c.key, c]));
  const checks: GateAssessment[] = [];
  const submittedKeys = new Set<string>();
  for (const raw of body.checks) {
    if (typeof raw !== "object" || raw === null) {
      return NextResponse.json({ error: "Invalid gate assessment" }, { status: 400 });
    }
    const c = raw as Record<string, unknown>;
    const key = typeof c.criterion_key === "string" ? c.criterion_key : "";
    const status = typeof c.status === "string" ? c.status : "";
    const criterion = criterionMap.get(key);
    if (!criterion || !STATUSES.has(status)) {
      return NextResponse.json({ error: "Unknown criterion or status" }, { status: 400 });
    }
    if (submittedKeys.has(key)) {
      return NextResponse.json({ error: "Duplicate gate criterion" }, { status: 400 });
    }
    submittedKeys.add(key);
    const target = typeof c.target === "string" ? c.target.trim() : "";
    const plannedExperiment = typeof c.planned_experiment === "string" ? c.planned_experiment.trim() : "";
    if (c.due_date !== undefined && c.due_date !== null && c.due_date !== "" &&
      (typeof c.due_date !== "string" || !isCalendarDate(c.due_date))) {
      return NextResponse.json({ error: "Invalid due date" }, { status: 400 });
    }
    const dueDate = typeof c.due_date === "string" && c.due_date !== "" ? c.due_date : null;
    const observed = typeof c.observed === "string" ? c.observed.trim() : "";
    const rationale = typeof c.rationale === "string" ? c.rationale.trim() : "";
    if (c.evidence_ids !== undefined && (!Array.isArray(c.evidence_ids) || !c.evidence_ids.every((x) => typeof x === "string" && UUID_RE.test(x)))) {
      return NextResponse.json({ error: "Invalid evidence references" }, { status: 400 });
    }
    const evidenceIds = Array.isArray(c.evidence_ids) ? [...new Set(c.evidence_ids as string[])] : [];
    if ([target, plannedExperiment, observed, rationale].some((v) => v.length > 2000) || evidenceIds.length > 30) {
      return NextResponse.json({ error: "Gate assessment is too large" }, { status: 400 });
    }
    if ((status === "testing" || status === "passed") && (!target || !plannedExperiment || !dueDate)) {
      return NextResponse.json({ error: "An active assessment needs a target, planned test, and due date" }, { status: 400 });
    }
    if (status === "passed" && (!target || !observed || !rationale || evidenceIds.length === 0)) {
      return NextResponse.json({ error: "A passed gate needs a target, plan, observed result, rationale, due date, and evidence" }, { status: 400 });
    }
    checks.push({ criterion_key: key, status: status as GateAssessment["status"], planned_experiment: plannedExperiment, due_date: dueDate, owner_id: ctx.user.id, target, observed, rationale, evidence_ids: evidenceIds });
  }

  const allIds = [...new Set(checks.flatMap((check) => check.evidence_ids))];
  let evidence: GateEvidence[] = [];
  if (allIds.length > 0) {
    const result = await ctx.db.from("evidence")
      .select("id,evidence_type,strength,source_type,grounding_status")
      .eq("startup_id", id).in("id", allIds);
    if (result.error || !Array.isArray(result.data) || result.data.length !== allIds.length) {
      return NextResponse.json({ error: "Evidence must belong to this project" }, { status: 400 });
    }
    evidence = result.data as unknown as GateEvidence[];
  }
  for (const check of checks) {
    if (check.status !== "passed") continue;
    const criterion = criterionMap.get(check.criterion_key)!;
    if (!check.evidence_ids.some((evidenceId) => {
      const row = evidence.find((item) => item.id === evidenceId);
      return row ? evidenceMeetsGateRule(criterion, row) : false;
    })) {
      return NextResponse.json({ error: "Evidence does not meet this criterion's source standard" }, { status: 400 });
    }
  }

  const payload = checks.map((check) => ({
    startup_id: id,
    workspace_id: ctx.row.workspace_id,
    stage_key: ctx.row.stage,
    gate_version: VENTURE_GATE_VERSION,
    criterion_key: check.criterion_key,
    status: check.status,
    planned_experiment: check.planned_experiment,
    due_date: check.due_date,
    owner_id: ctx.user.id,
    target: check.target,
    observed: check.observed,
    rationale: check.rationale,
    evidence_ids: check.evidence_ids,
    updated_by: ctx.user.id,
    updated_at: new Date().toISOString(),
  }));
  if (payload.length > 0) {
    const { error } = await ctx.db.from("startup_stage_gate_assessments")
      .upsert(payload, { onConflict: "startup_id,stage_key,criterion_key" });
    if (error) return NextResponse.json({ error: "Failed to save gate assessments" }, { status: 500 });
  }

  return GET(request, { params });
}
