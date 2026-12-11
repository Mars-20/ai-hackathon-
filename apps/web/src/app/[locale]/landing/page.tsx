"use client";

import { useState } from "react";
import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import { ArrowLeft, Layout, Loader2, AlertCircle, CheckCircle2 } from "lucide-react";
import { withLocale, type AppLocale } from "@/lib/i18n-path";
import { LandingPageExperience } from "@/components/LandingPageExperience";
import type { LandingPageSection } from "../../../../../../packages/tools/landing-page";

export default function LandingDashboardPage() {
  const locale = useLocale() as AppLocale;
  const t = useTranslations("agents.landing");
  const isAr = locale === "ar";

  const [valueProp, setValueProp] = useState("");
  const [assumption, setAssumption] = useState("");
  const [icpDescription, setIcpDescription] = useState("");
  const [ctaGoal, setCtaGoal] = useState("sign_up");
  const [pdplConsent, setPdplConsent] = useState(false);
  const [result, setResult] = useState<{
    pageId?: string;
    workspaceId?: string;
    startupId?: string;
    heroHeadline?: string;
    heroCta?: string;
    ctaGoal?: "email_capture" | "waitlist_signup" | "demo_booking" | "presale";
    sections?: LandingPageSection[];
    publishedUrl?: string;
    audit?: unknown;
  } | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [isPublishing, setIsPublishing] = useState(false);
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
          language: isAr ? "arabic" : "english",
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

  const handlePublish = async () => {
    if (!result?.pageId || !result.workspaceId || !result.startupId || isPublishing) return;
    setIsPublishing(true);
    setError(null);
    try {
      const res = await fetch("/api/agent/landing-page", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "publish_landing_page",
          payload: {
            page_id: result.pageId,
            workspace_id: result.workspaceId,
            startup_id: result.startupId,
          },
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        const message = typeof json.error === "object" && json.error?.message
          ? json.error.message
          : typeof json.error === "string" ? json.error : `Error ${res.status}`;
        throw new Error(message);
      }
      const data = json.data ?? json;
      setResult((current) => current ? { ...current, publishedUrl: data.url } : current);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setIsPublishing(false);
    }
  };

  const CTA_OPTIONS: Array<{ value: string; label: string }> = [
    { value: "sign_up", label: t("ctaGoals.sign_up") },
    { value: "book_demo", label: t("ctaGoals.book_demo") },
    { value: "download", label: t("ctaGoals.download") },
    { value: "waitlist", label: t("ctaGoals.waitlist") },
    { value: "contact", label: t("ctaGoals.contact") },
  ];

  return (
    <div dir={isAr ? "rtl" : "ltr"} className="min-h-dvh flex flex-col bg-slate-950">
      <header className="glass border-b border-white/5 sticky top-0 z-40">
        <div className="container-app h-14 flex items-center gap-4">
          <Link href={withLocale("/dashboard", locale)} className="flex items-center gap-2 text-slate-400 hover:text-slate-200 transition-colors">
            <ArrowLeft className="w-4 h-4" />
          </Link>
          <Layout className="w-5 h-5 text-brand-400" />
          <span className="font-bold text-sm text-slate-200">{t("title")}</span>
        </div>
      </header>

      <div className="flex-1 flex flex-col lg:flex-row">
        <aside className="w-full lg:w-80 glass border-b lg:border-b-0 lg:border-e border-white/5 p-4 flex flex-col gap-4">
          <div>
            <label className="text-xs font-semibold text-slate-400 uppercase tracking-wider mb-2 block">{t("fields.valueProp")}</label>
            <textarea
              value={valueProp}
              onChange={(e) => setValueProp(e.target.value)}
              placeholder={t("fields.valuePropPlaceholder")}
              rows={3}
              className="w-full bg-white/5 border border-white/10 rounded-xl p-3 text-sm text-slate-200 placeholder:text-slate-500 outline-none focus:border-brand-500/50 resize-none"
            />
          </div>
          <div>
            <label className="text-xs font-semibold text-slate-400 uppercase tracking-wider mb-2 block">{t("fields.assumption")}</label>
            <input
              value={assumption}
              onChange={(e) => setAssumption(e.target.value)}
              placeholder={t("fields.assumptionPlaceholder")}
              className="w-full bg-white/5 border border-white/10 rounded-xl px-3 py-2 text-sm text-slate-200 placeholder:text-slate-500 outline-none focus:border-brand-500/50"
            />
          </div>
          <div>
            <label className="text-xs font-semibold text-slate-400 uppercase tracking-wider mb-2 block">{t("fields.icp")}</label>
            <input
              value={icpDescription}
              onChange={(e) => setIcpDescription(e.target.value)}
              placeholder={t("fields.icpPlaceholder")}
              className="w-full bg-white/5 border border-white/10 rounded-xl px-3 py-2 text-sm text-slate-200 placeholder:text-slate-500 outline-none focus:border-brand-500/50"
            />
          </div>
          <div>
            <label className="text-xs font-semibold text-slate-400 uppercase tracking-wider mb-2 block">{t("fields.ctaGoal")}</label>
            <select
              value={ctaGoal}
              onChange={(e) => setCtaGoal(e.target.value)}
              className="w-full bg-white/5 border border-white/10 rounded-xl px-3 py-2 text-sm text-slate-200 outline-none focus:border-brand-500/50"
            >
              {CTA_OPTIONS.map((g) => (
                <option key={g.value} value={g.value} className="bg-slate-900">{g.label}</option>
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
            <span className="text-xs text-slate-400">{t("consent")}</span>
          </label>

          <button
            onClick={handleRun}
            disabled={!valueProp.trim() || isLoading}
            className="w-full py-3 rounded-xl font-bold text-sm flex items-center justify-center gap-2 btn-glow text-white disabled:opacity-40 disabled:cursor-not-allowed"
          >
            {isLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Layout className="w-4 h-4" />}
            {isLoading ? t("actions.running") : t("actions.generate")}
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
            <div className="space-y-5">
              <div className="glass overflow-hidden rounded-2xl border border-white/10">
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 px-4 py-3">
                  <div>
                    <p className="text-sm font-semibold text-slate-100">{isAr ? "معاينة الصفحة الفعلية" : "Rendered page preview"}</p>
                    <p className="mt-1 text-xs text-slate-400">{isAr ? "ستظهر الصفحة المنشورة بهذا التصميم." : "The published page uses this same live layout."}</p>
                  </div>
                  {result.publishedUrl ? (
                    <a href={result.publishedUrl} target="_blank" rel="noreferrer" className="rounded-lg border border-emerald-400/30 px-3 py-2 text-xs font-semibold text-emerald-300 hover:bg-emerald-400/10">
                      {isAr ? "فتح الصفحة المنشورة ↗" : "Open published page ↗"}
                    </a>
                  ) : (
                    <button onClick={handlePublish} disabled={isPublishing} className="rounded-lg bg-brand-500 px-4 py-2 text-xs font-bold text-white transition hover:bg-brand-400 disabled:opacity-50">
                      {isPublishing ? (isAr ? "جارٍ النشر…" : "Publishing…") : (isAr ? "نشر الصفحة" : "Publish page")}
                    </button>
                  )}
                </div>
                <div className="max-h-[76dvh] overflow-auto bg-[#f3f0e8]">
                  <LandingPageExperience
                    sections={result.sections}
                    direction={isAr ? "rtl" : "ltr"}
                    language={isAr ? "arabic" : "english"}
                    ctaGoal={result.ctaGoal}
                    published={Boolean(result.publishedUrl)}
                    pageId={result.pageId}
                  />
                </div>
              </div>
              <div className="flex items-center gap-2 mb-4">
                <CheckCircle2 className="w-5 h-5 text-green-400" />
                <span className="text-sm font-semibold text-slate-200">
                  {t("sectionsGenerated", { count: result.sections.length })}
                </span>
              </div>
              {result.sections.map((section, idx) => {
                const sectionTypeKey = section.sectionType;
                const sectionTitle = t(`sectionTypes.${sectionTypeKey}`);
                const sectionBody = section.bodyText;
                const sectionCta = section.ctaLabel;
                return (
                  <div key={idx} className="glass rounded-xl overflow-hidden border border-white/5">
                    <button
                      onClick={() => setOpenSection(openSection === `${idx}` ? null : `${idx}`)}
                      className="w-full flex items-center justify-between px-4 py-3 text-start hover:bg-white/5 transition-colors"
                    >
                      <span className="text-sm font-semibold text-slate-200">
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
                            {sectionCta}
                          </span>
                        )}
                        {section.layoutNotes && (
                          <p className="text-xs text-slate-500" dir="ltr">{section.layoutNotes}</p>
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
              <h2 className="text-xl font-bold text-slate-200 mb-2">{t("title")}</h2>
              <p className="text-slate-400 text-sm max-w-sm">{t("subtitle")}</p>
            </div>
          )}
        </main>
      </div>
    </div>
  );
}
