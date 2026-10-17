"use client";

import { useState, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import { FileText, TrendingUp, Briefcase, Sparkles } from "lucide-react";

export type ReportTabKey = "consolidated" | "update" | "icMemo" | "onePager";

export function ReportViewTabs({
  consolidatedSlot,
  updateSlot,
  icMemoSlot,
  onePagerSlot,
}: {
  consolidatedSlot: ReactNode;
  updateSlot: ReactNode;
  icMemoSlot: ReactNode;
  onePagerSlot: ReactNode;
}) {
  const [activeTab, setActiveTab] = useState<ReportTabKey>("consolidated");
  const t = useTranslations("reports.suite.tabs");

  const tabs: { key: ReportTabKey; label: string; icon: ReactNode }[] = [
    { key: "consolidated", label: t("consolidated"), icon: <FileText className="w-4 h-4" /> },
    { key: "update", label: t("update"), icon: <TrendingUp className="w-4 h-4" /> },
    { key: "icMemo", label: t("icMemo"), icon: <Briefcase className="w-4 h-4" /> },
    { key: "onePager", label: t("onePager"), icon: <Sparkles className="w-4 h-4" /> },
  ];

  return (
    <div className="w-full">
      {/* Tab Navigation Controls (Hidden in print) */}
      <div className="report-no-print flex items-center gap-1.5 p-1 glass rounded-xl border border-white/10 mb-6 overflow-x-auto">
        {tabs.map((tab) => {
          const isActive = activeTab === tab.key;
          return (
            <button
              key={tab.key}
              onClick={() => setActiveTab(tab.key)}
              className={`flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs font-semibold transition-all whitespace-nowrap ${
                isActive
                  ? "bg-brand-500/20 text-brand-300 border border-brand-500/30 shadow-sm shadow-brand-500/10"
                  : "text-slate-400 hover:text-slate-200 hover:bg-white/5 border border-transparent"
              }`}
            >
              {tab.icon}
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      {/* Tab Content Display */}
      <div className="tab-content transition-all">
        {activeTab === "consolidated" && <div className="space-y-6">{consolidatedSlot}</div>}
        {activeTab === "update" && <div className="space-y-6">{updateSlot}</div>}
        {activeTab === "icMemo" && <div className="space-y-6">{icMemoSlot}</div>}
        {activeTab === "onePager" && <div className="space-y-6">{onePagerSlot}</div>}
      </div>
    </div>
  );
}
