"use client";

import React from "react";
import type { LpDecisionReport } from "@ai-os/or-engine-core";
import arMessages from "../../../messages/ar.json";
import enMessages from "../../../messages/en.json";

export interface OrWorkspaceViewProps {
  enabled: boolean;
  workspaceId: string;
  locale: "ar" | "en";
  confirmationDigest?: string | null;
  modelKey?: string | null;
  modelVersion?: string | null;
  report?: LpDecisionReport | null;
  onDecision?: (decision: "approve" | "modify" | "reject") => void;
  onResolve?: () => void;
}

export function OrWorkspaceView({
  enabled,
  workspaceId,
  locale,
  confirmationDigest,
  modelKey,
  modelVersion,
  report,
  onDecision,
  onResolve,
}: OrWorkspaceViewProps) {
  const isAr = locale === "ar";
  const t = isAr ? arMessages.or : enMessages.or;
  if (!enabled) {
    return (
      <section aria-label={t.workspaceLabel} className="p-6 border rounded-lg">
        <h1 className="text-lg font-semibold">
          {t.gatedTitle}
        </h1>
        <p className="text-sm text-muted-foreground mt-2">
          {t.gatedDescription}
        </p>
      </section>
    );
  }

  return (
    <section
      dir={isAr ? "rtl" : "ltr"}
      aria-label={t.workspaceLabel}
      className="space-y-6 p-6"
    >
      <header className="flex items-center justify-between border-b pb-4">
        <h1 className="text-xl font-semibold">
          {t.title}
        </h1>
        <span className="text-xs font-mono" data-testid="or-workspace-id">
          {workspaceId}
        </span>
      </header>

      {confirmationDigest && (
        <div role="region" aria-label={t.confirmTitle} className="border rounded-md p-4">
          <h2 className="text-sm font-medium">{t.confirmTitle}</h2>
          <p className="text-xs font-mono mt-1">{confirmationDigest}</p>
          {modelKey && modelVersion && (
            <p className="text-xs mt-1">
              {modelKey}@{modelVersion}
            </p>
          )}
        </div>
      )}

      {report && (
        <div role="region" aria-label={t.reportTitle} className="border rounded-md p-4 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-medium">{t.reportTitle}</h2>
            <span className="text-xs font-mono">{report.solver_status}</span>
          </div>
          <ul className="space-y-1 text-sm">
            {report.facts.map((fact) => (
              <li key={fact.fact_id} data-fact-id={fact.fact_id} className="flex justify-between">
                <span>{fact.subject_id}</span>
                <span className="font-mono">
                  {fact.value} {fact.unit}
                </span>
              </li>
            ))}
          </ul>
          <div className="flex flex-wrap gap-2 pt-2">
            <button type="button" onClick={() => onDecision?.("approve")} className="px-3 py-1.5 rounded border text-sm">
              {t.decisions.approve}
            </button>
            <button type="button" onClick={() => onDecision?.("modify")} className="px-3 py-1.5 rounded border text-sm">
              {t.decisions.modify}
            </button>
            <button type="button" onClick={() => onDecision?.("reject")} className="px-3 py-1.5 rounded border text-sm">
              {t.decisions.reject}
            </button>
            <button type="button" onClick={() => onResolve?.()} className="px-3 py-1.5 rounded border text-sm">
              {t.decisions.resolve}
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
