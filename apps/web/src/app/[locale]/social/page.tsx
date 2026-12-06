"use client";

import { useState } from "react";
import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import { ArrowLeft, Share2, Loader2, Globe, PenTool, Calendar, AlertCircle } from "lucide-react";
import { withLocale, type AppLocale } from "@/lib/i18n-path";
import { cn } from "@/lib/utils";

type SocialTab = "brand_voice" | "post" | "calendar";

const PLATFORMS = ["LinkedIn", "Twitter/X", "Instagram", "Facebook", "TikTok"];

export default function SocialDashboardPage() {
  const locale = useLocale() as AppLocale;
  const t = useTranslations("agents.social");
  const isAr = locale === "ar";

  const TABS: { id: SocialTab; label: string; icon: React.ReactNode }[] = [
    { id: "brand_voice", label: t("tabs.brand_voice"), icon: <Globe className="w-4 h-4" /> },
    { id: "post", label: t("tabs.post"), icon: <PenTool className="w-4 h-4" /> },
    { id: "calendar", label: t("tabs.calendar"), icon: <Calendar className="w-4 h-4" /> },
  ];

  const [activeTab, setActiveTab] = useState<SocialTab>("brand_voice");
  const [platform, setPlatform] = useState("LinkedIn");
  const [message, setMessage] = useState("");
  const [brandName, setBrandName] = useState("");
  const [writingSample, setWritingSample] = useState("");
  const [sourcePostUrlsText, setSourcePostUrlsText] = useState("");
  const [result, setResult] = useState<Record<string, unknown> | string | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleRun = async () => {
    if (isLoading) return;
    setIsLoading(true);
    setError(null);
    setResult(null);
    try {
      const payload = activeTab === "post"
        ? { task_type: "post", platform, core_message: message, language: isAr ? "arabic" : "english" }
        : activeTab === "brand_voice"
        ? {
            task_type: "brand_voice",
            brand_name: brandName,
            writing_sample: writingSample,
            source_post_urls: sourcePostUrlsText.split(/\r?\n/).map((url) => url.trim()).filter(Boolean),
            language: isAr ? "arabic" : "english",
          }
        : { task_type: "calendar", platform, brand_name: brandName, language: isAr ? "arabic" : "english" };
      const res = await fetch("/api/agent/social-media", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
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
      setResult(json.data ?? json);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div dir={isAr ? "rtl" : "ltr"} className="min-h-dvh flex flex-col bg-slate-950">
      <header className="glass border-b border-white/5 sticky top-0 z-40">
        <div className="container-app h-14 flex items-center gap-4">
          <Link href={withLocale("/dashboard", locale)} className="flex items-center gap-2 text-slate-400 hover:text-slate-200 transition-colors">
            <ArrowLeft className="w-4 h-4" />
          </Link>
          <Share2 className="w-5 h-5 text-brand-400" />
          <span className="font-bold text-sm text-slate-200">{t("title")}</span>
        </div>
      </header>

      <div className="flex-1 flex flex-col lg:flex-row">
        <aside className="w-full lg:w-72 glass border-b lg:border-b-0 lg:border-e border-white/5 p-4 flex flex-col gap-4">
          <div>
            <label className="text-xs font-semibold text-slate-400 uppercase tracking-wider mb-2 block">{t("fields.brandName")}</label>
            <input
              value={brandName}
              onChange={(e) => setBrandName(e.target.value)}
              placeholder={t("fields.brandNamePlaceholder")}
              className="w-full bg-white/5 border border-white/10 rounded-xl px-3 py-2 text-sm text-slate-200 placeholder:text-slate-500 outline-none focus:border-brand-500/50"
            />
          </div>
          {activeTab === "brand_voice" && (
            <>
              <div>
                <label className="text-xs font-semibold text-slate-400 uppercase tracking-wider mb-2 block">{t("fields.writingSample")}</label>
                <textarea
                  value={writingSample}
                  onChange={(e) => setWritingSample(e.target.value)}
                  placeholder={t("fields.writingSamplePlaceholder")}
                  rows={4}
                  className="w-full bg-white/5 border border-white/10 rounded-xl p-3 text-sm text-slate-200 placeholder:text-slate-500 outline-none focus:border-brand-500/50 resize-none"
                />
              </div>
              <div>
                <label className="text-xs font-semibold text-slate-400 uppercase tracking-wider mb-2 block">{t("fields.sourcePostUrls")}</label>
                <textarea
                  value={sourcePostUrlsText}
                  onChange={(e) => setSourcePostUrlsText(e.target.value)}
                  placeholder={t("fields.sourcePostUrlsPlaceholder")}
                  rows={3}
                  className="w-full bg-white/5 border border-white/10 rounded-xl p-3 text-sm text-slate-200 placeholder:text-slate-500 outline-none focus:border-brand-500/50 resize-none"
                />
              </div>
            </>
          )}
          {(activeTab === "post" || activeTab === "calendar") && (
            <div>
              <label className="text-xs font-semibold text-slate-400 uppercase tracking-wider mb-2 block">{t("fields.platform")}</label>
              <select
                value={platform}
                onChange={(e) => setPlatform(e.target.value)}
                className="w-full bg-white/5 border border-white/10 rounded-xl px-3 py-2 text-sm text-slate-200 outline-none focus:border-brand-500/50"
              >
                {PLATFORMS.map((p) => <option key={p} value={p} className="bg-slate-900">{p}</option>)}
              </select>
            </div>
          )}
          {activeTab === "post" && (
            <div>
              <label className="text-xs font-semibold text-slate-400 uppercase tracking-wider mb-2 block">{t("fields.coreMessage")}</label>
              <textarea
                value={message}
                onChange={(e) => setMessage(e.target.value)}
                placeholder={t("fields.coreMessagePlaceholder")}
                rows={4}
                className="w-full bg-white/5 border border-white/10 rounded-xl p-3 text-sm text-slate-200 placeholder:text-slate-500 outline-none focus:border-brand-500/50 resize-none"
              />
            </div>
          )}
          <button
            onClick={handleRun}
            disabled={isLoading}
            className="w-full py-3 rounded-xl font-bold text-sm flex items-center justify-center gap-2 btn-glow text-white disabled:opacity-40 disabled:cursor-not-allowed"
          >
            {isLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Share2 className="w-4 h-4" />}
            {isLoading ? t("actions.running") : t("actions.generate")}
          </button>
        </aside>

        <main className="flex-1 min-w-0 flex flex-col p-4 gap-4">
          <div className="flex gap-1 border-b border-white/5 pb-0">
            {TABS.map((tab) => (
              <button key={tab.id} onClick={() => { setActiveTab(tab.id); setError(null); setResult(null); }}
                className={cn(
                  "flex items-center gap-1.5 px-4 py-2 rounded-t-lg text-sm font-medium transition-all border-b-2",
                  activeTab === tab.id ? "text-brand-400 border-brand-500 bg-brand-500/10" : "text-slate-500 border-transparent hover:text-slate-300"
                )}>
                {tab.icon}{tab.label}
              </button>
            ))}
          </div>

          {error && (
            <div className="glass rounded-xl p-4 border border-red-500/30 flex items-start gap-3">
              <AlertCircle className="w-5 h-5 text-red-400 shrink-0" />
              <p className="text-sm text-slate-300">{error}</p>
            </div>
          )}

          {isLoading && (
            <div className="space-y-3">
              {[1, 2].map((i) => (
                <div key={i} className="glass rounded-xl p-5">
                  <div className="h-4 rounded-lg mb-3 w-1/3 bg-white/5 animate-pulse" />
                  <div className="h-3 rounded mb-2 bg-white/3 animate-pulse" />
                </div>
              ))}
            </div>
          )}

          {Boolean(result) && !isLoading && (
            <div className="glass rounded-2xl p-6 border border-white/5">
              <pre className="text-sm text-slate-200 whitespace-pre-wrap font-mono leading-relaxed" dir="ltr">
                {typeof result === "string" ? result : JSON.stringify(result, null, 2)}
              </pre>
            </div>
          )}

          {!result && !isLoading && !error && (
            <div className="flex flex-col items-center justify-center flex-1 min-h-64 text-center">
              <div className="w-16 h-16 rounded-2xl bg-brand-500/10 flex items-center justify-center mb-4">
                <Share2 className="w-8 h-8 text-brand-400" />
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
