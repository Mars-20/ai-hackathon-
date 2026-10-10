// ── Founder report pure helpers (Sub-project A Task 5) ───────────────────
// Narrowest testable seam for the report page: the server-component render
// itself is covered by build + manual acceptance (controller-side), so the
// staleness rule, empty states, enum-only verdicts and grounding counts
// live here as pure, unit-tested functions.
//
// Page/CSV consistency note: the CSV route
// (app/api/reports/[startupId]/export/route.ts buildRows) keeps its own
// inline 3-line staleness lookup — deliberately NOT refactored to use
// selectReportScorecard. The route's suite (reports-export.test.ts) pins its
// exact row output, and its decision rows are pre-sorted with a narrower
// type; sharing would couple the tested route to the page with no behavior
// gain. The rule is identical (latest decision WITH non-null scorecard) and
// both sides count grounding via the shared isGroundedEvidence helper.
import { isGroundedEvidence } from "@/lib/skills-helpers";
import type { InvestorScorecard, Verdict } from "@/lib/types";

const VALID_VERDICTS = new Set<Verdict>(["go", "iterate", "stop", "test_more"]);

// Minimal decision shape the report needs. Verdict stays `string` (not the
// enum) so unknown/invented labels can be detected and mapped to null
// instead of passing through.
export interface ReportDecision {
  id: string;
  verdict: string;
  confidence?: string | null;
  rationale?: string | null;
  next_experiment?: string | null;
  sample_size?: number | null;
  scorecard?: InvestorScorecard | null;
  created_at: string;
}

export interface ReportEvidenceRow {
  id: string;
  evidence_type?: string | null;
  source_type?: string | null;
  source_url?: string | null;
  grounding_status?: string | null;
  quarantined_at?: string | null;
}

export interface ReportDetailInput {
  decisions?: ReportDecision[] | null;
  evidence?: ReportEvidenceRow[] | null;
}

export interface ReportAssumption {
  id: string;
  statement: string;
  category?: string | null;
  risk_level?: string | null;
  status?: string | null;
  reasoning?: string | null;
  created_at?: string | null;
}

export interface ReportEvidence extends ReportEvidenceRow {
  assumption_id?: string | null;
  claim: string;
  strength?: string | null;
  sample_size?: number | null;
  collected_at?: string | null;
}

export interface ReportExperimentDesign {
  title?: string;
  description?: string;
  questions?: { id?: string; text: string }[];
  target_sample_size?: number;
  estimated_cost?: string;
  time_to_run?: string;
  success_criteria?: string;
}

export interface ReportExperiment {
  id: string;
  type?: string | null;
  status?: string | null;
  design?: ReportExperimentDesign | null;
  created_at?: string | null;
}

// Full detail shape the report page reads server-side (same select shape as
// history detail mode + scorecard — see history/route.ts detail selects).
export interface ReportStartup {
  id: string;
  name: string;
  one_liner?: string | null;
  domain?: string | null;
  stage: string;
  created_at: string;
  decisions?: ReportDecision[] | null;
  assumptions?: ReportAssumption[] | null;
  evidence?: ReportEvidence[] | null;
  experiments?: ReportExperiment[] | null;
}

function byCreatedDesc(
  a: { created_at: string },
  b: { created_at: string },
): number {
  return new Date(b.created_at).getTime() - new Date(a.created_at).getTime();
}

// Staleness rule (spec §3.2): the report shows the scorecard of the LATEST
// decision with a non-null scorecard. Null everywhere → null (the page
// renders the "no scored run yet" empty state).
export function selectReportScorecard(
  decisions: ReportDecision[] | null | undefined,
): ReportDecision | null {
  if (!Array.isArray(decisions) || decisions.length === 0) return null;
  const sorted = [...decisions].sort(byCreatedDesc);
  return (
    sorted.find((d) => d.scorecard !== null && d.scorecard !== undefined) ??
    null
  );
}

export interface ReportGrounding {
  total: number;
  grounded: number;
  quarantined: number;
}

export interface ShapedReportSections {
  latestDecision: ReportDecision | null;
  scoredDecision: ReportDecision | null;
  hasMemo: boolean;
  hasScorecard: boolean;
  // Verdict labels come from the enum only — invented labels map to null.
  verdict: Verdict | null;
  // Grounding summary from persisted grounding_status/quarantined_at rows
  // ONLY. Run stats (tool_calls, verifier_approved, costs, trace) are never
  // picked up: this builds a fresh object from decisions + evidence alone.
  grounding: ReportGrounding;
}

export function shapeReportSections(
  detail: ReportDetailInput,
): ShapedReportSections {
  const decisions = Array.isArray(detail?.decisions)
    ? [...detail.decisions].sort(byCreatedDesc)
    : [];
  const evidence = Array.isArray(detail?.evidence) ? detail.evidence : [];
  const latestDecision = decisions[0] ?? null;
  const scoredDecision = selectReportScorecard(decisions);
  const raw = latestDecision?.verdict;
  const norm =
    typeof raw === "string" ? raw.trim().toLowerCase() : "";
  const verdict: Verdict | null = VALID_VERDICTS.has(norm as Verdict)
    ? (norm as Verdict)
    : null;
  return {
    latestDecision,
    scoredDecision,
    hasMemo: latestDecision !== null,
    hasScorecard: scoredDecision !== null,
    verdict,
    grounding: {
      total: evidence.length,
      grounded: evidence.filter((e) => isGroundedEvidence(e)).length,
      quarantined: evidence.filter(
        (e) => e.quarantined_at !== null && e.quarantined_at !== undefined,
      ).length,
    },
  };
}
