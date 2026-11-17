"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { ChevronDown, ChevronUp, Users, TrendingUp, Layers } from "lucide-react";
import { cn, getRiskColor } from "@/lib/utils";
import type { Assumption } from "@/lib/types";

export function AssumptionCard({ a, idx }: { a: Assumption; idx: number }) {
  const tVal = useTranslations("validate");
  const [open, setOpen] = useState(false);
  const riskColor = getRiskColor(a.risk_level);
  const catIcons: Record<string, React.ReactNode> = {
    desirability: <Users className="w-3.5 h-3.5" />,
    viability: <TrendingUp className="w-3.5 h-3.5" />,
    feasibility: <Layers className="w-3.5 h-3.5" />,
  };

  return (
    <div
      className="glass rounded-xl overflow-hidden border border-white/5 hover:border-white/10 transition-all animate-slide-up"
      style={{ animationDelay: `${idx * 60}ms`, borderInlineStartColor: riskColor, borderInlineStartWidth: 2 }}
    >
      <button
        onClick={() => setOpen(!open)}
        className="w-full flex items-start gap-3 p-4 text-start"
      >
        <div className="flex items-center gap-2 flex-wrap flex-1 min-w-0">
          <span
            className="badge shrink-0"
            style={{
              background: `${riskColor}20`,
              color: riskColor,
              border: `1px solid ${riskColor}40`,
            }}
          >
            {a.risk_level}
          </span>
          <span className="flex items-center gap-1 text-xs text-slate-500 shrink-0">
            {catIcons[a.category]}
            {a.category}
          </span>
          <p className="text-sm text-slate-200 truncate flex-1">{a.statement}</p>
        </div>
        {open ? <ChevronUp className="w-4 h-4 text-slate-400 shrink-0" /> : <ChevronDown className="w-4 h-4 text-slate-400 shrink-0" />}
      </button>
      {open && a.reasoning && (
        <div className="px-4 pb-4">
          <div className="text-xs text-slate-400 p-3 glass rounded-lg border-s-2 border-brand-500/50">
            <strong className="text-brand-400">{tVal("cards.riskWhy")} </strong>
            {a.reasoning}
          </div>
        </div>
      )}
    </div>
  );
}
