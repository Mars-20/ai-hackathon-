"use client";

import { useTranslations } from "next-intl";
import {
  CheckCircle2,
  Loader2,
  MessageCircle,
  Brain,
  Target,
  Globe,
  Search,
  FlaskConical,
  Users,
  Shield,
  LineChart,
  TrendingUp,
} from "lucide-react";
import { computePhaseStatuses, type PhaseStatus, type PipelinePhase } from "@/lib/validate-phases";
import { cn } from "@/lib/utils";
import type { SessionPhase } from "@/lib/types";

export function PhaseIndicator({ phase, skippedPhases }: { phase: SessionPhase; skippedPhases?: readonly SessionPhase[] }) {
  const tVal = useTranslations("validate");
  const phases: { id: SessionPhase; icon: React.ReactNode }[] = [
    { id: "clarification_needed", icon: <MessageCircle className="w-3.5 h-3.5" /> },
    { id: "intake", icon: <Brain className="w-3.5 h-3.5" /> },
    { id: "mapping", icon: <Target className="w-3.5 h-3.5" /> },
    { id: "icp_sizing", icon: <Globe className="w-3.5 h-3.5" /> },
    { id: "research", icon: <Search className="w-3.5 h-3.5" /> },
    { id: "experiment", icon: <FlaskConical className="w-3.5 h-3.5" /> },
    { id: "leads", icon: <Users className="w-3.5 h-3.5" /> },
    { id: "evidence", icon: <Users className="w-3.5 h-3.5" /> },
    { id: "verifying", icon: <Shield className="w-3.5 h-3.5" /> },
    { id: "memo", icon: <LineChart className="w-3.5 h-3.5" /> },
    { id: "investor_readiness", icon: <TrendingUp className="w-3.5 h-3.5" /> },
  ];

  const activeIdx = phases.findIndex((p) => p.id === phase);
  const statuses = computePhaseStatuses(phase, skippedPhases ?? []);

  return (
    <div className="flex items-center gap-0">
      {phases.map((p, i) => {
        const status: PhaseStatus | undefined = (p.id as string) in statuses
          ? statuses[p.id as PipelinePhase]
          : "pending";
        return (
          <div key={p.id} className="flex items-center">
            <div
              className={cn(
                "flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium transition-all",
                status === "done" && "text-green-400",
                status === "active" && "bg-brand-500/20 text-brand-400 border border-brand-500/30",
                status === "skipped" && "text-amber-400/70 line-through decoration-amber-500/50",
                status === "pending" && "text-slate-500"
              )}
            >
              {status === "done" ? (
                <CheckCircle2 className="w-3.5 h-3.5 text-green-400" />
              ) : status === "active" ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                p.icon
              )}
              <span className="hidden sm:inline">{tVal(`phases.${p.id}`)}</span>
              {status === "skipped" && (
                <span className="text-[10px]">{tVal("phases.skipped")}</span>
              )}
            </div>
            {i < phases.length - 1 && (
              <div
                className={cn(
                  "w-4 h-px mx-0.5 transition-all",
                  i < activeIdx ? "bg-green-500/50" : "bg-slate-700"
                )}
              />
            )}
          </div>
        );
      })}
    </div>
  );
}
