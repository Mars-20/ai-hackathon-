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
import { isGroundedEvidence } from "@/lib/skills-helpers";
import type { InvestorScorecard } from "@/lib/types";

type AppLocale = "ar" | "en";

// Locale the same way the UI does: NEXT_LOCALE cookie (written by the
// LanguageSwitcher the history page reads via useLocale) wins, then the
// Accept-Language prefix (middleware detectLocale precedent), else "en".
function resolveLocale(request: NextRequest): AppLocale {
  const cookie = request.cookies.get("NEXT_LOCALE")?.value;
  if (cookie === "ar" || cookie === "en") return cookie;
  const al = request.headers.get("accept-language") ?? "";
  return /^ar\b/i.test(al.split(",")[0]?.trim() ?? "") ? "ar" : "en";
}

// History-page precedent (history/page.tsx: formatNumber + toLocaleDateString
// with ar-EG-u-nu-latn / en-US by locale).
function formatNumber(n: number, locale: AppLocale): string {
  return new Intl.NumberFormat(locale === "ar" ? "ar-EG-u-nu-latn" : "en-US").format(n);
}

function formatDate(iso: string, locale: AppLocale): string {
  return new Date(iso).toLocaleDateString(locale === "ar" ? "ar-EG-u-nu-latn" : "en-US");
}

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

interface DecisionRow {
  id: string;
  verdict: string;
  confidence: string;
  rationale: string | null;
  next_experiment: string | null;
  sample_size?: number | null;
  scorecard?: InvestorScorecard | null;
  created_at: string;
}

interface StartupDetail {
  id: string;
  name: string;
  domain: string | null;
  stage: string;
  created_at: string;
  decisions?: DecisionRow[] | null;
  assumptions?: {
    id: string;
    statement: string;
    category: string | null;
    risk_level: string | null;
    status: string | null;
    reasoning: string | null;
  }[] | null;
  evidence?: {
    id: string;
    assumption_id: string | null;
    evidence_type: string | null;
    source_type: string | null;
    source_url: string | null;
    claim: string;
    strength: string | null;
    sample_size?: number | null;
    collected_at: string | null;
    grounding_status?: string | null;
    quarantined_at?: string | null;
  }[] | null;
  experiments?: {
    id: string;
    type: string | null;
    status: string | null;
    design: unknown;
    created_at: string | null;
  }[] | null;
}

function str(v: unknown): string {
  return v === null || v === undefined ? "" : String(v);
}

function num(v: unknown, locale: AppLocale): string {
  return typeof v === "number" && Number.isFinite(v) ? formatNumber(v, locale) : "";
}

function cell(v: unknown, locale: AppLocale): string {
  if (v === null || v === undefined) return "";
  if (typeof v === "number") return num(v, locale);
  if (typeof v === "object") return JSON.stringify(v);
  return String(v);
}

function buildRows(startup: StartupDetail, locale: AppLocale): string[][] {
  const rows: string[][] = [];
  const push = (section: string, item: string, field: string, value: string) => {
    rows.push([section, item, field, value]);
  };

  // ── Header block ─────────────────────────────────────────────────────────
  push("header", "startup", "name", str(startup.name));
  push("header", "startup", "domain", str(startup.domain));
  push("header", "startup", "stage", str(startup.stage));
  push("header", "startup", "created_at", startup.created_at ? formatDate(startup.created_at, locale) : "");

  // ── Decision (latest by created_at) ──────────────────────────────────────
  const decisions = [...(startup.decisions ?? [])].sort(
    (a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime(),
  );
  const latest = decisions[0] ?? null;
  if (latest) {
    push("decision", latest.id, "verdict", str(latest.verdict));
    push("decision", latest.id, "confidence", str(latest.confidence));
    push("decision", latest.id, "rationale", str(latest.rationale));
    push("decision", latest.id, "next_experiment", str(latest.next_experiment));
    push("decision", latest.id, "sample_size", num(latest.sample_size, locale));
    push("decision", latest.id, "created_at", latest.created_at ? formatDate(latest.created_at, locale) : "");
  } else {
    push("decision", "none", "status", "no_decision");
  }

  // ── Assumptions ──────────────────────────────────────────────────────────
  for (const a of startup.assumptions ?? []) {
    push("assumption", a.id, "statement", str(a.statement));
    push("assumption", a.id, "category", str(a.category));
    push("assumption", a.id, "risk_level", str(a.risk_level));
    push("assumption", a.id, "status", str(a.status));
    push("assumption", a.id, "reasoning", str(a.reasoning));
  }

  // ── Evidence (with source URLs) ──────────────────────────────────────────
  for (const e of startup.evidence ?? []) {
    push("evidence", e.id, "claim", str(e.claim));
    push("evidence", e.id, "evidence_type", str(e.evidence_type));
    push("evidence", e.id, "source_type", str(e.source_type));
    push("evidence", e.id, "source_url", str(e.source_url));
    push("evidence", e.id, "strength", str(e.strength));
    push("evidence", e.id, "sample_size", num(e.sample_size, locale));
    push("evidence", e.id, "collected_at", e.collected_at ? formatDate(e.collected_at, locale) : "");
    push("evidence", e.id, "grounding_status", str(e.grounding_status));
  }

  // ── Experiments ──────────────────────────────────────────────────────────
  for (const x of startup.experiments ?? []) {
    push("experiment", x.id, "type", str(x.type));
    push("experiment", x.id, "status", str(x.status));
    push("experiment", x.id, "design", cell(x.design, locale));
    push("experiment", x.id, "created_at", x.created_at ? formatDate(x.created_at, locale) : "");
  }

  // ── Scorecard: latest decision WITH a non-null scorecard, date-labeled ───
  // (spec §2/§6 staleness rule). Null everywhere → block omitted. Rendered
  // as stored — no re-validation, no verifier pass.
  const scored = decisions.find((d) => d.scorecard !== null && d.scorecard !== undefined) ?? null;
  if (scored?.scorecard) {
    const s = scored.scorecard;
    push("scorecard", scored.id, "decision_date", scored.created_at ? formatDate(scored.created_at, locale) : "");
    push("scorecard", scored.id, "overall", num(s.overall_1_10, locale));
    push("scorecard", scored.id, "verdict_fit", str(s.verdict_fit));
    for (const sig of s.signals ?? []) {
      push("scorecard", scored.id, `signal:${sig.key}`, num(sig.score_1_10, locale));
    }
    for (const [i, gap] of (s.top_gaps ?? []).entries()) {
      push("scorecard", scored.id, `top_gap:${i + 1}`, str(gap));
    }
  }

  // ── Footer: grounding summary counts from persisted rows only ─────────────
  // (run verifier stats are SSE-only and explicitly excluded).
  const evidence = startup.evidence ?? [];
  push("footer", "grounding", "total", formatNumber(evidence.length, locale));
  push("footer", "grounding", "grounded", formatNumber(evidence.filter((e) => isGroundedEvidence(e)).length, locale));
  push("footer", "grounding", "quarantined", formatNumber(evidence.filter((e) => e.quarantined_at !== null && e.quarantined_at !== undefined).length, locale));
  push("footer", "report", "generated_at", new Date().toISOString());

  return rows;
}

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
      "content-disposition": `attachment; filename=report-${startupId.slice(0, 8)}.csv`,
    },
  });
}
