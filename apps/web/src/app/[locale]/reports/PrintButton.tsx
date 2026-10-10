// ── Founder report print button (Sub-project A Task 5 fix) ───────────────
// Client island: the ONLY `window.print()` caller on the report page. Kept
// separate so `ReportSections.tsx` stays server-rendered.
"use client";

import { useTranslations } from "next-intl";
import { Printer } from "lucide-react";

export function PrintButton() {
  const t = useTranslations("reports");
  return (
    <button
      onClick={() => window.print()}
      className="report-no-print glass glass-hover flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs text-slate-300 border border-white/5"
      title={t("page.print")}
      aria-label={t("page.print")}
    >
      <Printer className="w-3.5 h-3.5" />
      <span className="hidden sm:inline">{t("page.print")}</span>
    </button>
  );
}
