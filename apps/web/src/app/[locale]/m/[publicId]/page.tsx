import { notFound } from "next/navigation";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import type { Metadata } from "next";
import {
  Brain,
  ShieldCheck,
  Target,
  ExternalLink,
  ArrowRight,
  ArrowLeft,
  Sparkles,
  Users,
} from "lucide-react";
import { z } from "zod";
import { createServiceRoleClient } from "@/lib/supabase/server";
import { getVerdictColor, getRiskColor, STRENGTH_COLOR } from "@/lib/utils";

interface PageProps {
  params: Promise<{ locale: string; publicId: string }>;
}

const publicMemoSchema = z.object({
  name: z.string(),
  domain: z.string().nullable().optional(),
  one_liner: z.string().nullable().optional(),
  target_customer: z.string().nullable().optional(),
  business_model: z.string().nullable().optional(),
  stage: z.string().nullable().optional(),
  published_at: z.string().nullable().optional(),
  decision: z.object({
    verdict: z.string().nullable().optional(),
    confidence: z.string().nullable().optional(),
    rationale: z.string().nullable().optional(),
    next_experiment: z.string().nullable().optional(),
  }).nullable().optional(),
  assumptions: z.array(z.object({
    id: z.string().nullable().optional(),
    statement: z.string(),
    reasoning: z.string().nullable().optional(),
    risk_level: z.string().nullable().optional(),
  })).optional(),
  evidence: z.array(z.object({
    id: z.string(),
    claim: z.string(),
    strength: z.string().nullable().optional(),
    evidence_type: z.string().nullable().optional(),
    source_url: z.string().nullable().optional(),
  })).optional(),
}).passthrough();
type PublicMemo = z.infer<typeof publicMemoSchema>;

function safeSourceUrl(value: string | null | undefined): string | null {
  if (!value) return null;
  try {
    const protocol = new URL(value).protocol;
    return protocol === "http:" || protocol === "https:" ? value : null;
  } catch {
    return null;
  }
}

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { publicId } = await params;
  const admin = createServiceRoleClient();

  const { data: startup } = await admin
    .from("startups")
    .select("name, one_liner, is_public")
    .eq("public_id", publicId)
    .eq("is_public", true)
    .maybeSingle();

  if (!startup) {
    return { title: "Validation Memo" };
  }

  return {
    title: `${startup.name} — Verified Validation Memo`,
    description: startup.one_liner || "Startup validation memo and decision analysis.",
    openGraph: {
      title: `${startup.name} — Validation Copilot Memo`,
      description: startup.one_liner || "Startup validation memo verified with anti-hallucination audit.",
    },
  };
}

export default async function PublicMemoPage({ params }: PageProps) {
  const { publicId, locale } = await params;
  const isAr = locale === "ar";
  const t = await getTranslations({ locale, namespace: "publicMemo" });

  const admin = createServiceRoleClient();

  // Try RPC first, fallback to direct query
  let memo: PublicMemo | null = null;
  const { data: rpcData, error: rpcErr } = await admin.rpc("get_public_memo", {
    p_public_id: publicId,
  });

  const rpcMemo = !rpcErr ? publicMemoSchema.safeParse(rpcData) : null;
  if (rpcMemo?.success) {
    memo = rpcMemo.data;
  } else {
    // Fallback: direct select
    const { data: startup } = await admin
      .from("startups")
      .select("id, name, domain, one_liner, stage, target_customer, business_model, published_at, is_public")
      .eq("public_id", publicId)
      .eq("is_public", true)
      .maybeSingle();

    if (!startup) {
      notFound();
    }

    const { data: decision } = await admin
      .from("decisions")
      .select("verdict, confidence, rationale, next_experiment, sample_size, scorecard, created_at")
      .eq("startup_id", startup.id)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    const { data: assumptions } = await admin
      .from("assumptions")
      .select("id, statement, category, risk_level, status, reasoning")
      .eq("startup_id", startup.id);

    const { data: evidence } = await admin
      .from("evidence")
      .select("id, claim, evidence_type, source_type, strength, source_url, sample_size, grounding_status")
      .eq("startup_id", startup.id);

    const directMemo = publicMemoSchema.safeParse({
      ...startup,
      decision,
      assumptions: assumptions || [],
      evidence: evidence || [],
    });
    if (!directMemo.success) notFound();
    memo = directMemo.data;
  }

  if (!memo) {
    notFound();
  }

  const decision = memo.decision;
  const assumptions = memo.assumptions || [];
  const evidence = memo.evidence || [];
  const primaryEvidence = evidence.filter((e) => e.evidence_type === "primary");
  const secondaryEvidence = evidence.filter((e) => e.evidence_type === "secondary");

  const formattedDate = memo.published_at
    ? new Date(memo.published_at).toLocaleDateString(isAr ? "ar-EG" : "en-US", {
        year: "numeric",
        month: "long",
        day: "numeric",
      })
    : "";

  return (
    <div className={`min-h-screen bg-[#080b14] text-slate-100 flex flex-col ${isAr ? "rtl" : "ltr"}`}>
      {/* Top Navigation */}
      <header className="glass border-b border-white/5 sticky top-0 z-30 backdrop-blur-md px-4 py-3">
        <div className="max-w-4xl mx-auto flex items-center justify-between gap-4">
          <Link href={`/${locale}`} className="flex items-center gap-2 text-slate-400 hover:text-slate-200 transition-colors">
            <Brain className="w-5 h-5 text-brand-400" />
            <span className="font-bold text-sm tracking-tight">
              Validation <span className="gradient-text">Copilot</span>
            </span>
          </Link>

          <div className="flex items-center gap-2">
            <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-emerald-500/10 border border-emerald-500/20 text-xs font-semibold text-emerald-400">
              <ShieldCheck className="w-3.5 h-3.5" />
              <span>{t("verifiedAudit")}</span>
            </div>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 max-w-4xl w-full mx-auto p-4 sm:p-6 space-y-6">
        {/* Startup Overview Card */}
        <div className="glass rounded-2xl p-6 border border-white/10 relative overflow-hidden bg-gradient-to-br from-white/[0.04] to-transparent">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-4">
            <div>
              <span className="text-xs font-semibold px-2.5 py-1 rounded-full bg-brand-500/10 text-brand-400 border border-brand-500/20 inline-block mb-2">
                {memo.domain || "Startup"}
              </span>
              <h1 className="text-2xl sm:text-3xl font-black text-slate-100 tracking-tight mb-1">
                {memo.name}
              </h1>
              <p className="text-sm text-slate-300 leading-relaxed max-w-2xl">
                {memo.one_liner}
              </p>
            </div>
            {formattedDate && (
              <div className="text-xs text-slate-500 sm:text-end shrink-0">
                {t("publishedOn", { date: formattedDate })}
              </div>
            )}
          </div>

          <div className="flex flex-wrap gap-2 pt-2 border-t border-white/5 text-xs text-slate-400">
            {memo.target_customer && (
              <span className="glass px-2.5 py-1 rounded-lg">👤 {memo.target_customer}</span>
            )}
            {memo.business_model && (
              <span className="glass px-2.5 py-1 rounded-lg">💰 {memo.business_model}</span>
            )}
            {memo.stage && (
              <span className="glass px-2.5 py-1 rounded-lg capitalize">🚦 {memo.stage}</span>
            )}
          </div>
        </div>

        {/* Executive Verdict Card */}
        {decision && (
          <div className="glass rounded-2xl p-6 border border-brand-500/30 bg-gradient-to-br from-brand-500/10 via-transparent to-accent-500/5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-white/5">
              <div className="flex items-center gap-3">
                <span className="text-xs uppercase tracking-wider text-slate-400 font-semibold">
                  {t("verdictTitle")}:
                </span>
                <span
                  className="px-3.5 py-1.5 rounded-xl font-black text-sm uppercase tracking-wider shadow-lg"
                  style={{
                    backgroundColor: `${getVerdictColor(decision.verdict ?? "")}20`,
                    color: getVerdictColor(decision.verdict ?? ""),
                    border: `1px solid ${getVerdictColor(decision.verdict ?? "")}40`,
                  }}
                >
                  {decision.verdict}
                </span>
              </div>

              {decision.confidence && (
                <div className="flex items-center gap-2">
                  <span className="text-xs text-slate-400">{t("confidenceTitle")}:</span>
                  <span className="badge text-xs uppercase font-bold px-2.5 py-1 rounded-lg glass text-slate-200">
                    {decision.confidence}
                  </span>
                </div>
              )}
            </div>

            {decision.rationale && (
              <div>
                <h3 className="text-xs font-semibold text-slate-400 uppercase tracking-wider mb-1.5">
                  {t("rationaleTitle")}
                </h3>
                <p className="text-sm text-slate-200 leading-relaxed bg-black/20 p-4 rounded-xl border border-white/5">
                  {decision.rationale}
                </p>
              </div>
            )}

            {decision.next_experiment && (
              <div className="p-4 glass rounded-xl border-s-2 border-brand-500/60 bg-brand-500/5">
                <div className="text-xs font-semibold text-brand-400 uppercase tracking-wider mb-1">
                  {t("nextExperiment")}
                </div>
                <p className="text-sm text-slate-200">{decision.next_experiment}</p>
              </div>
            )}
          </div>
        )}

        {/* Evidence & Commitment Ladder */}
        <section className="space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Users className="w-4 h-4 text-emerald-400" />
              <h2 className="text-base font-bold text-slate-100">
                {t("evidenceTitle", { count: evidence.length })}
              </h2>
            </div>
            <div className="text-xs text-slate-400">
              {primaryEvidence.length} {t("primaryEvidence")} • {secondaryEvidence.length} {t("secondaryEvidence")}
            </div>
          </div>

          <div className="grid grid-cols-1 gap-2.5">
            {evidence.map((e) => {
              const sourceUrl = safeSourceUrl(e.source_url);
              return (
                <div key={e.id} className="glass rounded-xl p-4 border border-white/5 space-y-2">
                  <div className="flex items-start justify-between gap-3">
                    <p className="text-sm text-slate-200 leading-relaxed flex-1">{e.claim}</p>
                    <span
                      className="text-[11px] font-semibold px-2 py-0.5 rounded-full shrink-0 uppercase"
                      style={{
                        backgroundColor: `${STRENGTH_COLOR[e.strength as keyof typeof STRENGTH_COLOR] || "#74c0fc"}20`,
                        color: STRENGTH_COLOR[e.strength as keyof typeof STRENGTH_COLOR] || "#74c0fc",
                        border: `1px solid ${STRENGTH_COLOR[e.strength as keyof typeof STRENGTH_COLOR] || "#74c0fc"}40`,
                      }}
                    >
                      {e.strength}
                    </span>
                  </div>
                  {sourceUrl && (
                    <div className="pt-1">
                      <a
                        href={sourceUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1.5 text-xs text-brand-400 hover:underline break-all"
                      >
                        <ExternalLink className="w-3 h-3 shrink-0" />
                        <span>{sourceUrl}</span>
                      </a>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </section>

        {/* Risk-Ranked Assumptions */}
        {assumptions.length > 0 && (
          <section className="space-y-3">
            <div className="flex items-center gap-2">
              <Target className="w-4 h-4 text-brand-400" />
              <h2 className="text-base font-bold text-slate-100">
                {t("assumptionsTitle", { count: assumptions.length })}
              </h2>
            </div>

            <div className="grid grid-cols-1 gap-2">
              {assumptions.map((a, i) => (
                <div key={a.id || i} className="glass rounded-xl p-3.5 border border-white/5 flex items-start gap-3">
                  <span className="text-xs font-mono text-slate-500 mt-0.5">#{i + 1}</span>
                  <div className="flex-1 min-w-0">
                    <p className="text-sm text-slate-200">{a.statement}</p>
                    {a.reasoning && (
                      <p className="text-xs text-slate-400 mt-1">{a.reasoning}</p>
                    )}
                  </div>
                  <span
                    className="text-xs font-semibold px-2 py-0.5 rounded-md uppercase shrink-0"
                    style={{
                      backgroundColor: `${getRiskColor(a.risk_level ?? "")}20`,
                      color: getRiskColor(a.risk_level ?? ""),
                    }}
                  >
                    {a.risk_level}
                  </span>
                </div>
              ))}
            </div>
          </section>
        )}

        {/* CTA Card for Investors & Visitors */}
        <div className="glass rounded-2xl p-6 border border-white/10 text-center bg-gradient-to-t from-brand-500/10 to-transparent mt-8 space-y-3">
          <Sparkles className="w-8 h-8 text-brand-400 mx-auto" />
          <h3 className="text-lg font-bold text-slate-100">{t("ctaTitle")}</h3>
          <p className="text-xs text-slate-400 max-w-md mx-auto">
            {t("ctaDesc")}
          </p>
          <div className="pt-2">
            <Link
              href={`/${locale}/validate`}
              className="btn-primary py-2.5 px-6 rounded-xl text-sm font-semibold inline-flex items-center gap-2 shadow-lg shadow-brand-500/20"
            >
              <span>{t("ctaButton")}</span>
              {isAr ? <ArrowLeft className="w-4 h-4" /> : <ArrowRight className="w-4 h-4" />}
            </Link>
          </div>
        </div>
      </main>

      {/* Footer */}
      <footer className="border-t border-white/5 py-4 text-center text-xs text-slate-500">
        <span>{t("verifiedBy")} </span>
        <span className="font-semibold text-slate-400">Validation Copilot — AI-OS</span>
      </footer>
    </div>
  );
}
