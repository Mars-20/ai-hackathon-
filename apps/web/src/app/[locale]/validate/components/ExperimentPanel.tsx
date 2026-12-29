"use client";

import { useState, useEffect } from "react";
import { useTranslations } from "next-intl";
import {
  Loader2,
  Share2,
  ExternalLink,
  Copy,
  Check,
  ClipboardList,
  ChevronUp,
  ChevronDown,
  AlertTriangle,
  CheckCircle2,
} from "lucide-react";
import { cn } from "@/lib/utils";
import type { Experiment } from "@/lib/types";
import type { SurveyQuestionAnalysis } from "@/lib/surveys";

export function ExperimentPanel({
  exp,
  startupId,
}: {
  exp: Experiment;
  startupId?: string;
}) {
  const tVal = useTranslations("validate");
  const tSurvey = useTranslations("survey");
  const [showQuestions, setShowQuestions] = useState(true);

  // Live survey state
  const [surveyToken, setSurveyToken] = useState<string | null>(null);
  const [shareLinks, setShareLinks] = useState<{
    publicUrl: string;
    whatsappUrl: string;
    telegramUrl: string;
  } | null>(null);
  const [isCreating, setIsCreating] = useState(false);
  const [copied, setCopied] = useState(false);
  const [liveStats, setLiveStats] = useState<{
    total: number;
    breakdown: Record<number, number>;
    analysis: SurveyQuestionAnalysis[];
    analyzed: number;
  } | null>(null);

  // Check for existing survey for this startup
  useEffect(() => {
    if (!startupId) return;
    let isMounted = true;
    async function checkExistingSurvey() {
      try {
        const res = await fetch(`/api/surveys/live?startup_id=${encodeURIComponent(startupId!)}`);
        if (!res.ok) return;
        const data = await res.json();
        if (data.has_survey && isMounted) {
          setSurveyToken(data.survey.token);
          setShareLinks(data.survey.share_links);
          setLiveStats({ total: data.total_responses, breakdown: data.breakdown,
            analysis: Array.isArray(data.analysis) ? data.analysis : [], analyzed: data.analyzed_responses ?? 0 });
        }
      } catch {
        // non-blocking
      }
    }
    checkExistingSurvey();
    const refresh = window.setInterval(checkExistingSurvey, 30_000);
    return () => {
      isMounted = false;
      window.clearInterval(refresh);
    };
  }, [startupId]);

  const handleLaunchSurvey = async () => {
    if (!startupId || isCreating) return;
    try {
      setIsCreating(true);
      const res = await fetch("/api/surveys/create", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          startup_id: startupId,
          experiment_id: exp.id,
          title: exp.design.title,
          description: exp.design.description,
          questions: exp.design.questions || [],
        }),
      });

      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.error || tSurvey("notFound"));
      }

      const data = await res.json();
      setSurveyToken(data.token);
      setShareLinks(data.share_links);
      setLiveStats({ total: 0, breakdown: { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 }, analysis: [], analyzed: 0 });
    } catch (err: unknown) {
      alert(err instanceof Error ? err.message || String(err) : String(err));
    } finally {
      setIsCreating(false);
    }
  };

  const handleCopy = () => {
    if (!shareLinks?.publicUrl) return;
    navigator.clipboard.writeText(shareLinks.publicUrl);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <div className="space-y-4">
      {/* Experiment Core Design Card */}
      <div className="glass rounded-xl p-5 border border-white/5">
        <div className="flex items-start justify-between gap-4 mb-3">
          <div>
            <h3 className="font-bold text-slate-100 mb-1">{exp.design.title}</h3>
            <p className="text-sm text-slate-400">{exp.design.description}</p>
          </div>
          <span className="badge badge-test shrink-0 capitalize">{exp.type}</span>
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 mt-4">
          {exp.design.target_sample_size && (
            <div className="glass rounded-lg p-3">
              <div className="text-xs text-slate-500 mb-1">{tVal("cards.targetSample")}</div>
              <div className="text-lg font-bold text-brand-400">n≥{exp.design.target_sample_size}</div>
            </div>
          )}
          {exp.design.estimated_cost && (
            <div className="glass rounded-lg p-3">
              <div className="text-xs text-slate-500 mb-1">{tVal("cards.estCost")}</div>
              <div className="text-lg font-bold text-green-400">{exp.design.estimated_cost}</div>
            </div>
          )}
          {exp.design.time_to_run && (
            <div className="glass rounded-lg p-3">
              <div className="text-xs text-slate-500 mb-1">{tVal("cards.timeToRun")}</div>
              <div className="text-sm font-bold text-slate-200">{exp.design.time_to_run}</div>
            </div>
          )}
        </div>
        {exp.design.success_criteria && (
          <div className="mt-3 p-3 glass rounded-lg border-s-2 border-green-500/50">
            <div className="text-xs text-slate-500 mb-1">{tVal("cards.successCriteria")}</div>
            <div className="text-sm text-slate-300">{exp.design.success_criteria}</div>
          </div>
        )}
      </div>

      {/* ── Conversational Survey Launch & Live Primary Evidence Hub ── */}
      {startupId && (
        <div className="glass rounded-2xl p-5 border border-brand-500/30 bg-gradient-to-br from-brand-500/10 via-transparent to-accent-500/5 animate-fade-in">
          {!surveyToken ? (
            <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
              <div>
                <div className="flex items-center gap-2 mb-1">
                  <span className="w-2 h-2 rounded-full bg-green-400 animate-pulse" />
                  <h4 className="text-sm font-bold text-slate-100">
                    {tSurvey("engineTitle")}
                  </h4>
                </div>
                <p className="text-xs text-slate-400 max-w-lg">
                  {tSurvey("engineDesc")}
                </p>
              </div>
              <button
                onClick={handleLaunchSurvey}
                disabled={isCreating}
                className="btn-primary py-2.5 px-4 rounded-xl text-xs font-semibold flex items-center gap-2 shrink-0 shadow-lg shadow-brand-500/20"
              >
                {isCreating ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <>
                    <Share2 className="w-3.5 h-3.5" />
                    <span>{tSurvey("launchCta")}</span>
                  </>
                )}
              </button>
            </div>
          ) : (
            <div className="space-y-4">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <div className="flex items-center gap-2">
                  <span className="w-2.5 h-2.5 rounded-full bg-green-400 animate-pulse" />
                  <span className="text-sm font-bold text-slate-100">
                    {tSurvey("activeTitle")}
                  </span>
                </div>
                <div className="text-xs text-slate-400">
                  {tSurvey("evidenceNote")}
                </div>
              </div>

              {/* Public link input & buttons */}
              {shareLinks && (
                <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                  <div className="flex-1 glass rounded-xl px-3 py-2 flex items-center justify-between gap-2 border border-white/10 bg-slate-950/60">
                    <span className="text-xs text-slate-300 font-mono truncate select-all">
                      {shareLinks.publicUrl}
                    </span>
                    <button
                      onClick={handleCopy}
                      className="px-2.5 py-1 rounded-lg text-xs font-medium glass hover:text-white flex items-center gap-1 shrink-0 transition-colors"
                      title={tSurvey("copyLink")}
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

                  <div className="flex items-center gap-2 shrink-0">
                    <a
                      href={shareLinks.whatsappUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="px-3 py-2 rounded-xl text-xs font-medium bg-emerald-600/20 text-emerald-300 border border-emerald-500/30 hover:bg-emerald-600/30 transition-colors flex items-center gap-1.5"
                    >
                      <span>{tSurvey("whatsapp")}</span>
                      <ExternalLink className="w-3 h-3" />
                    </a>
                    <a
                      href={shareLinks.telegramUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="px-3 py-2 rounded-xl text-xs font-medium bg-sky-600/20 text-sky-300 border border-sky-500/30 hover:bg-sky-600/30 transition-colors flex items-center gap-1.5"
                    >
                      <span>{tSurvey("telegram")}</span>
                      <ExternalLink className="w-3 h-3" />
                    </a>
                    <a
                      href={shareLinks.publicUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="px-3 py-2 rounded-xl text-xs font-medium glass text-slate-300 hover:text-white transition-colors flex items-center gap-1.5"
                    >
                      <span>{tSurvey("preview")}</span>
                      <ExternalLink className="w-3 h-3" />
                    </a>
                  </div>
                </div>
              )}

              {/* Live response stats breakdown */}
              {liveStats && (
                <div className="pt-2 border-t border-white/5 flex flex-wrap items-center gap-2.5">
                  <span className="text-xs font-semibold px-2.5 py-1 rounded-lg bg-white/5 border border-white/10 text-slate-200">
                    {tSurvey("totalResponses", { count: liveStats.total })}
                  </span>
                  {liveStats.breakdown[4] + liveStats.breakdown[5] > 0 && (
                    <span className="text-xs px-2.5 py-1 rounded-lg bg-green-500/10 border border-green-500/30 text-green-400 font-semibold">
                      {tSurvey("commitmentCount", { count: liveStats.breakdown[4] + liveStats.breakdown[5] })}
                    </span>
                  )}
                  {liveStats.breakdown[3] > 0 && (
                    <span className="text-xs px-2.5 py-1 rounded-lg bg-yellow-500/10 border border-yellow-500/30 text-yellow-400">
                      {tSurvey("timeGivenCount", { count: liveStats.breakdown[3] })}
                    </span>
                  )}
                  <span className="text-xs text-slate-500 ms-auto">
                    {tSurvey("realtimeBadge")}
                  </span>
                </div>
              )}
              {liveStats && liveStats.analyzed > 0 && (
                <section className="space-y-3 border-t border-white/10 pt-4" aria-label={tSurvey("analysisTitle")}>
                  <div>
                    <h5 className="text-sm font-semibold text-slate-100">{tSurvey("analysisTitle")}</h5>
                    <p className="text-xs text-slate-400">{tSurvey("analysisScope", { count: liveStats.analyzed })}</p>
                  </div>
                  {liveStats.analysis.map((item) => (
                    <div key={item.question_id} className="rounded-xl border border-white/10 bg-slate-950/40 p-3">
                      <p className="text-sm text-slate-200">{item.question_text}</p>
                      <p className="mt-1 text-xs text-brand-300">{tSurvey("answerCount", { count: item.answer_count })}</p>
                      {item.examples.length > 0 && (
                        <ul className="mt-2 list-disc ps-5 text-xs text-slate-400 space-y-1">
                          {item.examples.map((example, index) => <li key={index}>{example}</li>)}
                        </ul>
                      )}
                    </div>
                  ))}
                </section>
              )}
            </div>
          )}
        </div>
      )}

      {/* ── Collapsible Bias-Approved Questions ── */}
      {exp.design.questions && exp.design.questions.length > 0 && (
        <div>
          <button
            onClick={() => setShowQuestions(!showQuestions)}
            className="flex items-center gap-2 text-sm font-medium text-slate-300 mb-3 hover:text-white transition-colors"
          >
            <ClipboardList className="w-4 h-4 text-brand-400" />
            {tVal("cards.questionsTitle", { count: exp.design.questions.length })}
            {showQuestions ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
          </button>
          {showQuestions && (
            <div className="space-y-2">
              {exp.design.questions.map((q, i) => (
                <div
                  key={q.id || i}
                  className={cn(
                    "glass rounded-xl p-4 border",
                    q.is_leading ? "border-red-500/30 bg-red-500/5" : "border-white/5"
                  )}
                >
                  <div className="flex items-start gap-3">
                    <span className="text-xs font-bold text-slate-500 shrink-0 mt-0.5">Q{i + 1}</span>
                    <div className="flex-1">
                      <p className="text-sm text-slate-200">{q.text}</p>
                      {q.is_leading && q.warning && (
                        <div className="mt-2 flex items-start gap-1.5 text-xs text-red-400">
                          <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                          <span>
                            {q.warning === "leading"
                              ? tVal("cards.warningLeading")
                              : q.warning === "hypothetical"
                                ? tVal("cards.warningHypothetical")
                                : q.warning}
                          </span>
                        </div>
                      )}
                      {!q.is_leading && (
                        <div className="mt-2 flex items-center gap-1.5 text-xs text-green-400">
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          <span>{tVal("cards.biasApproved")}</span>
                        </div>
                      )}
                    </div>
                    <span className="text-xs text-slate-500 capitalize shrink-0">{q.type}</span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
