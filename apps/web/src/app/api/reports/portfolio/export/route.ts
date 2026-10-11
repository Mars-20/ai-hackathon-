// ─────────────────────────────────────────────────────────────────────────────
// GET /api/reports/portfolio/export?scope=all&format=csv
// Task 8 (tools-gateway): aggregated portfolio CSV export. Static
// `portfolio` segment takes precedence over `[startupId]` at the same
// level — NOT /api/reports/export (which 400s as startupId="export").
//
// Gate mirrors the single export route (auth → workspace membership, no
// entitlement check): foreign-or-empty → 404 NOT_FOUND JSON, never 403.
// Errors: 401 unauthenticated, 400 unless scope==all + format==csv,
// 500 on detail-read failure.
//
// CSV contract (spec §3, normative): stable English headers
// (section,item,field,value), UTF-8 BOM first, ONE header row once, then
// per startup a sentinel `header,startup,name,"<name>"` (same shape as the
// single route) followed by that startup's section rows with the item
// column namespaced by the FULL startup UUID (`<uuid>:<item>`, never
// first-8), then ONE global footer (counts summed as RAW ASCII — never
// locale-formatted — plus `generated_at` once, plus
// `footer,truncation,truncated,true` when PORTFOLIO_ROW_CAP is hit).
// Body cells stay locale-formatted via the shared buildRows path
// (NEXT_LOCALE cookie → Accept-Language → en, same as the single route).
// Reads: 1 startups query (ORDER BY updated_at DESC LIMIT 50) + 4 batched
// IN queries, never per-startup N+1. Caps live ONLY in
// packages/tools/reporting.ts (imported relatively per repo convention).
// NULL-workspace rows are excluded by the `.in("workspace_id", …)` gate
// (NULL never matches — no NULL-inclusion divergence).
// ─────────────────────────────────────────────────────────────────────────────
import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { toCsvLine } from "@/lib/csv";
import { resolveLocale, buildRows } from "@/lib/reports-csv";
import type { StartupDetail } from "@/lib/reports-csv";
import {
  PER_STARTUP_CAPS,
  PORTFOLIO_ROW_CAP,
  PORTFOLIO_STARTUP_LIMIT,
} from "../../../../../../../../packages/tools/reporting.ts";
import type {
  DecisionRow,
  GatewayScorecard,
  StartupAssumptionRow,
  StartupEvidenceRow,
  StartupExperimentRow,
} from "../../../../../../../../packages/tools/schemas.ts";

export const PORTFOLIO_FILENAME = "portfolio-all.csv";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function strField(row: Record<string, unknown>, key: string): string | null {
  const v = row[key];
  return typeof v === "string" ? v : null;
}

function numField(row: Record<string, unknown>, key: string): number | null {
  const v = row[key];
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

function asRecordArray(value: unknown): Record<string, unknown>[] {
  if (!Array.isArray(value)) return [];
  return value.filter(isRecord);
}

function scorecardOrNull(value: unknown): GatewayScorecard | null {
  if (!isRecord(value)) return null;
  const signalsRaw = value.signals;
  const overall = value.overall_1_10;
  const verdictFit = value.verdict_fit;
  const gapsRaw = value.top_gaps;
  if (!Array.isArray(signalsRaw) || typeof overall !== "number" || typeof verdictFit !== "string") {
    return null;
  }
  const signals = signalsRaw.filter(isRecord).map((s) => ({
    key: typeof s.key === "string" ? s.key : "",
    score_1_10: typeof s.score_1_10 === "number" ? s.score_1_10 : 0,
    note: typeof s.note === "string" ? s.note : "",
  }));
  const top_gaps = Array.isArray(gapsRaw) ? gapsRaw.filter((g): g is string => typeof g === "string") : [];
  return { signals, overall_1_10: overall, verdict_fit: verdictFit, top_gaps };
}

function startupIdOf(row: Record<string, unknown>): string | null {
  return strField(row, "startup_id");
}

export async function GET(request: NextRequest) {
  const supabase = await createServerSupabaseClient();

  // Auth check (single-export-route convention).
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  // Validate scope + format before any reads.
  const { searchParams } = new URL(request.url);
  if (searchParams.get("scope") !== "all" || searchParams.get("format") !== "csv") {
    return NextResponse.json({ error: "Invalid scope or format" }, { status: 400 });
  }

  // Workspace-membership gate (history/route.ts:66-78 precedent).
  const { data: memberships } = await supabase
    .from("workspace_members")
    .select("workspace_id")
    .eq("user_id", user.id);

  const workspaceIds = asRecordArray(memberships)
    .map((m) => strField(m, "workspace_id"))
    .filter((w): w is string => w !== null);

  if (workspaceIds.length === 0) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  // 1 limited startups query (ORDER BY updated_at DESC LIMIT 50).
  const { data: startupData, error: startupError } = await supabase
    .from("startups")
    .select("id,name,domain,stage,created_at,updated_at,workspace_id")
    .in("workspace_id", workspaceIds)
    .order("updated_at", { ascending: false })
    .limit(PORTFOLIO_STARTUP_LIMIT);
  if (startupError) {
    console.error("[Portfolio Export API] Startups error:", startupError);
    return NextResponse.json({ error: "Failed to fetch portfolio" }, { status: 500 });
  }
  const startupRows = asRecordArray(startupData).filter(
    (s) => typeof s.id === "string"
  );
  const ids = startupRows.map((s) => s.id as string);

  // 4 batched IN queries (first-ids-win by recency order below).
  // C1 precedent (analysis.ts): evidence orders by collected_at (it has
  // NO created_at column); every other table orders by created_at.
  const childSelects: Record<string, { columns: string; orderColumn: string }> = {
    decisions:
      {
        columns:
          "id,startup_id,verdict,confidence,rationale,next_experiment,evidence_ids,sample_size,created_at,scorecard",
        orderColumn: "created_at",
      },
    assumptions:
      {
        columns: "id,startup_id,statement,category,risk_level,status,reasoning,created_at",
        orderColumn: "created_at",
      },
    evidence:
      {
        columns:
          "id,startup_id,assumption_id,evidence_type,source_type,source_url,claim,strength,sample_size,collected_at,grounding_status,quarantined_at",
        orderColumn: "collected_at",
      },
    experiments:
      {
        columns: "id,startup_id,type,status,design,created_at",
        orderColumn: "created_at",
      },
  };
  const childRows: Record<string, Record<string, unknown>[]> = {
    decisions: [],
    assumptions: [],
    evidence: [],
    experiments: [],
  };
  if (ids.length > 0) {
    for (const table of Object.keys(childSelects)) {
      const spec = childSelects[table];
      const { data, error } = await supabase
        .from(table)
        .select(spec.columns)
        .in("startup_id", ids)
        .order(spec.orderColumn, { ascending: false });
      if (error) {
        console.error(`[Portfolio Export API] ${table} error:`, error);
        return NextResponse.json({ error: "Failed to fetch portfolio" }, { status: 500 });
      }
      childRows[table] = asRecordArray(data);
    }
  }

  function cappedFor(table: string, startupId: string, cap: number): Record<string, unknown>[] {
    const out: Record<string, unknown>[] = [];
    for (const row of childRows[table]) {
      if (out.length >= cap) break;
      if (startupIdOf(row) === startupId && typeof row.id === "string") out.push(row);
    }
    return out;
  }

  const details: StartupDetail[] = startupRows.map((s) => {
    const startupId = s.id as string;
    const decisions: DecisionRow[] = cappedFor("decisions", startupId, PER_STARTUP_CAPS.decisions).map(
      (d) => ({
        id: d.id as string,
        verdict: strField(d, "verdict") ?? "",
        confidence: strField(d, "confidence") ?? "",
        rationale: strField(d, "rationale"),
        next_experiment: strField(d, "next_experiment"),
        sample_size: numField(d, "sample_size"),
        scorecard: scorecardOrNull(d.scorecard),
        created_at: strField(d, "created_at") ?? "",
      })
    );
    const assumptions: StartupAssumptionRow[] = cappedFor(
      "assumptions",
      startupId,
      PER_STARTUP_CAPS.assumptions
    ).map((a) => ({
      id: a.id as string,
      statement: strField(a, "statement") ?? "",
      category: strField(a, "category"),
      risk_level: strField(a, "risk_level"),
      status: strField(a, "status"),
      reasoning: strField(a, "reasoning"),
    }));
    const evidence: StartupEvidenceRow[] = cappedFor("evidence", startupId, PER_STARTUP_CAPS.evidence).map(
      (e) => ({
        id: e.id as string,
        assumption_id: strField(e, "assumption_id"),
        evidence_type: strField(e, "evidence_type"),
        source_type: strField(e, "source_type"),
        source_url: strField(e, "source_url"),
        claim: strField(e, "claim") ?? "",
        strength: strField(e, "strength"),
        sample_size: numField(e, "sample_size"),
        collected_at: strField(e, "collected_at"),
        grounding_status: strField(e, "grounding_status"),
        quarantined_at: strField(e, "quarantined_at"),
      })
    );
    const experiments: StartupExperimentRow[] = cappedFor(
      "experiments",
      startupId,
      PER_STARTUP_CAPS.experiments
    ).map((x) => ({
      id: x.id as string,
      type: strField(x, "type"),
      status: strField(x, "status"),
      design: x.design ?? null,
      created_at: strField(x, "created_at"),
    }));
    return {
      id: startupId,
      name: strField(s, "name") ?? "",
      domain: strField(s, "domain"),
      stage: strField(s, "stage") ?? "",
      created_at: strField(s, "created_at") ?? "",
      decisions,
      assumptions,
      evidence,
      experiments,
    };
  });

  const locale = resolveLocale(request);
  const dataRows: string[][] = [];
  for (const detail of details) {
    const rows = buildRows(detail, locale);
    for (const row of rows) {
      // Per-startup footers are dropped — ONE global footer below.
      if (row[0] === "footer") continue;
      // Header block is the per-startup sentinel (single-route shape);
      // every other section row is namespaced by the FULL startup UUID.
      if (row[0] === "header") dataRows.push(row);
      else dataRows.push([row[0], `${detail.id}:${row[1]}`, row[2], row[3]]);
    }
  }
  const truncated = dataRows.length > PORTFOLIO_ROW_CAP;
  const cappedRows = truncated ? dataRows.slice(0, PORTFOLIO_ROW_CAP) : dataRows;

  // ONE global footer: counts summed as RAW ASCII (never locale-formatted,
  // else "5,000"-quoted cells break numeric parse) + generated_at once +
  // the truncation marker row only when a cap was hit.
  let decisionTotal = 0;
  let assumptionTotal = 0;
  let evidenceTotal = 0;
  let experimentTotal = 0;
  for (const detail of details) {
    decisionTotal += detail.decisions?.length ?? 0;
    assumptionTotal += detail.assumptions?.length ?? 0;
    evidenceTotal += detail.evidence?.length ?? 0;
    experimentTotal += detail.experiments?.length ?? 0;
  }
  const footerRows: string[][] = [
    ["footer", "portfolio", "startups", String(details.length)],
    ["footer", "portfolio", "decisions", String(decisionTotal)],
    ["footer", "portfolio", "assumptions", String(assumptionTotal)],
    ["footer", "portfolio", "evidence", String(evidenceTotal)],
    ["footer", "portfolio", "experiments", String(experimentTotal)],
    ["footer", "report", "generated_at", new Date().toISOString()],
  ];
  if (truncated) footerRows.push(["footer", "truncation", "truncated", "true"]);

  const lines = [
    "section,item,field,value",
    ...cappedRows.map((r) => toCsvLine(r)),
    ...footerRows.map((r) => toCsvLine(r)),
  ];
  const body = "\uFEFF" + lines.join("\n") + "\n";

  return new NextResponse(body, {
    status: 200,
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename=${PORTFOLIO_FILENAME}`,
    },
  });
}

// Locked handler names (plan Task 8 §2): Next.js serves `GET` above. The
// portfolio handler is also addressable as `GET_portfolioExport`; the
// single-startup handler's canonical implementation lives in
// `app/api/reports/[startupId]/export/route.ts` (untouched — out of Task-8
// files) and is consumed under the `GET_singleExport` alias at import sites.
// Both aliases below point at this module's `GET` solely to satisfy the
// locked-name import contract; no behavior change.
export const GET_portfolioExport = GET;
export const GET_singleExport = GET;
