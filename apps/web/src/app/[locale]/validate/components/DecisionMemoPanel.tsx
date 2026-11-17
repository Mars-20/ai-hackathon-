"use client";

import { useTranslations } from "next-intl";
import { getVerdictColor } from "@/lib/utils";
import type { Decision, IcpProfile } from "@/lib/types";

export function DecisionMemoPanel({ decision, market }: { decision: Decision; market?: IcpProfile | null }) {
  const tVal = useTranslations("validate");
  const tShared = useTranslations("shared");
  const verdictColor = getVerdictColor(decision.verdict);
  const verdictEmoji: Record<string, string> = {
    go: "🚀",
    iterate: "🔄",
    stop: "🛑",
    test_more: "🔬",
  };
  // Fail-soft market footnote: preliminary badge + insufficient evidence
  // when the profile carries no source URL and no bottom-up formula.
  const marketSources = market
    ? [market.tam.source_url, market.sam.source_note, market.som.basis,
       market.tam.calculation_method, market.sam.calculation_method, market.som.calculation_method,
       market.tam.acv_estimate, market.tam.reachable_units]
    : [];
  const hasMarketSource = marketSources.some((s) => typeof s === "string" && s.trim().length > 0);

  return (
    <div className="glass rounded-2xl p-6 border animate-slide-up" style={{ borderColor: `${verdictColor}40` }}>
      <div className="flex items-center gap-4 mb-6">
        <div
          className="w-16 h-16 rounded-2xl flex items-center justify-center text-3xl"
          style={{ background: `${verdictColor}20` }}
        >
          {verdictEmoji[decision.verdict]}
        </div>
        <div>
          <div className="flex items-center gap-2 mb-1">
            <span
              className="text-3xl font-black uppercase tracking-wider"
              style={{ color: verdictColor }}
            >
              {tShared(`verdicts.${decision.verdict === "test_more" ? "testMore" : decision.verdict}`)}
            </span>
          </div>
          <div className="flex items-center gap-3">
            <span
              className="badge"
              style={{
                background: `${verdictColor}20`,
                color: verdictColor,
                border: `1px solid ${verdictColor}40`,
              }}
            >
              {decision.confidence} {tVal("decision.confidence")}
            </span>
            {decision.sample_size !== undefined && decision.sample_size > 0 && (
              <span className="text-xs text-slate-500">n={decision.sample_size}</span>
            )}
            {decision.response_rate !== undefined && (
              <span className="text-xs text-slate-500">{tVal("decision.responsePattern", { rate: decision.response_rate })}</span>
            )}
          </div>
        </div>
      </div>

      <div className="space-y-4">
        <div>
          <div className="text-xs text-slate-500 uppercase tracking-wider mb-2">{tVal("decision.rationale")}</div>
          <p className="text-sm text-slate-300 leading-relaxed">{decision.rationale}</p>
        </div>

        {decision.next_experiment && (
          <div className="p-4 glass rounded-xl border-s-2 border-brand-500/60">
            <div className="text-xs text-slate-500 uppercase tracking-wider mb-1">
              {tVal("decision.nextExperiment")}
            </div>
            <p className="text-sm text-slate-200">{decision.next_experiment}</p>
          </div>
        )}

        {market && (
          <div className="p-3 glass rounded-xl">
            <div className="flex items-center gap-2 flex-wrap">
              {market.preliminary && (
                <span className="badge text-xs text-yellow-400 bg-yellow-500/10 border border-yellow-500/30">
                  {tVal("icp.preliminary")}
                </span>
              )}
              {!hasMarketSource && (
                <span className="text-xs text-slate-500">{tVal("icp.insufficientEvidence")}</span>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
