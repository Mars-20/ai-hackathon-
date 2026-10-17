import type { ReactNode } from "react";
import { getTranslations } from "next-intl/server";
import {
  AlertTriangle,
  Award,
  Banknote,
  Briefcase,
  Calendar,
  CheckCircle2,
  Clock,
  Compass,
  DollarSign,
  Flame,
  HelpCircle,
  Layers,
  LineChart,
  PieChart,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Target,
  TrendingUp,
  Users,
  Zap,
} from "lucide-react";
import type { AppLocale } from "@/lib/i18n-path";
import type {
  InvestorIcMemoReport,
  InvestorOnePagerReport,
  InvestorUpdateReport,
} from "@/lib/types";
import type { ReportStartup } from "@/lib/reports";

function formatNumber(n: number, locale: AppLocale): string {
  return new Intl.NumberFormat(
    locale === "ar" ? "ar-EG-u-nu-latn" : "en-US",
  ).format(n);
}

function formatCurrency(n: number | undefined, locale: AppLocale, currency = "USD"): string {
  if (n === undefined || n === null) return "—";
  return new Intl.NumberFormat(locale === "ar" ? "ar-EG-u-nu-latn" : "en-US", {
    style: "currency",
    currency,
    maximumFractionDigits: 0,
  }).format(n);
}

function SectionHeading({ icon, title, subtitle }: { icon: ReactNode; title: string; subtitle?: string }) {
  return (
    <div className="mb-4">
      <div className="flex items-center gap-2 mb-1">
        {icon}
        <h2 className="font-bold text-slate-100 text-base">{title}</h2>
      </div>
      {subtitle && <p className="text-xs text-slate-400">{subtitle}</p>}
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// SYSTEM 1: Y Combinator & Carta Monthly Investor Update
// ─────────────────────────────────────────────────────────────────────────────
export async function ReportInvestorUpdateSection({
  update,
  locale,
}: {
  update: InvestorUpdateReport;
  locale: AppLocale;
}) {
  const t = await getTranslations("reports.suite.update");
  const vs = update.vital_signs;

  const runway = vs.runway_months ?? 12;
  const runwayBadgeColor =
    runway >= 18
      ? "bg-emerald-500/10 text-emerald-400 border-emerald-500/30"
      : runway >= 6
      ? "bg-amber-500/10 text-amber-400 border-amber-500/30"
      : "bg-rose-500/10 text-rose-400 border-rose-500/30";

  const runwayLabel =
    runway >= 18
      ? t("healthyRunway")
      : runway >= 6
      ? t("moderateRunway")
      : t("urgentRunway");

  return (
    <div className="space-y-6">
      {/* Top Banner with Period */}
      <div className="glass rounded-2xl p-6 border border-brand-500/20 bg-gradient-to-r from-brand-950/40 to-slate-900/60">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-2 mb-1">
              <Calendar className="w-4 h-4 text-brand-400" />
              <span className="text-xs font-semibold text-brand-400 uppercase tracking-wider">
                {update.period}
              </span>
            </div>
            <h1 className="text-xl font-bold text-slate-100">{t("title")}</h1>
            <p className="text-xs text-slate-400 mt-0.5">{t("subtitle")}</p>
          </div>
          <div className={`px-3 py-1.5 rounded-full border text-xs font-semibold ${runwayBadgeColor}`}>
            {runwayLabel}
          </div>
        </div>
      </div>

      {/* Vital Signs (Financial & Operational KPIs) */}
      <section className="report-section">
        <SectionHeading
          icon={<Banknote className="w-4 h-4 text-brand-400" />}
          title={t("vitalSigns")}
        />
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
          <div className="glass rounded-xl p-3.5 border border-white/5">
            <span className="text-[11px] text-slate-400 block mb-1">{t("cashInBank")}</span>
            <span className="text-base font-bold text-slate-100">
              {formatCurrency(vs.cash_in_bank, locale)}
            </span>
          </div>

          <div className="glass rounded-xl p-3.5 border border-white/5">
            <span className="text-[11px] text-slate-400 block mb-1">{t("monthlyBurn")}</span>
            <span className="text-base font-bold text-rose-400">
              {formatCurrency(vs.monthly_burn, locale)}
            </span>
          </div>

          <div className="glass rounded-xl p-3.5 border border-white/5">
            <span className="text-[11px] text-slate-400 block mb-1">{t("runway")}</span>
            <span className="text-base font-bold text-emerald-400">
              {vs.runway_months ? `${formatNumber(vs.runway_months, locale)} ${t("months")}` : "—"}
            </span>
          </div>

          <div className="glass rounded-xl p-3.5 border border-white/5">
            <span className="text-[11px] text-slate-400 block mb-1">{t("zeroCashDate")}</span>
            <span className="text-base font-bold text-slate-200">
              {vs.zero_cash_date || "—"}
            </span>
          </div>

          <div className="glass rounded-xl p-3.5 border border-white/5">
            <span className="text-[11px] text-slate-400 block mb-1">{t("mrr")}</span>
            <span className="text-base font-bold text-slate-100">
              {vs.mrr ? formatCurrency(vs.mrr, locale) : "Pre-Revenue"}
            </span>
          </div>

          <div className="glass rounded-xl p-3.5 border border-white/5">
            <span className="text-[11px] text-slate-400 block mb-1">{t("momGrowth")}</span>
            <span className="text-base font-bold text-brand-400">
              {vs.mom_growth_pct ? `+${formatNumber(vs.mom_growth_pct, locale)}%` : "—"}
            </span>
          </div>
        </div>
      </section>

      {/* Highlights & Lowlights (Radical Transparency 2-column Grid) */}
      <section className="report-section grid md:grid-cols-2 gap-4">
        {/* Highlights */}
        <div className="glass rounded-2xl p-5 border border-emerald-500/20 bg-emerald-950/10">
          <div className="flex items-center gap-2 mb-3">
            <CheckCircle2 className="w-4 h-4 text-emerald-400" />
            <h3 className="font-bold text-sm text-emerald-300">{t("highlights")}</h3>
          </div>
          {update.highlights.length === 0 ? (
            <p className="text-xs text-slate-400">{t("emptyHighlights")}</p>
          ) : (
            <ul className="space-y-2 text-xs text-slate-300">
              {update.highlights.map((h, i) => (
                <li key={`highlight-${i}`} className="flex items-start gap-2">
                  <span className="text-emerald-400 mt-0.5">•</span>
                  <span>{h}</span>
                </li>
              ))}
            </ul>
          )}
        </div>

        {/* Lowlights (Radical Transparency) */}
        <div className="glass rounded-2xl p-5 border border-amber-500/20 bg-amber-950/10">
          <div className="flex items-center gap-2 mb-3">
            <AlertTriangle className="w-4 h-4 text-amber-400" />
            <h3 className="font-bold text-sm text-amber-300">{t("lowlights")}</h3>
          </div>
          {update.lowlights.length === 0 ? (
            <p className="text-xs text-slate-400">{t("emptyLowlights")}</p>
          ) : (
            <ul className="space-y-2 text-xs text-slate-300">
              {update.lowlights.map((l, i) => (
                <li key={`lowlight-${i}`} className="flex items-start gap-2">
                  <span className="text-amber-400 mt-0.5">•</span>
                  <span>{l}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>

      {/* Product Roadmap Milestones */}
      <section className="report-section">
        <div className="glass rounded-2xl p-5 border border-white/5">
          <SectionHeading
            icon={<Compass className="w-4 h-4 text-brand-400" />}
            title={t("roadmap")}
          />
          {update.roadmap_updates.length === 0 ? (
            <p className="text-xs text-slate-400">{t("emptyRoadmap")}</p>
          ) : (
            <div className="grid sm:grid-cols-2 gap-3 mt-2">
              {update.roadmap_updates.map((item, i) => (
                <div key={`roadmap-${i}`} className="glass rounded-xl p-3 border border-white/5 flex items-start gap-2.5">
                  <div className="w-5 h-5 rounded-md bg-brand-500/20 text-brand-300 flex items-center justify-center shrink-0 text-xs font-bold mt-0.5">
                    {i + 1}
                  </div>
                  <span className="text-xs text-slate-300">{item}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      </section>

      {/* The Asks (How Investors Can Help) */}
      <section className="report-section">
        <div className="glass rounded-2xl p-5 border border-brand-500/30 bg-brand-950/20">
          <SectionHeading
            icon={<Sparkles className="w-4 h-4 text-brand-400" />}
            title={t("asks")}
          />
          {update.asks.length === 0 ? (
            <p className="text-xs text-slate-400">{t("emptyAsks")}</p>
          ) : (
            <div className="space-y-2.5 mt-2">
              {update.asks.map((ask, i) => (
                <div key={`ask-${i}`} className="glass rounded-xl p-3.5 border border-brand-500/20 flex items-start gap-3">
                  <Users className="w-4 h-4 text-brand-400 shrink-0 mt-0.5" />
                  <span className="text-xs font-medium text-slate-200">{ask}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      </section>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// SYSTEM 2: Sequoia Capital Investment Committee (IC) Memo
// ─────────────────────────────────────────────────────────────────────────────
export async function ReportIcMemoSection({
  memo,
  locale,
}: {
  memo: InvestorIcMemoReport;
  locale: AppLocale;
}) {
  const t = await getTranslations("reports.suite.icMemo");

  return (
    <div className="space-y-6">
      {/* Header Banner */}
      <div className="glass rounded-2xl p-6 border border-brand-500/20 bg-gradient-to-r from-brand-950/40 to-slate-900/60">
        <div className="flex items-center gap-2 mb-1">
          <Briefcase className="w-4 h-4 text-brand-400" />
          <span className="text-xs font-semibold text-brand-400 uppercase tracking-wider">
            Sequoia / Benchmark IC Standard
          </span>
        </div>
        <h1 className="text-xl font-bold text-slate-100">{t("title")}</h1>
        <p className="text-xs text-slate-400 mt-0.5">{t("subtitle")}</p>
      </div>

      {/* Investment Thesis (Executive Hook) */}
      <section className="report-section">
        <div className="glass rounded-2xl p-6 border-s-4 border-s-brand-400 border border-white/5 bg-brand-950/10">
          <span className="text-xs text-brand-400 uppercase tracking-wider font-semibold block mb-2">
            {t("thesis")}
          </span>
          <p className="text-sm font-medium text-slate-100 leading-relaxed">
            {memo.thesis}
          </p>
        </div>
      </section>

      {/* Problem & Verified Primary Customer Evidence */}
      <section className="report-section">
        <div className="glass rounded-2xl p-6 border border-white/5 space-y-4">
          <SectionHeading
            icon={<Target className="w-4 h-4 text-brand-400" />}
            title={t("problem")}
          />
          <p className="text-xs text-slate-300 leading-relaxed">
            {memo.problem_statement}
          </p>

          <div className="pt-2">
            <span className="text-[11px] text-slate-400 font-semibold uppercase tracking-wider block mb-2">
              {t("customerEvidence")}
            </span>
            <div className="space-y-2">
              {memo.customer_evidence_quotes.map((q, idx) => (
                <div
                  key={`quote-${idx}`}
                  className="glass rounded-xl p-3 border border-white/5 flex items-start gap-2.5 text-xs text-slate-300 italic"
                >
                  <span className="text-brand-400 text-sm font-bold">“</span>
                  <span>{q}</span>
                  <span className="text-brand-400 text-sm font-bold">”</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      </section>

      {/* Bottom-Up Market Sizing Grid */}
      <section className="report-section">
        <div className="glass rounded-2xl p-6 border border-white/5">
          <SectionHeading
            icon={<PieChart className="w-4 h-4 text-brand-400" />}
            title={t("marketSizing")}
            subtitle={memo.market_sizing.methodology}
          />
          <div className="grid sm:grid-cols-3 gap-3 mt-3">
            <div className="glass rounded-xl p-4 border border-white/5 text-center">
              <span className="text-xs text-slate-400 uppercase tracking-wider block mb-1">
                {t("tam")}
              </span>
              <span className="text-lg font-black text-slate-100">
                {memo.market_sizing.tam}
              </span>
            </div>
            <div className="glass rounded-xl p-4 border border-brand-500/20 text-center bg-brand-950/20">
              <span className="text-xs text-brand-400 uppercase tracking-wider block mb-1">
                {t("sam")}
              </span>
              <span className="text-lg font-black text-brand-300">
                {memo.market_sizing.sam}
              </span>
            </div>
            <div className="glass rounded-xl p-4 border border-emerald-500/20 text-center bg-emerald-950/20">
              <span className="text-xs text-emerald-400 uppercase tracking-wider block mb-1">
                {t("som")}
              </span>
              <span className="text-lg font-black text-emerald-300">
                {memo.market_sizing.som}
              </span>
            </div>
          </div>
        </div>
      </section>

      {/* Unit Economics & Moat */}
      <section className="report-section grid md:grid-cols-2 gap-4">
        {/* Unit Economics */}
        <div className="glass rounded-2xl p-5 border border-white/5">
          <SectionHeading
            icon={<LineChart className="w-4 h-4 text-brand-400" />}
            title={t("unitEconomics")}
          />
          <div className="grid grid-cols-2 gap-3 text-xs">
            <div className="glass rounded-xl p-3 border border-white/5">
              <span className="text-slate-400 block mb-1">{t("cac")}</span>
              <span className="text-sm font-bold text-slate-100">
                {formatCurrency(memo.unit_economics.cac, locale)}
              </span>
            </div>
            <div className="glass rounded-xl p-3 border border-white/5">
              <span className="text-slate-400 block mb-1">{t("ltv")}</span>
              <span className="text-sm font-bold text-emerald-400">
                {formatCurrency(memo.unit_economics.ltv, locale)}
              </span>
            </div>
            <div className="glass rounded-xl p-3 border border-white/5">
              <span className="text-slate-400 block mb-1">{t("grossMargin")}</span>
              <span className="text-sm font-bold text-brand-300">
                {memo.unit_economics.gross_margin_pct}%
              </span>
            </div>
            <div className="glass rounded-xl p-3 border border-white/5">
              <span className="text-slate-400 block mb-1">{t("payback")}</span>
              <span className="text-sm font-bold text-slate-100">
                {memo.unit_economics.payback_months} {locale === "ar" ? "أشهر" : "months"}
              </span>
            </div>
          </div>
        </div>

        {/* Defensibility & Moat */}
        <div className="glass rounded-2xl p-5 border border-white/5">
          <SectionHeading
            icon={<ShieldCheck className="w-4 h-4 text-brand-400" />}
            title={t("moat")}
          />
          <p className="text-xs text-slate-300 leading-relaxed mb-4">
            {memo.moat}
          </p>
          <div className="p-3 rounded-xl bg-white/5 border border-white/10 flex items-center gap-2.5 text-xs text-slate-300">
            <Zap className="w-4 h-4 text-amber-400 shrink-0" />
            <span>High switching barriers with deeply embedded automated operations.</span>
          </div>
        </div>
      </section>

      {/* Existential Risks & Active Mitigations */}
      <section className="report-section">
        <div className="glass rounded-2xl p-5 border border-white/5">
          <SectionHeading
            icon={<ShieldAlert className="w-4 h-4 text-rose-400" />}
            title={t("risks")}
          />
          <div className="space-y-3 mt-3">
            {memo.risks_mitigations.map((item, idx) => (
              <div
                key={`risk-${idx}`}
                className="glass rounded-xl p-3.5 border border-white/5 grid sm:grid-cols-2 gap-3 text-xs"
              >
                <div>
                  <span className="text-rose-400 font-semibold block mb-1">
                    {t("risk")}:
                  </span>
                  <p className="text-slate-200">{item.risk}</p>
                </div>
                <div className="border-s sm:border-s border-white/10 sm:ps-3">
                  <span className="text-emerald-400 font-semibold block mb-1">
                    {t("mitigation")}:
                  </span>
                  <p className="text-slate-300">{item.mitigation}</p>
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Financing Round & Capital Allocation */}
      <section className="report-section">
        <div className="glass rounded-2xl p-6 border border-brand-500/30 bg-brand-950/20">
          <SectionHeading
            icon={<DollarSign className="w-4 h-4 text-brand-400" />}
            title={t("financing")}
          />
          <div className="grid sm:grid-cols-3 gap-3 mb-4">
            <div className="glass rounded-xl p-3.5 border border-white/5">
              <span className="text-xs text-slate-400 block mb-1">{t("targetAmount")}</span>
              <span className="text-base font-bold text-slate-100">
                {formatCurrency(memo.financing_ask.target_amount, locale, memo.financing_ask.currency)}
              </span>
            </div>
            <div className="glass rounded-xl p-3.5 border border-white/5">
              <span className="text-xs text-slate-400 block mb-1">{t("instrument")}</span>
              <span className="text-base font-bold text-slate-200">
                {memo.financing_ask.instrument || "SAFE"}
              </span>
            </div>
            <div className="glass rounded-xl p-3.5 border border-white/5">
              <span className="text-xs text-slate-400 block mb-1">{t("valuationCap")}</span>
              <span className="text-base font-bold text-brand-300">
                {memo.financing_ask.valuation_cap
                  ? formatCurrency(memo.financing_ask.valuation_cap, locale, memo.financing_ask.currency)
                  : "Uncapped"}
              </span>
            </div>
          </div>

          {memo.financing_ask.use_of_proceeds && memo.financing_ask.use_of_proceeds.length > 0 && (
            <div>
              <span className="text-xs text-slate-400 uppercase tracking-wider font-semibold block mb-2">
                {t("useOfProceeds")}
              </span>
              <div className="grid sm:grid-cols-3 gap-2">
                {memo.financing_ask.use_of_proceeds.map((u, i) => (
                  <div key={`proceed-${i}`} className="glass rounded-lg p-2.5 border border-white/5 text-xs flex justify-between items-center">
                    <span className="text-slate-300">{u.category}</span>
                    <span className="font-bold text-brand-400">{u.pct}%</span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </section>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// SYSTEM 3: Executive One-Pager (Teaser Sheet)
// ─────────────────────────────────────────────────────────────────────────────
export async function ReportOnePagerSection({
  onePager,
  startup,
  locale,
}: {
  onePager: InvestorOnePagerReport;
  startup: ReportStartup;
  locale: AppLocale;
}) {
  const t = await getTranslations("reports.suite.onePager");

  return (
    <div className="one-pager-container space-y-6">
      {/* Executive Header Box */}
      <div className="glass rounded-2xl p-6 border border-white/10 bg-slate-900/80">
        <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-white/10">
          <div>
            <div className="flex items-center gap-2 mb-1">
              <h1 className="text-2xl font-black text-slate-100">{startup.name}</h1>
              <span className="px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-brand-500/20 text-brand-300 border border-brand-500/30">
                {startup.stage.toUpperCase()}
              </span>
            </div>
            <p className="text-xs text-slate-300 max-w-xl">{onePager.headline}</p>
          </div>

          <div className="flex items-center gap-2 px-3 py-1.5 rounded-full bg-emerald-500/10 border border-emerald-500/20 text-emerald-300 text-xs font-semibold">
            <Award className="w-3.5 h-3.5 text-emerald-400" />
            <span>{t("verifiedBadge")}</span>
          </div>
        </div>

        {/* 4-Metric Hero Band */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-4">
          {onePager.metrics_band.map((m, idx) => (
            <div key={`metric-${idx}`} className="glass rounded-xl p-3 border border-white/5 text-center">
              <span className="text-[11px] text-slate-400 uppercase tracking-wider block mb-1">
                {m.label}
              </span>
              <span className="text-base font-black text-slate-100 block">{m.value}</span>
              {m.subtext && (
                <span className="text-[10px] text-slate-500 block mt-0.5">{m.subtext}</span>
              )}
            </div>
          ))}
        </div>
      </div>

      {/* Core Narrative: 3 Key Columns */}
      <div className="grid md:grid-cols-3 gap-4">
        {/* Problem */}
        <div className="glass rounded-2xl p-5 border border-white/5 flex flex-col justify-between">
          <div>
            <div className="flex items-center gap-2 mb-2">
              <Target className="w-4 h-4 text-rose-400" />
              <h3 className="font-bold text-xs uppercase tracking-wider text-rose-300">
                {t("problem")}
              </h3>
            </div>
            <p className="text-xs text-slate-300 leading-relaxed">{onePager.problem}</p>
          </div>
        </div>

        {/* Solution */}
        <div className="glass rounded-2xl p-5 border border-white/5 flex flex-col justify-between">
          <div>
            <div className="flex items-center gap-2 mb-2">
              <Sparkles className="w-4 h-4 text-brand-400" />
              <h3 className="font-bold text-xs uppercase tracking-wider text-brand-300">
                {t("solution")}
              </h3>
            </div>
            <p className="text-xs text-slate-300 leading-relaxed">{onePager.solution}</p>
          </div>
        </div>

        {/* Moat */}
        <div className="glass rounded-2xl p-5 border border-white/5 flex flex-col justify-between">
          <div>
            <div className="flex items-center gap-2 mb-2">
              <ShieldCheck className="w-4 h-4 text-emerald-400" />
              <h3 className="font-bold text-xs uppercase tracking-wider text-emerald-300">
                {t("moat")}
              </h3>
            </div>
            <p className="text-xs text-slate-300 leading-relaxed">{onePager.moat}</p>
          </div>
        </div>
      </div>

      {/* Bottom Row: Market & Team & Round */}
      <div className="grid md:grid-cols-2 gap-4">
        {/* Team Pedigree */}
        <div className="glass rounded-2xl p-5 border border-white/5">
          <div className="flex items-center gap-2 mb-2.5">
            <Users className="w-4 h-4 text-brand-400" />
            <h3 className="font-bold text-xs uppercase tracking-wider text-slate-200">
              {t("team")}
            </h3>
          </div>
          <ul className="space-y-1.5 text-xs text-slate-300">
            {onePager.team_highlights.map((h, i) => (
              <li key={`team-${i}`} className="flex items-start gap-2">
                <span className="text-brand-400">•</span>
                <span>{h}</span>
              </li>
            ))}
          </ul>
        </div>

        {/* Round Summary */}
        <div className="glass rounded-2xl p-5 border border-brand-500/20 bg-brand-950/20">
          <div className="flex items-center gap-2 mb-2.5">
            <DollarSign className="w-4 h-4 text-brand-400" />
            <h3 className="font-bold text-xs uppercase tracking-wider text-brand-300">
              {t("round")}
            </h3>
          </div>
          <p className="text-xs text-slate-200 leading-relaxed font-medium mb-3">
            {onePager.ask_summary}
          </p>
          <div className="text-[11px] text-slate-400">
            {t("market")}: <span className="text-slate-200 font-semibold">{onePager.target_market}</span>
          </div>
        </div>
      </div>
    </div>
  );
}
