"use client";

import { useState, useRef, useEffect } from "react";
import { useTranslations } from "next-intl";
import {
  Download,
  Printer,
  FileSpreadsheet,
  FileText,
  Copy,
  Check,
  ChevronDown,
  Layers,
  ExternalLink,
} from "lucide-react";
import type { AppLocale } from "@/lib/i18n-path";

interface ReportExportActionsProps {
  startupId: string;
  startupName: string;
  locale: AppLocale;
  oneLiner?: string | null;
  domain?: string | null;
  stage?: string | null;
  verdict?: string | null;
}

export function ReportExportActions({
  startupId,
  startupName,
  locale,
  oneLiner,
  domain,
  stage,
  verdict,
}: ReportExportActionsProps) {
  const t = useTranslations("reports");
  const [isOpen, setIsOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  // Close dropdown on click outside
  useEffect(() => {
    function handleClickOutside(e: MouseEvent) {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setIsOpen(false);
      }
    }
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  // Print Full Dossier
  const handlePrintFull = () => {
    setIsOpen(false);
    document.body.classList.add("print-all-tabs");
    setTimeout(() => {
      window.print();
      setTimeout(() => {
        document.body.classList.remove("print-all-tabs");
      }, 500);
    }, 150);
  };

  // Print Current View
  const handlePrintCurrent = () => {
    setIsOpen(false);
    window.print();
  };

  // Copy Executive Markdown Summary
  const handleCopyMarkdown = async () => {
    const summary = `## ${t("export.markdownTitle")}: ${startupName}
**${t("export.markdownDomain")}:** ${domain || t("export.markdownDefaultDomain")} | **${t("export.markdownStage")}:** ${stage || t("export.markdownDefaultStage")}
${oneLiner ? `**${t("export.markdownDescription")}:** ${oneLiner}\n` : ""}${verdict ? `**${t("export.markdownVerdict")}:** ${verdict.toUpperCase()}\n` : ""}
*${t("export.markdownFooter")}*
${t("export.markdownDate")}: ${new Date().toLocaleDateString(locale === "ar" ? "ar-EG" : "en-US")}`;

    try {
      await navigator.clipboard.writeText(summary);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // fallback
    }
    setIsOpen(false);
  };

  return (
    <div className="relative inline-block text-start report-no-print" ref={menuRef}>
      <div className="flex items-center gap-1.5">
        {/* Quick Print Button */}
        <button
          onClick={handlePrintCurrent}
          className="glass glass-hover flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs text-slate-300 border border-white/5 transition-colors hover:text-white"
          title={t("export.printQuick")}
          aria-label={t("export.printQuick")}
        >
          <Printer className="w-3.5 h-3.5 text-brand-400" />
          <span className="hidden md:inline">{t("page.print")}</span>
        </button>

        {/* Main Export Dropdown Button */}
        <button
          onClick={() => setIsOpen(!isOpen)}
          className="btn-glow flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-semibold text-white shadow-lg shadow-brand-500/20 transition-all"
          aria-expanded={isOpen}
          aria-haspopup="true"
        >
          <Download className="w-3.5 h-3.5" />
          <span>{t("export.button")}</span>
          <ChevronDown className={`w-3 h-3 transition-transform ${isOpen ? "rotate-180" : ""}`} />
        </button>
      </div>

      {/* Dropdown Menu */}
      {isOpen && (
        <div
          className={`absolute end-0 mt-2 w-72 rounded-2xl p-2 glass border border-white/10 shadow-2xl z-50 animate-in fade-in zoom-in-95 duration-150 backdrop-blur-xl bg-[#090d1a]/95 text-slate-200`}
        >
          {/* PDF Section */}
          <div className="px-3 py-2 text-[11px] font-bold uppercase tracking-wider text-slate-400 border-b border-white/5 flex items-center gap-1.5">
            <FileText className="w-3.5 h-3.5 text-brand-400" />
            <span>{t("export.pdfTitle")}</span>
          </div>

          <div className="py-1">
            <button
              onClick={handlePrintFull}
              className="w-full text-start px-3 py-2 rounded-xl text-xs flex items-start gap-2.5 hover:bg-white/5 transition-colors group"
            >
              <Layers className="w-4 h-4 text-brand-400 shrink-0 mt-0.5" />
              <div>
                <div className="font-semibold text-slate-100 group-hover:text-brand-300 transition-colors">
                  {t("export.pdfFull")}
                </div>
                <div className="text-[11px] text-slate-400">
                  {t("export.pdfFullDesc")}
                </div>
              </div>
            </button>

            <button
              onClick={handlePrintCurrent}
              className="w-full text-start px-3 py-2 rounded-xl text-xs flex items-start gap-2.5 hover:bg-white/5 transition-colors group"
            >
              <Printer className="w-4 h-4 text-slate-400 shrink-0 mt-0.5 group-hover:text-brand-300" />
              <div>
                <div className="font-semibold text-slate-100 group-hover:text-brand-300 transition-colors">
                  {t("export.pdfCurrent")}
                </div>
                <div className="text-[11px] text-slate-400">
                  {t("export.pdfCurrentDesc")}
                </div>
              </div>
            </button>

            <a
              href={`/api/reports/${startupId}/export?format=pdf`}
              target="_blank"
              rel="noopener noreferrer"
              onClick={() => setIsOpen(false)}
              className="w-full text-start px-3 py-2 rounded-xl text-xs flex items-start gap-2.5 hover:bg-white/5 transition-colors group"
            >
              <ExternalLink className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
              <div>
                <div className="font-semibold text-slate-100 group-hover:text-emerald-300 transition-colors">
                  {t("export.pdfStandalone")}
                </div>
                <div className="text-[11px] text-slate-400">
                  {t("export.pdfStandaloneDesc")}
                </div>
              </div>
            </a>
          </div>

          {/* CSV Section */}
          <div className="px-3 py-2 text-[11px] font-bold uppercase tracking-wider text-slate-400 border-t border-b border-white/5 flex items-center gap-1.5 mt-1">
            <FileSpreadsheet className="w-3.5 h-3.5 text-green-400" />
            <span>{t("export.csvTitle")}</span>
          </div>

          <div className="py-1">
            <a
              href={`/api/reports/${startupId}/export?format=csv&layout=tabular`}
              download
              onClick={() => setIsOpen(false)}
              className="w-full text-start px-3 py-2 rounded-xl text-xs flex items-start gap-2.5 hover:bg-white/5 transition-colors group"
            >
              <FileSpreadsheet className="w-4 h-4 text-green-400 shrink-0 mt-0.5" />
              <div>
                <div className="font-semibold text-slate-100 group-hover:text-green-300 transition-colors">
                  {t("export.csvTabular")}
                </div>
                <div className="text-[11px] text-slate-400">
                  {t("export.csvTabularDesc")}
                </div>
              </div>
            </a>

            <a
              href={`/api/reports/${startupId}/export?format=csv`}
              download
              onClick={() => setIsOpen(false)}
              className="w-full text-start px-3 py-2 rounded-xl text-xs flex items-start gap-2.5 hover:bg-white/5 transition-colors group"
            >
              <FileText className="w-4 h-4 text-slate-400 shrink-0 mt-0.5" />
              <div>
                <div className="font-semibold text-slate-100 group-hover:text-slate-200 transition-colors">
                  {t("export.csvRaw")}
                </div>
                <div className="text-[11px] text-slate-400">
                  {t("export.csvRawDesc")}
                </div>
              </div>
            </a>
          </div>

          {/* Utility / Quick Copy */}
          <div className="border-t border-white/5 pt-1 mt-1">
            <button
              onClick={handleCopyMarkdown}
              className="w-full text-start px-3 py-2 rounded-xl text-xs flex items-center gap-2 hover:bg-white/5 transition-colors text-slate-300 hover:text-white"
            >
              {copied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5 text-slate-400" />}
              <span>{copied ? t("export.copied") : t("export.copyMarkdown")}</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
