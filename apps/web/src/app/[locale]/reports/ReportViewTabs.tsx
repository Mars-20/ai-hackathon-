"use client";

import { useState, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import { FileText, TrendingUp, Briefcase, Sparkles, Layers } from "lucide-react";

export type ReportTabKey = "consolidated" | "update" | "icMemo" | "onePager" | "all";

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
    { key: "all", label: t("all"), icon: <Layers className="w-4 h-4" /> },
    { key: "consolidated", label: t("consolidated"), icon: <FileText className="w-4 h-4" /> },
    { key: "update", label: t("update"), icon: <TrendingUp className="w-4 h-4" /> },
    { key: "icMemo", label: t("icMemo"), icon: <Briefcase className="w-4 h-4" /> },
    { key: "onePager", label: t("onePager"), icon: <Sparkles className="w-4 h-4" /> },
  ];

  // Every panel stays mounted: the print stylesheet reveals the hidden ones
  // when `body.print-all-tabs` is set, so a single print call can produce the
  // full dossier instead of only the tab the reader happens to be on.
  const panels: {
    key: Exclude<ReportTabKey, "all">;
    label: string;
    icon: ReactNode;
    headingClass: string;
    content: ReactNode;
  }[] = [
    {
      key: "consolidated",
      label: t("consolidated"),
      icon: <FileText className="w-4 h-4" />,
      headingClass: "text-brand-400 bg-brand-500/10 border-brand-500/20",
      content: consolidatedSlot,
    },
    {
      key: "update",
      label: t("update"),
      icon: <TrendingUp className="w-4 h-4" />,
      headingClass: "text-green-400 bg-green-500/10 border-green-500/20",
      content: updateSlot,
    },
    {
      key: "icMemo",
      label: t("icMemo"),
      icon: <Briefcase className="w-4 h-4" />,
      headingClass: "text-amber-400 bg-amber-500/10 border-amber-500/20",
      content: icMemoSlot,
    },
    {
      key: "onePager",
      label: t("onePager"),
      icon: <Sparkles className="w-4 h-4" />,
      headingClass: "text-purple-400 bg-purple-500/10 border-purple-500/20",
      content: onePagerSlot,
    },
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
        {panels.map((panel, index) => {
          const visible = activeTab === "all" || activeTab === panel.key;
          const showAll = activeTab === "all";
          return (
            <div
              key={panel.key}
              data-report-tab={panel.key}
              className={[
                "report-tab-panel space-y-6",
                visible ? "" : "hidden",
                showAll && index > 0
                  ? "mt-12 pt-6 border-t border-white/5"
                  : "",
              ]
                .filter(Boolean)
                .join(" ")}
            >
              <div
                className={[
                  "report-tab-heading text-xs font-bold uppercase tracking-wider px-3 py-1.5 rounded-lg border inline-flex items-center gap-2",
                  showAll ? panel.headingClass : "hidden",
                ]
                  .filter(Boolean)
                  .join(" ")}
              >
                {panel.icon}
                <span>{panel.label}</span>
              </div>
              {panel.content}
            </div>
          );
        })}
      </div>
    </div>
  );
}
