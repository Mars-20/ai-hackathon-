// ── Founder report page (Sub-project A Task 5) ───────────────────────────
// Per-startup consolidated report: header → decision memo + verdict →
// assumptions + evidence (with source URLs) → experiments + results →
// investor scorecard (staleness rule) → footer (generated-at + grounding
// summary from persisted rows ONLY — no run stats).
//
// Gate mirrors /api/history exactly (auth + workspace membership, no
// entitlement check): foreign-or-missing id → 404, never 403, never leak
// existence. Logged-out → login redirect (memories/page.tsx precedent).
// The detail read mirrors history detail mode (workspace .in() scoping +
// the three-generation ladder; requires `decisions.scorecard` — apply
// `20261010_decisions_scorecard.sql` before deploy). L0 read: no quota, no model calls.
import { notFound, redirect } from "next/navigation";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { withLocale, type AppLocale } from "@/lib/i18n-path";
import { workspaceIdSchema } from "@/lib/validation";
import {
  deriveCompleteInvestorSuite,
  shapeReportSections,
  type ReportStartup,
} from "@/lib/reports";
import {
  ReportAssumptionsEvidenceSection,
  ReportExperimentsSection,
  ReportFooterSection,
  ReportHeaderSection,
  ReportMemoSection,
  ReportScorecardSection,
  ReportShell,
} from "../ReportSections";
import {
  ReportInvestorUpdateSection,
  ReportIcMemoSection,
  ReportOnePagerSection,
} from "../InvestorReportSections";
import { ReportViewTabs } from "../ReportViewTabs";
import { ReportExportActions } from "../ReportExportActions";
import { ShareMemoButton } from "../ShareMemoButton";

// Detail child selects mirror history detail mode exactly (history/route.ts
// detail mode), scorecard included on both decisions embeds.
const detailChildSelectFull = `decisions(id, verdict, confidence, rationale, next_experiment, evidence_ids, sample_size, created_at, scorecard),
        experiments(id, type, status, design, created_at),
        assumptions(id, statement, category, risk_level, status, reasoning, created_at),
        evidence(id, assumption_id, evidence_type, source_type, source_url, claim, strength, sample_size, collected_at, grounding_status, quarantined_at)`;
const detailChildSelectLegacy = `decisions(id, verdict, confidence, rationale, next_experiment, evidence_ids, sample_size, created_at, scorecard),
        experiments(id, type, status, design, created_at),
        assumptions(id, statement, category, risk_level, status, reasoning, created_at),
        evidence(id, assumption_id, evidence_type, source_type, source_url, claim, strength, sample_size, collected_at)`;

// Greenfield print stylesheet (no @media print precedent in the repo):
// hide app chrome, force light theme, keep sections unbroken across pages,
// show evidence source URLs inline. Logical properties only (no physical
// left/right) so Arabic RTL prints correctly.
const PRINT_CSS = `
@page { margin: 12mm; }
@media print {
  .founder-report .report-chrome,
  .founder-report .report-no-print { display: none !important; }
  .founder-report { background: #ffffff !important; background-image: none !important; }
  .founder-report main { padding: 0 !important; }
  .founder-report .glass { background: #ffffff !important; border-color: #e2e8f0 !important; box-shadow: none !important; }
  .founder-report .text-slate-100,
  .founder-report .text-slate-200,
  .founder-report .text-slate-300 { color: #0f172a !important; }
  .founder-report .text-slate-400,
  .founder-report .text-slate-500,
  .founder-report .text-slate-600 { color: #475569 !important; }
  .founder-report .report-section { break-inside: avoid-page; }
  .founder-report a[href^="http"]::after { content: " (" attr(href) ")"; font-size: 0.75em; word-break: break-all; }
  body.print-all-tabs .founder-report .report-tab-panel { display: block !important; }
  body.print-all-tabs .founder-report .report-tab-heading { display: inline-flex !important; }
}
`;

export default async function FounderReportPage({
  params,
}: {
  params: Promise<{ locale: string; startupId: string }>;
}) {
  const { locale, startupId } = await params;
  const appLocale = locale as AppLocale;

  const supabase = await createServerSupabaseClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect(withLocale("/login", appLocale));

  if (!workspaceIdSchema.safeParse(startupId).success) notFound();

  // Workspace-membership gate (history/route.ts:66-78 precedent).
  const { data: memberships } = await supabase
    .from("workspace_members")
    .select("workspace_id")
    .eq("user_id", user.id);
  const workspaceIds = ((memberships || []) as { workspace_id: string }[]).map(
    (m) => m.workspace_id,
  );
  if (workspaceIds.length === 0) notFound();

  // Workspace-scoped detail read — same three-generation ladder as history
  // detail mode; requires `decisions.scorecard` (apply
  // `20261010_decisions_scorecard.sql` before deploy).
  let startup: unknown = null;
  let detailError: unknown = null;
  {
    const attempt = await supabase
      .from("startups")
      .select(
        `id, name, one_liner, domain, target_customer, stage, stage_track, stage_order, business_model,
        created_at, updated_at, workspace_id, owner_id, public_id, is_public, ${detailChildSelectFull}`,
      )
      .eq("id", startupId)
      .in("workspace_id", workspaceIds)
      .maybeSingle();
    startup = attempt.data;
    detailError = attempt.error;
  }
  if (detailError) {
    const attempt2 = await supabase
      .from("startups")
      .select(
        `id, name, one_liner, domain, target_customer, stage, business_model,
        created_at, updated_at, workspace_id, owner_id, public_id, is_public, ${detailChildSelectFull}`,
      )
      .eq("id", startupId)
      .in("workspace_id", workspaceIds)
      .maybeSingle();
    startup = attempt2.data;
    detailError = attempt2.error;
  }
  if (detailError) {
    const legacy = await supabase
      .from("startups")
      .select(
        `id, name, one_liner, domain, target_customer, stage, business_model,
        created_at, updated_at, workspace_id, owner_id, public_id, is_public, ${detailChildSelectLegacy}`,
      )
      .eq("id", startupId)
      .in("workspace_id", workspaceIds)
      .maybeSingle();
    startup = legacy.data;
    detailError = legacy.error;
  }
  if (detailError) {
    console.error("[Founder Report] Detail error:", detailError);
    throw new Error("Failed to fetch startup");
  }
  if (!startup) notFound();

  const detail = startup as ReportStartup;
  const shaped = shapeReportSections({
    decisions: detail.decisions ?? [],
    evidence: detail.evidence ?? [],
  });
  const latestDecision = shaped.latestDecision;
  const scoredDecision = shaped.scoredDecision;
  const suite = deriveCompleteInvestorSuite(detail, latestDecision);

  const backHref = withLocale(`/validate?startup_id=${detail.id}`, appLocale);
  const generatedAt = new Date().toISOString();
  const anyDetail = detail as any;
  const initialPublicId: string | null = anyDetail.public_id ?? null;
  const initialIsPublic: boolean = Boolean(anyDetail.is_public);

  return (
    <ReportShell
      backHref={backHref}
      locale={appLocale}
      shareMemoSlot={
        <ShareMemoButton
          startupId={detail.id}
          initialPublicId={initialPublicId}
          initialIsPublic={initialIsPublic}
        />
      }
      exportActionsSlot={
        <ReportExportActions
          startupId={detail.id}
          startupName={detail.name}
          locale={appLocale}
          oneLiner={detail.one_liner ?? null}
          domain={detail.domain ?? null}
          stage={detail.stage ?? null}
          verdict={shaped.verdict}
        />
      }
    >
      <style>{PRINT_CSS}</style>
      <ReportHeaderSection startup={detail} locale={appLocale} />

      <ReportViewTabs
        consolidatedSlot={
          <>
            <ReportMemoSection decision={latestDecision} validateHref={backHref} />
            <ReportAssumptionsEvidenceSection
              assumptions={detail.assumptions ?? []}
              evidence={detail.evidence ?? []}
            />
            <ReportExperimentsSection experiments={detail.experiments ?? []} />
            <ReportScorecardSection scored={scoredDecision} locale={appLocale} />
          </>
        }
        updateSlot={
          <ReportInvestorUpdateSection update={suite.update} locale={appLocale} />
        }
        icMemoSlot={
          <ReportIcMemoSection memo={suite.ic_memo} locale={appLocale} />
        }
        onePagerSlot={
          <ReportOnePagerSection
            onePager={suite.one_pager}
            startup={detail}
            locale={appLocale}
          />
        }
      />

      <ReportFooterSection
        grounding={shaped.grounding}
        generatedAt={generatedAt}
        locale={appLocale}
      />
    </ReportShell>
  );
}
