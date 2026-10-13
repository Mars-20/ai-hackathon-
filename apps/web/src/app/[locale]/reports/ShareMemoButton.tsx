"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { Share2, Check, Copy, ExternalLink, Globe, Lock, Loader2, X } from "lucide-react";

export function ShareMemoButton({
  startupId,
  initialPublicId,
  initialIsPublic = false,
}: {
  startupId: string;
  initialPublicId?: string | null;
  initialIsPublic?: boolean;
}) {
  const tSurvey = useTranslations("survey");
  const tMemo = useTranslations("publicMemo");

  const [isOpen, setIsOpen] = useState(false);
  const [isPublic, setIsPublic] = useState(initialIsPublic);
  const [publicId, setPublicId] = useState(initialPublicId || null);
  const [loading, setLoading] = useState(false);
  const [copied, setCopied] = useState(false);

  const publicUrl = publicId && typeof window !== "undefined"
    ? `${window.location.origin}/ar/m/${publicId}`
    : null;

  const handleTogglePublish = async () => {
    try {
      setLoading(true);
      if (isPublic) {
        // Revoke
        const res = await fetch(`/api/startups/${startupId}/publish`, { method: "DELETE" });
        if (res.ok) {
          setIsPublic(false);
        }
      } else {
        // Publish
        const res = await fetch(`/api/startups/${startupId}/publish`, { method: "POST" });
        if (res.ok) {
          const data = await res.json();
          setIsPublic(true);
          setPublicId(data.public_id);
        }
      }
    } catch {
      // non-blocking
    } finally {
      setLoading(false);
    }
  };

  const handleCopy = () => {
    if (!publicUrl) return;
    navigator.clipboard.writeText(publicUrl);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <>
      <button
        onClick={() => setIsOpen(true)}
        className="glass glass-hover inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold text-slate-200 border border-brand-500/30 hover:border-brand-500/60 transition-all report-no-print"
        title={tMemo("ctaTitle")}
      >
        <Share2 className="w-3.5 h-3.5 text-brand-400" />
        <span>{tSurvey("whatsapp") ? tMemo("verdictTitle") : "Share"}</span>
      </button>

      {isOpen && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="glass rounded-2xl p-6 border border-white/10 max-w-md w-full bg-[#0d1117] shadow-2xl space-y-4 animate-fade-in">
            <div className="flex items-center justify-between pb-3 border-b border-white/5">
              <div className="flex items-center gap-2">
                <Globe className="w-4 h-4 text-brand-400" />
                <h3 className="text-sm font-bold text-slate-100">
                  {tMemo("verifiedAudit")}
                </h3>
              </div>
              <button
                onClick={() => setIsOpen(false)}
                className="text-slate-400 hover:text-white transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <p className="text-xs text-slate-300 leading-relaxed">
              {tMemo("ctaTitle")}
            </p>

            <div className="glass rounded-xl p-4 border border-white/5 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                {isPublic ? (
                  <Globe className="w-4 h-4 text-emerald-400" />
                ) : (
                  <Lock className="w-4 h-4 text-slate-500" />
                )}
                <div>
                  <div className="text-xs font-semibold text-slate-200">
                    {isPublic ? tSurvey("activeTitle") : tMemo("notFound")}
                  </div>
                  <div className="text-[11px] text-slate-400">
                    {isPublic ? tSurvey("evidenceNote") : tSurvey("engineDesc")}
                  </div>
                </div>
              </div>

              <button
                onClick={handleTogglePublish}
                disabled={loading}
                className={`text-xs px-3 py-1.5 rounded-lg font-semibold transition-all ${
                  isPublic
                    ? "bg-red-500/10 text-red-400 border border-red-500/20 hover:bg-red-500/20"
                    : "btn-primary"
                }`}
              >
                {loading ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : isPublic ? (
                  "Revoke"
                ) : (
                  tSurvey("launchCta")
                )}
              </button>
            </div>

            {isPublic && publicUrl && (
              <div className="space-y-2 pt-2 border-t border-white/5">
                <div className="glass rounded-xl px-3 py-2 flex items-center justify-between gap-2 border border-white/10 bg-slate-950/60">
                  <span className="text-xs text-slate-300 font-mono truncate select-all">
                    {publicUrl}
                  </span>
                  <button
                    onClick={handleCopy}
                    className="px-2.5 py-1 rounded-lg text-xs font-medium glass hover:text-white flex items-center gap-1 shrink-0"
                  >
                    {copied ? (
                      <>
                        <Check className="w-3 h-3 text-green-400" />
                        <span className="text-green-400">{tSurvey("copied")}</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3 h-3" />
                        <span>{tSurvey("copyLink")}</span>
                      </>
                    )}
                  </button>
                </div>

                <div className="flex items-center justify-end gap-2 pt-1">
                  <a
                    href={publicUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="btn-primary py-2 px-3 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5"
                  >
                    <span>{tSurvey("preview")}</span>
                    <ExternalLink className="w-3 h-3" />
                  </a>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </>
  );
}
