"use client";

import { useState } from "react";
import Link from "next/link";
import { useLocale } from "next-intl";
import { ArrowLeft, Layout, Loader2, AlertCircle, CheckCircle2 } from "lucide-react";
import { withLocale, type AppLocale } from "@/lib/i18n-path";
import { cn } from "@/lib/utils";

interface GeneratedSection {
  sectionType?: string;
  section_type?: string;
  headline?: string;
  bodyText?: string;
  body?: string;
  ctaLabel?: string;
  cta_text?: string;
  layoutNotes?: string;
}

export default function LandingDashboardPage() {
  const locale = useLocale() as AppLocale;
  const [valueProp, setValueProp] = useState("");
  const [assumption, setAssumption] = useState("");
  const [icpDescription, setIcpDescription] = useState("");
  const [ctaGoal, setCtaGoal] = useState("sign_up");
  const [pdplConsent, setPdplConsent] = useState(false);
  const [result, setResult] = useState<{
    heroHeadline?: string;
    heroCta?: string;
    sections?: GeneratedSection[];
    audit?: unknown;
  } | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [openSection, setOpenSection] = useState<string | null>(null);

  const handleRun = async () => {
    if (!valueProp.trim() || isLoading) return;
    setIsLoading(true);
    setError(null);
    setResult(null);
    try {
      const res = await fetch("/api/agent/landing-page", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          validated_value_prop: valueProp,
          riskiest_assumption: assumption,
          icp_description: icpDescription,
          cta_goal: ctaGoal,
          pdpl_consent: pdplConsent,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        const errMsg =
          typeof json.error === "object" && json.error?.message
            ? json.error.message
            : typeof json.error === "string"
              ? json.error
              : `Error ${res.status}`;
        throw new Error(errMsg);
      }
      const data = json.data ?? json;
      setResult(data);
      if (Array.isArray(data?.sections) && data.sections.length > 0) {
        setOpenSection("0");
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div dir={locale === "ar" ? "rtl" : "ltr"} className="min-h-dvh flex flex-col bg-slate-950">
      <header className="glass border-b border-white/5 sticky top-0 z-40">
        <div className="container-app h-14 flex items-center gap-4">
          <Link href={withLocale("/dashboard", locale)} className="flex items-center gap-2 text-slate-400 hover:text-slate-200 transition-colors">
            <ArrowLeft className="w-4 h-4" />
          </Link>
          <Layout className="w-5 h-5 text-brand-400" />
          <span className="font-bold text-sm text-slate-200">Landing Page Agent</span>
        </div>
      </header>

      <div className="flex-1 flex flex-col lg:flex-row">
        <aside className="w-full lg:w-80 glass border-b lg:border-b-0 lg:border-e border-white/5 p-4 flex flex-col gap-4">
          <div>
            <label className="text-xs font-semibold text-slate-400 uppercase tracking-wider mb-2 block">Validated Value Proposition</label>
            <textarea
              value={valueProp}
              onChange={(e) => setValueProp(e.target.value)}
              placeholder="e.g. AI-powered inventory management for Egyptian SMEs"
              rows={3}
              className="w-full bg-white/5 border border-white/10 rounded-xl p-3 text-sm text-slate-200 placeholder:text-slate-500 outline-none focus:border-brand-500/50 resize-none"
            />
          </div>
          <div>
            <label className="text-xs font-semibold text-slate-400 uppercase tracking-wider mb-2 block">Riskiest Assumption</label>
            <input
              value={assumption}
              onChange={(e) => setAssumption(e.target.value)}
              placeholder="e.g. SMEs will pay for automation"
              className="w-full bg-white/5 border border-white/10 rounded-xl px-3 py-2 text-sm text-slate-200 placeholder:text-slate-500 outline-none focus:border-brand-500/50"
            />
          </div>
          <div>
            <label className="text-xs font-semibold text-slate-400 uppercase tracking-wider mb-2 block">ICP Description</label>
            <input
              value={icpDescription}
              onChange={(e) => setIcpDescription(e.target.value)}
              placeholder="e.g. Retail store owners in Cairo, 10–50 employees"
              className="w-full bg-white/5 border border-white/10 rounded-xl px-3 py-2 text-sm text-slate-200 placeholder:text-slate-500 outline-none focus:border-brand-500/50"
            />
          </div>
          <div>
            <label className="text-xs font-semibold text-slate-400 uppercase tracking-wider mb-2 block">CTA Goal</label>
            <select
              value={ctaGoal}
              onChange={(e) => setCtaGoal(e.target.value)}
              className="w-full bg-white/5 border border-white/10 rounded-xl px-3 py-2 text-sm text-slate-200 outline-none focus:border-brand-500/50"
            >
              {["sign_up", "book_demo", "download", "waitlist", "contact"].map((g) => (
                <option key={g} value={g} className="bg-slate-900">{g.replace("_", " ")}</option>
              ))}
            </select>
          </div>

          {/* PDPL consent (Egypt Law 151/2020 §11.4) */}
          <label className="flex items-start gap-3 cursor-pointer">
            <input
              type="checkbox"
              checked={pdplConsent}
              onChange={(e) => setPdplConsent(e.target.checked)}
              className="mt-0.5 w-4 h-4 rounded border-white/20 accent-brand-500"
            />
            <span className="text-xs text-slate-400">
              I confirm visitors will give explicit consent before any personal data is collected (Egypt PDPL §11.4).
            </span>
          </label>

          <button
            onClick={handleRun}
            disabled={!valueProp.trim() || isLoading}
            className="w-full py-3 rounded-xl font-bold text-sm flex items-center justify-center gap-2 btn-glow text-white disabled:opacity-40 disabled:cursor-not-allowed"
          >
            {isLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Layout className="w-4 h-4" />}
            {isLoading ? "Generating…" : "Generate Landing Page"}
          </button>
        </aside>

        <main className="flex-1 min-w-0 p-4 overflow-y-auto">
          {error && (
            <div className="glass rounded-xl p-4 border border-red-500/30 flex items-start gap-3 mb-4">
              <AlertCircle className="w-5 h-5 text-red-400 shrink-0" />
              <p className="text-sm text-slate-300">{error}</p>
            </div>
          )}

          {isLoading && (
            <div className="space-y-3">
              {[1, 2, 3, 4].map((i) => (
                <div key={i} className="glass rounded-xl p-5">
                  <div className="h-5 rounded-lg mb-3 w-1/4 bg-white/5 animate-pulse" />
                  <div className="h-3 rounded mb-2 bg-white/3 animate-pulse" />
                  <div className="h-3 rounded w-3/4 bg-white/3 animate-pulse" />
                </div>
              ))}
            </div>
          )}

          {result?.sections && !isLoading && (
            <div className="space-y-3">
              <div className="flex items-center gap-2 mb-4">
                <CheckCircle2 className="w-5 h-5 text-green-400" />
                <span className="text-sm font-semibold text-slate-200">
                  {result.sections.length} sections generated
                </span>
              </div>
              {result.sections.map((section, idx) => {
                const sectionTitle = (section.sectionType ?? section.section_type ?? `section_${idx + 1}`).replace(/_/g, " ");
                const sectionBody = section.bodyText ?? section.body;
                const sectionCta = section.ctaLabel ?? section.cta_text;
                return (
                  <div key={idx} className="glass rounded-xl overflow-hidden border border-white/5">
                    <button
                      onClick={() => setOpenSection(openSection === `${idx}` ? null : `${idx}`)}
                      className="w-full flex items-center justify-between px-4 py-3 text-start hover:bg-white/5 transition-colors"
                    >
                      <span className="text-sm font-semibold text-slate-200 capitalize">
                        {sectionTitle}
                      </span>
                      <span className="text-xs text-slate-500">{openSection === `${idx}` ? "▲" : "▼"}</span>
                    </button>
                    {openSection === `${idx}` && (
                      <div className="px-4 pb-4 space-y-2">
                        {section.headline && <p className="text-sm font-bold text-slate-100">{section.headline}</p>}
                        {sectionBody && <p className="text-sm text-slate-300">{sectionBody}</p>}
                        {sectionCta && (
                          <span className="inline-block text-xs font-semibold px-3 py-1 rounded-lg bg-brand-500/20 text-brand-400 border border-brand-500/30">
                            CTA: {sectionCta}
                          </span>
                        )}
                        {section.layoutNotes && (
                          <p className="text-xs text-slate-500">{section.layoutNotes}</p>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {!result && !isLoading && !error && (
            <div className="flex flex-col items-center justify-center min-h-64 text-center">
              <div className="w-16 h-16 rounded-2xl bg-brand-500/10 flex items-center justify-center mb-4">
                <Layout className="w-8 h-8 text-brand-400" />
              </div>
              <h2 className="text-xl font-bold text-slate-200 mb-2">Landing Page Agent</h2>
              <p className="text-slate-400 text-sm max-w-sm">Generate conversion-optimised landing page sections from your validated value proposition.</p>
            </div>
          )}
        </main>
      </div>
    </div>
  );
}
