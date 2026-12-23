// ── Founder report presentational components (Sub-project A Task 5) ─────
// Report-owned components: the validate page's EvidenceCard /
// DecisionMemoPanel / InvestorScorecardCard live inside a `"use client"`
// page module and cannot be imported into server code, so this file
// re-implements the same visual language (glass cards, badges, cite-links,
// border-s accents) on report-owned components.
//
// Server components throughout — the single `window.print()` caller lives
// in the `PrintButton.tsx` client island. All user-facing strings come from
// the `reports.*` (chrome) and `shared.*` (verdict/confidence/stage values)
// namespaces via getTranslations — no literals, no Arabic script
// (no-hardcoded-strings guard). Enum-ish values reuse the same shared
// labels as the history page (verdicts.*, confidence.*, stages.* with raw
// fallback); stored/model content (statements, claims, notes, signal keys)
// renders as stored.

import { Suspense, type ReactNode } from "react";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import {
  ArrowLeft,
  CheckCircle2,
  Clock,
  ExternalLink,
  FileText,
  FlaskConical,
  LineChart,
  Target,
  TrendingUp,
} from "lucide-react";
import LanguageSwitcher from "@/components/LanguageSwitcher";
import type { AppLocale } from "@/lib/i18n-path";
import { getVerdictColor, STRENGTH_COLOR } from "@/lib/utils";
import { PrintButton } from "./PrintButton";
import { ProductLinkChip } from "@/components/ProductLinkChip";
import type {
  ReportAssumption,
  ReportDecision,
  ReportEvidence,
  ReportExperiment,
  ReportStartup,
} from "@/lib/reports";

// History-page precedent: latin digits in both locales, ar-EG / en-US dates.
function formatNumber(n: number, locale: AppLocale): string {
  return new Intl.NumberFormat(
    locale === "ar" ? "ar-EG-u-nu-latn" : "en-US",
  ).format(n);
}

function formatDate(
  iso: string | null | undefined,
  locale: AppLocale,
): string {
  if (!iso) return "";
  return new Date(iso).toLocaleDateString(
    locale === "ar" ? "ar-EG-u-nu-latn" : "en-US",
    { year: "numeric", month: "short", day: "numeric" },
  );
}

function formatDateTime(
  iso: string | null | undefined,
  locale: AppLocale,
): string {
  if (!iso) return "";
  return new Date(iso).toLocaleString(
    locale === "ar" ? "ar-EG-u-nu-latn" : "en-US",
    { year: "numeric", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" },
  );
}

export async function ReportShell({
  backHref,
  locale,
  children,
  shareMemoSlot,
  exportActionsSlot,
}: {
  backHref: string;
  locale: AppLocale;
  children: ReactNode;
  shareMemoSlot?: ReactNode;
  exportActionsSlot?: ReactNode;
}) {
  const t = await getTranslations("reports");
  return (
    <div
      dir={locale === "ar" ? "rtl" : "ltr"}
      className="min-h-dvh founder-report"
    >
      <header className="glass border-b border-white/5 sticky top-0 z-40 report-chrome">
        <div className="container-app h-14 flex items-center gap-4">
          <Link
            href={backHref}
            className="glass glass-hover flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs text-slate-300 border border-white/5"
            aria-label={t("page.backToValidate")}
          >
            <ArrowLeft className="w-3.5 h-3.5 rtl:scale-x-[-1]" />
            {t("page.backToValidate")}
          </Link>
          <h1 className="font-bold text-slate-200 text-sm flex items-center gap-2">
            <FileText className="w-4 h-4 text-brand-400" />
            {t("page.title")}
          </h1>
          <div className="ms-auto flex items-center gap-2">
            <Suspense>
              <LanguageSwitcher locale={locale} />
            </Suspense>
            {shareMemoSlot}
            {exportActionsSlot ? exportActionsSlot : <PrintButton />}
          </div>
        </div>
      </header>
      <main className="pt-8 pb-16 px-6">
        <div className="container-app max-w-4xl flex flex-col gap-6">
          {children}
        </div>
      </main>
    </div>
  );
}

function SectionTitle({ icon, children }: { icon: ReactNode; children: ReactNode }) {
  return (
    <div className="flex items-center gap-2 mb-3">
      {icon}
      <h2 className="font-bold text-slate-200 text-sm">{children}</h2>
    </div>
  );
}

// ── Header: name / domain / stage / date ─────────────────────────────────
export async function ReportHeaderSection({
  startup,
  locale,
}: {
  startup: ReportStartup;
  locale: AppLocale;
}) {
  const t = await getTranslations("reports");
  const tShared = await getTranslations("shared");
  let stageLabel = startup.stage;
  try {
    const v = tShared(`stages.${startup.stage}`);
    stageLabel = v === `stages.${startup.stage}` ? startup.stage : v;
  } catch {
    stageLabel = startup.stage;
  }
  return (
    <section className="report-section">
      <h2 className="text-2xl font-black text-slate-100 mb-1">
        {startup.name}
      </h2>
      {startup.one_liner && (
        <p className="text-slate-400 text-sm mb-4">{startup.one_liner}</p>
      )}
      <ProductLinkChip text={startup.one_liner} className="inline-flex items-center gap-1 text-xs text-brand-400 hover:underline mb-4" />
      <div className="flex flex-wrap items-center gap-2 text-xs">
        {startup.domain && (
          <span className="px-2 py-0.5 rounded-full border border-white/5 text-slate-400">
            {t("header.domain")}: {startup.domain}
          </span>
        )}
        <span className="px-2 py-0.5 rounded-full border border-white/5 text-slate-400 capitalize">
          {t("header.stage")}: {stageLabel}
        </span>
        <span className="px-2 py-0.5 rounded-full border border-white/5 text-slate-400">
          {t("header.created")}: {formatDate(startup.created_at, locale)}
        </span>
      </div>
    </section>
  );
}

// ── Decision memo + verdict ──────────────────────────────────────────────
const VALID_VERDICTS = new Set(["go", "iterate", "stop", "test_more"]);
export async function ReportMemoSection({
  decision,
  validateHref,
}: {
  decision: ReportDecision | null;
  validateHref: string;
}) {
  const t = await getTranslations("reports");
  const tShared = await getTranslations("shared");
  const rawVerdict =
    typeof decision?.verdict === "string"
      ? decision.verdict.trim().toLowerCase()
      : "";
  const isValidVerdict = VALID_VERDICTS.has(rawVerdict);
  const verdictKey = rawVerdict === "test_more" ? "testMore" : rawVerdict;
  return (
    <section id="decision-memo" className="report-section">
      <SectionTitle icon={<LineChart className="w-4 h-4 text-brand-400" />}>
        {t("memo.title")}
      </SectionTitle>
      {!decision ? (
        <div className="glass rounded-2xl p-6 border border-white/5 text-center">
          <p className="text-slate-200 text-sm font-semibold mb-1">
            {t("memo.noDecision")}
          </p>
          <p className="text-slate-400 text-xs mb-4">{t("memo.noDecisionHint")}</p>
          <Link
            href={validateHref}
            className="btn-glow text-white text-xs font-semibold px-4 py-2 rounded-lg inline-flex items-center gap-1.5"
          >
            {t("memo.validateCta")}
          </Link>
        </div>
      ) : (
        <div
          className="glass rounded-2xl p-6 border"
          style={{ borderColor: `${getVerdictColor(decision.verdict)}40` }}
        >
          <div className="flex items-center gap-4 mb-6">
            <div>
              <span
                className="text-3xl font-black uppercase tracking-wider"
                style={{ color: getVerdictColor(decision.verdict) }}
              >
                {isValidVerdict
                  ? tShared(`verdicts.${verdictKey}`)
                  : decision.verdict}
              </span>
              <div className="flex items-center gap-3 mt-2">
                {decision.confidence && (
                  <span
                    className="badge"
                    style={{
                      background: `${getVerdictColor(decision.verdict)}20`,
                      color: getVerdictColor(decision.verdict),
                      border: `1px solid ${getVerdictColor(decision.verdict)}40`,
                    }}
                  >
                    {tShared(`confidence.${decision.confidence}`)}{" "}
                    {t("memo.confidence")}
                  </span>
                )}
                {typeof decision.sample_size === "number" &&
                  decision.sample_size > 0 && (
                    <span className="text-xs text-slate-500">
                      {t("memo.samplePattern", { n: decision.sample_size })}
                    </span>
                  )}
              </div>
            </div>
          </div>
          {decision.rationale && (
            <div className="mb-4">
              <div className="text-xs text-slate-500 uppercase tracking-wider mb-2">
                {t("memo.rationale")}
              </div>
              <p className="text-sm text-slate-300 leading-relaxed">
                {decision.rationale}
              </p>
            </div>
          )}
          {decision.next_experiment && (
            <div className="p-4 glass rounded-xl border-s-2 border-brand-500/60">
              <div className="text-xs text-slate-500 uppercase tracking-wider mb-1">
                {t("memo.nextExperiment")}
              </div>
              <p className="text-sm text-slate-200">{decision.next_experiment}</p>
            </div>
          )}
        </div>
      )}
    </section>
  );
}

// ── Assumptions + evidence (with source URLs) ────────────────────────────
const STRENGTH_KEY: Record<string, string> = {
  opinion: "opinion",
  intent: "intent",
  time_given: "timeGiven",
  contact_shared: "contactShared",
  commitment: "commitment",
};

async function EvidenceRow({ e }: { e: ReportEvidence }) {
  const t = await getTranslations("reports");
  const color =
    (STRENGTH_COLOR as Record<string, string>)[e.strength ?? ""] ?? "#94a3b8";
  const rawStrength = e.strength ?? "";
  const strengthKey = STRENGTH_KEY[rawStrength];
  const strengthLabel = strengthKey
    ? t(`evidence.strengths.${strengthKey}`)
    : rawStrength || t("evidence.strengths.unknown");
  const ungrounded =
    e.grounding_status === "unverified" ||
    e.grounding_status === "quarantined" ||
    (typeof e.grounding_status === "string" &&
      e.grounding_status.trim() === "");
  return (
    <div className="glass rounded-xl p-4 border border-white/5">
      <div className="flex items-start gap-3">
        <div
          className="w-1.5 h-1.5 rounded-full mt-1.5 shrink-0"
          style={{ background: color }}
        />
        <div className="flex-1 min-w-0">
          <p className="text-sm text-slate-200 mb-2">{e.claim}</p>
          <div className="flex flex-wrap items-center gap-2">
            <span
              className="badge text-xs"
              style={{
                background: `${color}20`,
                color,
                border: `1px solid ${color}40`,
              }}
            >
              {strengthLabel}
            </span>
            {e.evidence_type && (
              <span className="text-xs text-slate-500 uppercase tracking-wider">
                {e.evidence_type}
              </span>
            )}
            {typeof e.sample_size === "number" && e.sample_size > 1 && (
              <span className="text-xs text-slate-500">
                {t("memo.samplePattern", { n: e.sample_size })}
              </span>
            )}
            {ungrounded && (
              <span className="badge text-xs text-yellow-400 bg-yellow-500/10 border border-yellow-500/30 ms-auto">
                {t("evidence.unverifiedBadge")}
              </span>
            )}
            {e.source_url && (
              <a
                href={e.source_url}
                target="_blank"
                rel="noopener noreferrer"
                className="cite-link ms-auto"
              >
                <ExternalLink className="w-3 h-3" />
                {t("evidence.source")}
              </a>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

export async function ReportAssumptionsEvidenceSection({
  assumptions,
  evidence,
}: {
  assumptions: ReportAssumption[];
  evidence: ReportEvidence[];
}) {
  const t = await getTranslations("reports");
  return (
    <section id="project-evidence" className="report-section">
      <SectionTitle icon={<Target className="w-4 h-4 text-brand-400" />}>
        {t("assumptions.title")}
      </SectionTitle>
      {assumptions.length === 0 ? (
        <p className="text-xs text-slate-500 p-3 glass rounded-xl mb-4">
          {t("assumptions.empty")}
        </p>
      ) : (
        <div className="space-y-2 mb-4">
          {assumptions.map((a) => (
            <div key={a.id} className="glass rounded-xl p-4 border border-white/5">
              <p className="text-sm text-slate-200 mb-2">{a.statement}</p>
              <div className="flex flex-wrap items-center gap-1.5 text-xs">
                {a.category && (
                  <span className="px-2 py-0.5 rounded-full border border-white/5 text-slate-500 capitalize">
                    {a.category}
                  </span>
                )}
                {a.risk_level && (
                  <span className="px-2 py-0.5 rounded-full border border-white/5 text-slate-500 capitalize">
                    {a.risk_level}
                  </span>
                )}
                {a.status && (
                  <span className="px-2 py-0.5 rounded-full border border-white/5 text-slate-500 capitalize">
                    {a.status}
                  </span>
                )}
              </div>
              {a.reasoning && (
                <p className="text-xs text-slate-500 mt-2">{a.reasoning}</p>
              )}
            </div>
          ))}
        </div>
      )}
      <SectionTitle icon={<FileText className="w-4 h-4 text-brand-400" />}>
        {t("evidence.title")}
      </SectionTitle>
      {evidence.length === 0 ? (
        <p className="text-xs text-slate-500 p-3 glass rounded-xl">
          {t("evidence.empty")}
        </p>
      ) : (
        <div className="space-y-2">
          {evidence.map((e) => (
            <div id={`evidence-${e.id}`} key={e.id} className="scroll-mt-24">
              <EvidenceRow e={e} />
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

// ── Experiments + results ────────────────────────────────────────────────
export async function ReportExperimentsSection({
  experiments,
}: {
  experiments: ReportExperiment[];
}) {
  const t = await getTranslations("reports");
  return (
    <section className="report-section">
      <SectionTitle icon={<FlaskConical className="w-4 h-4 text-brand-400" />}>
        {t("experiments.title")}
      </SectionTitle>
      {experiments.length === 0 ? (
        <p className="text-xs text-slate-500 p-3 glass rounded-xl">
          {t("experiments.empty")}
        </p>
      ) : (
        <div className="space-y-4">
          {experiments.map((exp) => (
            <div
              key={exp.id}
              className="glass rounded-xl p-5 border border-white/5"
            >
              <div className="flex items-start justify-between gap-4 mb-3">
                <div>
                  {exp.design?.title && (
                    <h3 className="font-bold text-slate-100 mb-1">
                      {exp.design.title}
                    </h3>
                  )}
                  {exp.design?.description && (
                    <p className="text-sm text-slate-400">
                      {exp.design.description}
                    </p>
                  )}
                </div>
                {exp.type && (
                  <span className="badge badge-test shrink-0 capitalize">
                    {exp.type}
                  </span>
                )}
              </div>
              {(exp.design?.target_sample_size ||
                exp.design?.estimated_cost ||
                exp.design?.time_to_run) && (
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 mt-4">
                  {exp.design.target_sample_size && (
                    <div className="glass rounded-lg p-3">
                      <div className="text-xs text-slate-500 mb-1">
                        {t("experiments.targetSample")}
                      </div>
                      <div className="text-lg font-bold text-brand-400">
                        {t("experiments.targetSamplePattern", {
                          n: exp.design.target_sample_size,
                        })}
                      </div>
                    </div>
                  )}
                  {exp.design.estimated_cost && (
                    <div className="glass rounded-lg p-3">
                      <div className="text-xs text-slate-500 mb-1">
                        {t("experiments.estCost")}
                      </div>
                      <div className="text-lg font-bold text-green-400">
                        {exp.design.estimated_cost}
                      </div>
                    </div>
                  )}
                  {exp.design.time_to_run && (
                    <div className="glass rounded-lg p-3">
                      <div className="text-xs text-slate-500 mb-1">
                        {t("experiments.timeToRun")}
                      </div>
                      <div className="text-sm font-bold text-slate-200">
                        {exp.design.time_to_run}
                      </div>
                    </div>
                  )}
                </div>
              )}
              {exp.design?.success_criteria && (
                <div className="mt-3 p-3 glass rounded-lg border-s-2 border-green-500/50">
                  <div className="text-xs text-slate-500 mb-1">
                    {t("experiments.successCriteria")}
                  </div>
                  <div className="text-sm text-slate-300">
                    {exp.design.success_criteria}
                  </div>
                </div>
              )}
              {exp.design?.questions && exp.design.questions.length > 0 && (
                <div className="mt-3">
                  <div className="text-xs text-slate-500 mb-2">
                    {t("experiments.questions")}
                  </div>
                  <div className="space-y-2">
                    {exp.design.questions.map((q, i) => (
                      <div
                        key={q.id || i}
                        className="glass rounded-xl p-3 border border-white/5 flex items-start gap-3"
                      >
                        <span className="text-xs font-bold text-slate-500 shrink-0 mt-0.5">
                          {t("experiments.questionPattern", { n: i + 1 })}
                        </span>
                        <p className="text-sm text-slate-200">{q.text}</p>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

// ── Investor scorecard (staleness rule: latest WITH non-null scorecard) ───
const FIT_COLOR: Record<string, string> = {
  fundable: "#22c55e",
  not_yet: "#eab308",
  unfit: "#ef4444",
};

export async function ReportScorecardSection({
  scored,
  locale,
}: {
  scored: ReportDecision | null;
  locale: AppLocale;
}) {
  const t = await getTranslations("reports");
  return (
    <section className="report-section">
      <SectionTitle icon={<TrendingUp className="w-4 h-4 text-brand-400" />}>
        {t("scorecard.title")}
      </SectionTitle>
      {!scored?.scorecard ? (
        <div className="glass rounded-2xl p-6 border border-white/5 text-center">
          <p className="text-slate-200 text-sm font-semibold mb-1">
            {t("scorecard.noScore")}
          </p>
          <p className="text-slate-400 text-xs">{t("scorecard.noScoreHint")}</p>
        </div>
      ) : (
        <div
          className="glass rounded-2xl p-6 border"
          style={{
            borderColor: `${FIT_COLOR[scored.scorecard.verdict_fit] ?? "#94a3b8"}40`,
          }}
        >
          <p className="text-xs text-slate-500 mb-4">
            {t("scorecard.scoredOn", {
              date: formatDate(scored.created_at, locale),
            })}
          </p>
          <div className="flex items-center gap-3 mb-4">
            <span
              className="text-3xl font-black uppercase tracking-wider"
              style={{
                color: FIT_COLOR[scored.scorecard.verdict_fit] ?? "#94a3b8",
              }}
            >
              {scored.scorecard.overall_1_10}/10
            </span>
            <span
              className="badge"
              style={{
                background: `${FIT_COLOR[scored.scorecard.verdict_fit] ?? "#94a3b8"}20`,
                color: FIT_COLOR[scored.scorecard.verdict_fit] ?? "#94a3b8",
                border: `1px solid ${FIT_COLOR[scored.scorecard.verdict_fit] ?? "#94a3b8"}40`,
              }}
            >
              {t(
                `scorecard.fits.${scored.scorecard.verdict_fit === "not_yet" ? "notYet" : scored.scorecard.verdict_fit}`,
              )}
            </span>
          </div>
          <div className="space-y-2 mb-4">
            {scored.scorecard.signals.map((s) => (
              <div key={s.key} className="flex items-start gap-2 text-sm">
                <span className="text-xs text-slate-500 uppercase tracking-wider shrink-0 w-28">
                  {s.key.replace(/_/g, " ")}
                </span>
                <span className="text-sm font-bold text-slate-100 shrink-0 w-8">
                  {s.score_1_10}/10
                </span>
                <span className="text-sm text-slate-400">{s.note}</span>
              </div>
            ))}
          </div>
          {scored.scorecard.top_gaps.length > 0 && (
            <div className="p-3 glass rounded-lg border-s-2 border-yellow-500/50">
              <div className="text-xs text-slate-500 uppercase tracking-wider mb-1">
                {t("scorecard.topGaps")}
              </div>
              <ul className="text-sm text-slate-300 list-disc list-inside">
                {scored.scorecard.top_gaps.map((g, i) => (
                  <li key={`${g}-${i}`}>{g}</li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
    </section>
  );
}

// ── Footer: generated-at + grounding summary (persisted rows ONLY) ────────
// Run stats (tool_calls, verifier_approved, costs, trace) are SSE-only and
// must never be selected or rendered here.
export async function ReportFooterSection({
  grounding,
  generatedAt,
  locale,
}: {
  grounding: { total: number; grounded: number; quarantined: number };
  generatedAt: string;
  locale: AppLocale;
}) {
  const t = await getTranslations("reports");
  return (
    <section className="report-section">
      <div className="glass rounded-xl p-4 border border-white/5">
        <div className="flex flex-wrap gap-4 text-xs">
          <div className="flex items-center gap-1.5 text-slate-400">
            <Clock className="w-3.5 h-3.5" />
            {t("footer.generated", {
              date: formatDateTime(generatedAt, locale),
            })}
          </div>
          <div className="flex items-center gap-1.5 text-slate-400">
            <CheckCircle2 className="w-3.5 h-3.5" />
            {t("footer.groundingPattern", {
              grounded: formatNumber(grounding.grounded, locale),
              quarantined: formatNumber(grounding.quarantined, locale),
              total: formatNumber(grounding.total, locale),
            })}
          </div>
        </div>
      </div>
    </section>
  );
}

