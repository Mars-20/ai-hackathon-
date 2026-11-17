"use client";

import { useTranslations } from "next-intl";
import type { InvestorScorecard } from "@/lib/types";

export function InvestorScorecardCard({ scorecard }: { scorecard: InvestorScorecard }) {
  const tVal = useTranslations("validate");
  const fitColor: Record<string, string> = {
    fundable: "#22c55e",
    not_yet: "#eab308",
    unfit: "#ef4444",
  };
  const color = fitColor[scorecard.verdict_fit] ?? "#94a3b8";
  return (
    <div
      className="glass rounded-2xl p-6 border animate-slide-up"
      style={{ borderColor: `${color}40` }}
    >
      <div className="flex items-center gap-3 mb-4">
        <span
          className="text-3xl font-black uppercase tracking-wider"
          style={{ color }}
        >
          {scorecard.overall_1_10}/10
        </span>
        <span
          className="badge"
          style={{ background: `${color}20`, color, border: `1px solid ${color}40` }}
        >
          {scorecard.verdict_fit.replace("_", " ")}
        </span>
      </div>
      <div className="space-y-2 mb-4">
        {scorecard.signals.map((s) => (
          <div key={s.key} className="flex items-start gap-2 text-sm">
            <span className="text-xs text-slate-500 uppercase tracking-wider shrink-0 w-28">
              {s.key.replace("_", " ")}
            </span>
            <span className="text-sm font-bold text-slate-100 shrink-0 w-8">{s.score_1_10}/10</span>
            <span className="text-sm text-slate-400">{s.note}</span>
          </div>
        ))}
      </div>
      {scorecard.top_gaps.length > 0 && (
        <div className="p-3 glass rounded-lg border-s-2 border-yellow-500/50">
          <div className="text-xs text-slate-500 uppercase tracking-wider mb-1">{tVal("investor.topGaps")}</div>
          <ul className="text-sm text-slate-300 list-disc list-inside">
            {scorecard.top_gaps.map((g) => (
              <li key={g}>{g}</li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
