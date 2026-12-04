"use client";

import { useState, useRef, useMemo, useEffect } from "react";
import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import {
  ArrowLeft,
  UploadCloud,
  FileText,
  FileSpreadsheet,
  FileCode,
  Image as ImageIcon,
  CheckCircle2,
  AlertCircle,
  Loader2,
  Download,
  Copy,
  Plus,
  Trash2,
  Eye,
  Layers,
  Sparkles,
} from "lucide-react";
import { withLocale, type AppLocale } from "@/lib/i18n-path";

type HubMode = "analyze" | "generate";
type OutputFormat = "pdf" | "docx" | "xlsx" | "csv" | "json" | "md" | "txt";

interface ParsedResult {
  filename: string;
  mimeType: string;
  detectedType: string;
  extension: string;
  sizeBytes: number;
  text: string;
  previewSnippet: string;
  metadata: {
    pageCount?: number;
    wordCount?: number;
    lineCount?: number;
    rowCount?: number;
    columnCount?: number;
    sheetNames?: string[];
    dimensions?: { width: number; height: number };
    title?: string;
    author?: string;
    headings?: string[];
    sampleData?: Array<Record<string, unknown>>;
    confidence?: string;
    error?: string;
    [key: string]: unknown;
  };
}

interface SectionItem {
  heading: string;
  content: string;
  items: string[];
}

interface DocTemplate {
  title: string;
  description: string;
  sections: SectionItem[];
  headers: string[];
  rows: Array<Array<string | number>>;
}

/**
 * Numeric row values (locale-independent sample data). Row labels come from
 * the i18n `files.tpl.*.rowLabels` arrays so generated docs match the UI
 * locale; the numbers themselves are identical in both locales.
 */
const TEMPLATE_NUMBERS: Record<string, Array<Array<string | number>>> = {
  validation: [
    [100, 350, 800, 2000],
    [5000, 22000, 65000, 180000],
    [92, 94, 95, 96],
  ],
  financial: [
    [45000, 72000, 115000, 190000],
    [15000, 25000, 40000, 60000],
    [-8000, -12000, -18000, -28000],
    [-35000, -50000, -75000, -110000],
    [17000, 35000, 62000, 112000],
  ],
  team: [
    ["Sarah Chen", "Principal AI Architect", "Engineering", "Principal", "Active"],
    ["Tariq Al-Mansour", "Head of Product", "Product", "Director", "Active"],
    ["Elena Rostova", "Senior Full-Stack Engineer", "Engineering", "Senior", "Active"],
    ["Zaid Al-Harbi", "Growth & Retention Lead", "Marketing", "Lead", "Active"],
  ],
};

export default function FilesHubPage() {
  const locale = useLocale() as AppLocale;
  const t = useTranslations("files");

  // Localized templates — rebuilt when the locale changes
  const TEMPLATES: Record<string, DocTemplate> = useMemo(() => {
    const build = (key: "validation" | "financial" | "team"): DocTemplate => {
      const rowLabels = (t.raw(`tpl.${key}.rowLabels`) as string[]) ?? [];
      const rows =
        key === "team"
          ? TEMPLATE_NUMBERS[key]
          : TEMPLATE_NUMBERS[key].map((nums, i) => [rowLabels[i] ?? `Row ${i + 1}`, ...nums]);
      return {
        title: t(`tpl.${key}.title`),
        description: t(`tpl.${key}.desc`),
        sections: t.raw(`tpl.${key}.sections`) as SectionItem[],
        headers: t.raw(`tpl.${key}.headers`) as string[],
        rows,
      };
    };
    return {
      validationReport: build("validation"),
      financialProjection: build("financial"),
      teamDirectory: build("team"),
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [locale]);

  const [mode, setMode] = useState<HubMode>("analyze");

  // ── Analyzer State ────────────────────────────────────────────────────────
  const [analyzing, setAnalyzing] = useState(false);
  const [analyzeError, setAnalyzeError] = useState<string | null>(null);
  const [parsedData, setParsedData] = useState<ParsedResult | null>(null);
  const [copied, setCopied] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // ── Generator State ───────────────────────────────────────────────────────
  const [format, setFormat] = useState<OutputFormat>("pdf");
  const [docTitle, setDocTitle] = useState("");
  const [docDescription, setDocDescription] = useState("");
  const [sections, setSections] = useState<SectionItem[]>([]);
  const [headersText, setHeadersText] = useState("");
  const [rowsText, setRowsText] = useState("");
  const [generating, setGenerating] = useState(false);
  const [generateError, setGenerateError] = useState<string | null>(null);
  const [generateSuccess, setGenerateSuccess] = useState<string | null>(null);

  // Seed the generator with the default template once (after mount, so the
  // localized useMemo templates have resolved — avoids render-phase setState)
  const seeded = useRef(false);
  useEffect(() => {
    if (seeded.current || !TEMPLATES.validationReport) return;
    seeded.current = true;
    const tmpl = TEMPLATES.validationReport;
    setDocTitle(tmpl.title);
    setDocDescription(tmpl.description);
    setSections(tmpl.sections);
    setHeadersText(tmpl.headers.join(", "));
    setRowsText(tmpl.rows.map((r) => r.join(", ")).join("\n"));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [TEMPLATES]);

  // ── Handle File Upload & Analysis ─────────────────────────────────────────
  const handleFileUpload = async (file: File) => {
    setAnalyzing(true);
    setAnalyzeError(null);
    setParsedData(null);

    try {
      const formData = new FormData();
      formData.append("file", file);

      const res = await fetch("/api/files/analyze", {
        method: "POST",
        body: formData,
      });

      const json = await res.json();
      if (!res.ok) {
        const errMsg = typeof json.error === "object" && json.error?.message ? json.error.message : json.error;
        throw new Error(errMsg || `Upload failed with status ${res.status}`);
      }

      setParsedData(json.data);
    } catch (err) {
      setAnalyzeError(err instanceof Error ? err.message : String(err));
    } finally {
      setAnalyzing(false);
    }
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    if (e.dataTransfer.files && e.dataTransfer.files[0]) {
      handleFileUpload(e.dataTransfer.files[0]);
    }
  };

  const handleCopyText = () => {
    if (!parsedData?.text) return;
    navigator.clipboard.writeText(parsedData.text);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  // ── Handle Generator Actions ─────────────────────────────────────────────
  const loadTemplate = (key: keyof typeof TEMPLATES) => {
    const tmpl = TEMPLATES[key];
    setDocTitle(tmpl.title);
    setDocDescription(tmpl.description);
    setSections(tmpl.sections);
    setHeadersText(tmpl.headers.join(", "));
    setRowsText(tmpl.rows.map((r) => r.join(", ")).join("\n"));
  };

  const addSection = () => {
    setSections([
      ...sections,
      { heading: t("generate.newSectionHeading"), content: t("generate.newSectionContent"), items: [] },
    ]);
  };

  const removeSection = (idx: number) => {
    setSections(sections.filter((_, i) => i !== idx));
  };

  const updateSection = (idx: number, field: keyof SectionItem, val: string | string[]) => {
    setSections((prev) =>
      prev.map((sec, i) => (i === idx ? { ...sec, [field]: val } : sec))
    );
  };

  const handleGenerate = async () => {
    setGenerating(true);
    setGenerateError(null);
    setGenerateSuccess(null);

    try {
      const parsedHeaders = headersText
        .split(",")
        .map((h) => h.trim())
        .filter(Boolean);

      const parsedRows = rowsText
        .split("\n")
        .map((l) => l.trim())
        .filter(Boolean)
        .map((line) =>
          line
            .split(",")
            .map((c) => {
              const trimmed = c.trim();
              const num = Number(trimmed);
              return !isNaN(num) && trimmed !== "" ? num : trimmed;
            })
        );

      const payload = {
        format,
        title: docTitle,
        description: docDescription,
        sections,
        headers: parsedHeaders,
        rows: parsedRows,
        filename: docTitle.toLowerCase().replace(/[^a-z0-9]+/g, "-"),
      };

      const res = await fetch("/api/files/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });

      if (!res.ok) {
        const json = await res.json().catch(() => ({}));
        const errMsg = typeof json.error === "object" && json.error?.message ? json.error.message : json.error;
        throw new Error(errMsg || `Generation failed (${res.status})`);
      }

      // Download file in browser
      const blob = await res.blob();
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${payload.filename}.${format}`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(() => window.URL.revokeObjectURL(url), 1000);

      setGenerateSuccess(
        t("generate.successPattern", { filename: payload.filename, format })
      );
    } catch (err) {
      setGenerateError(err instanceof Error ? err.message : String(err));
    } finally {
      setGenerating(false);
    }
  };

  const FORMAT_OPTIONS: Array<{ id: OutputFormat; label: string; ext: string; color: string }> = [
    { id: "pdf", label: t("generate.formats.pdf"), ext: ".pdf", color: "text-red-400" },
    { id: "docx", label: t("generate.formats.docx"), ext: ".docx", color: "text-blue-400" },
    { id: "xlsx", label: t("generate.formats.xlsx"), ext: ".xlsx", color: "text-emerald-400" },
    { id: "csv", label: t("generate.formats.csv"), ext: ".csv", color: "text-teal-400" },
    { id: "json", label: t("generate.formats.json"), ext: ".json", color: "text-amber-400" },
    { id: "md", label: t("generate.formats.md"), ext: ".md", color: "text-slate-300" },
    { id: "txt", label: t("generate.formats.txt"), ext: ".txt", color: "text-slate-400" },
  ];

  return (
    <div dir={locale === "ar" ? "rtl" : "ltr"} className="min-h-dvh flex flex-col bg-slate-950 text-slate-100">
      {/* ── HEADER ────────────────────────────────────────────────────────── */}
      <header className="glass border-b border-white/5 sticky top-0 z-40">
        <div className="container-app h-14 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <Link
              href={withLocale("/dashboard", locale)}
              className="flex items-center gap-1.5 text-slate-400 hover:text-slate-200 transition-colors"
            >
              <ArrowLeft className="w-4 h-4 rtl:scale-x-[-1]" />
            </Link>
            <div className="w-8 h-8 rounded-lg bg-violet-500/20 border border-violet-500/30 flex items-center justify-center text-violet-400">
              <FileSpreadsheet className="w-4 h-4" />
            </div>
            <div>
              <span className="font-bold text-sm text-slate-200">
                {t("title")}
              </span>
              <span className="text-[10px] text-violet-400 ms-2 px-1.5 py-0.5 rounded-full bg-violet-500/10 border border-violet-500/20">
                {t("badge")}
              </span>
            </div>
          </div>

          {/* Mode Switcher */}
          <div className="flex items-center gap-1 bg-white/5 p-1 rounded-xl border border-white/5">
            <button
              onClick={() => setMode("analyze")}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all flex items-center gap-1.5 ${
                mode === "analyze"
                  ? "bg-violet-600 text-white shadow-sm"
                  : "text-slate-400 hover:text-slate-200"
              }`}
            >
              <UploadCloud className="w-3.5 h-3.5" />
              {t("modes.analyze")}
            </button>
            <button
              onClick={() => setMode("generate")}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all flex items-center gap-1.5 ${
                mode === "generate"
                  ? "bg-violet-600 text-white shadow-sm"
                  : "text-slate-400 hover:text-slate-200"
              }`}
            >
              <Sparkles className="w-3.5 h-3.5" />
              {t("modes.generate")}
            </button>
          </div>
        </div>
      </header>

      {/* ── MAIN CONTENT ──────────────────────────────────────────────────── */}
      <main className="flex-1 container-app py-8">
        {mode === "analyze" ? (
          /* ══════════════════════════════════════════════════════════════════ */
          /* ANALYZE MODE                                                      */
          /* ══════════════════════════════════════════════════════════════════ */
          <div className="space-y-6">
            {/* Upload Zone */}
            <div
              onDragOver={(e) => e.preventDefault()}
              onDrop={handleDrop}
              onClick={() => fileInputRef.current?.click()}
              className="glass glass-hover rounded-2xl p-8 border-2 border-dashed border-white/10 hover:border-violet-500/40 text-center cursor-pointer transition-all"
            >
              <input
                ref={fileInputRef}
                type="file"
                className="hidden"
                onChange={(e) => {
                  if (e.target.files && e.target.files[0]) {
                    handleFileUpload(e.target.files[0]);
                  }
                }}
              />
              <div className="w-14 h-14 rounded-2xl bg-violet-500/10 border border-violet-500/20 text-violet-400 flex items-center justify-center mx-auto mb-3">
                {analyzing ? (
                  <Loader2 className="w-7 h-7 animate-spin" />
                ) : (
                  <UploadCloud className="w-7 h-7" />
                )}
              </div>
              <h3 className="font-bold text-slate-200 text-base mb-1">
                {t("upload.title")}
              </h3>
              <p className="text-slate-400 text-xs max-w-md mx-auto mb-4">
                {t("upload.desc")}
              </p>

              {/* Badges */}
              <div className="flex flex-wrap items-center justify-center gap-1.5">
                {[
                  { label: "PDF", color: "text-red-400 bg-red-500/10 border-red-500/20" },
                  { label: "DOCX", color: "text-blue-400 bg-blue-500/10 border-blue-500/20" },
                  { label: "XLSX", color: "text-emerald-400 bg-emerald-500/10 border-emerald-500/20" },
                  { label: "CSV", color: "text-teal-400 bg-teal-500/10 border-teal-500/20" },
                  { label: "JSON", color: "text-amber-400 bg-amber-500/10 border-amber-500/20" },
                  { label: "MD / TXT", color: "text-slate-300 bg-slate-500/10 border-slate-500/20" },
                  { label: "IMAGES", color: "text-purple-400 bg-purple-500/10 border-purple-500/20" },
                ].map((b) => (
                  <span
                    key={b.label}
                    className={`text-[10px] font-semibold px-2 py-0.5 rounded-md border ${b.color}`}
                  >
                    {b.label}
                  </span>
                ))}
              </div>
            </div>

            {/* Error Banner */}
            {analyzeError && (
              <div className="p-4 rounded-xl bg-red-500/10 border border-red-500/20 text-red-400 text-xs flex items-center gap-2">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{analyzeError}</span>
              </div>
            )}

            {/* Parsed Result Display */}
            {parsedData && (
              <div className="space-y-6">
                {/* File Header & Metrics */}
                <div className="glass rounded-2xl p-5 border border-white/5">
                  <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-4 border-b border-white/5">
                    <div className="flex items-center gap-3">
                      <div className="w-10 h-10 rounded-xl bg-violet-500/15 border border-violet-500/30 flex items-center justify-center text-violet-400 shrink-0">
                        {parsedData.detectedType === "pdf" ? (
                          <FileText className="w-5 h-5 text-red-400" />
                        ) : parsedData.detectedType === "docx" ? (
                          <FileText className="w-5 h-5 text-blue-400" />
                        ) : parsedData.detectedType === "xlsx" || parsedData.detectedType === "csv" ? (
                          <FileSpreadsheet className="w-5 h-5 text-emerald-400" />
                        ) : parsedData.detectedType === "image" ? (
                          <ImageIcon className="w-5 h-5 text-purple-400" />
                        ) : (
                          <FileCode className="w-5 h-5 text-amber-400" />
                        )}
                      </div>
                      <div className="min-w-0">
                        <div className="font-bold text-slate-200 text-sm truncate">
                          {parsedData.filename}
                        </div>
                        <div className="text-xs text-slate-400 flex items-center gap-2">
                          <span className="uppercase font-semibold text-violet-400">
                            {parsedData.detectedType}
                          </span>
                          <span>•</span>
                          <span>{(parsedData.sizeBytes / 1024).toFixed(1)} KB</span>
                          <span>•</span>
                          <span className="text-slate-500 truncate">{parsedData.mimeType}</span>
                        </div>
                      </div>
                    </div>

                    <button
                      onClick={handleCopyText}
                      className="px-3 py-1.5 glass rounded-xl text-xs text-slate-300 hover:text-white flex items-center gap-1.5 self-start md:self-auto transition-colors"
                    >
                      {copied ? (
                        <>
                          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
                          <span className="text-emerald-400">{t("analyze.copied")}</span>
                        </>
                      ) : (
                        <>
                          <Copy className="w-3.5 h-3.5" />
                          <span>{t("analyze.copyText")}</span>
                        </>
                      )}
                    </button>
                  </div>

                  {/* Summary Metric Cards */}
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mt-4">
                    <div className="bg-white/5 rounded-xl p-3 border border-white/5">
                      <span className="text-[11px] text-slate-400 block mb-1">
                        {t("analyze.metrics.words")}
                      </span>
                      <span className="text-lg font-black text-slate-200">
                        {parsedData.metadata.wordCount?.toLocaleString() || 0}
                      </span>
                    </div>
                    <div className="bg-white/5 rounded-xl p-3 border border-white/5">
                      <span className="text-[11px] text-slate-400 block mb-1">
                        {t("analyze.metrics.linesPages")}
                      </span>
                      <span className="text-lg font-black text-slate-200">
                        {parsedData.metadata.pageCount
                          ? t("analyze.metrics.pages", { count: parsedData.metadata.pageCount })
                          : t("analyze.metrics.lines", { count: parsedData.metadata.lineCount || 0 })}
                      </span>
                    </div>
                    <div className="bg-white/5 rounded-xl p-3 border border-white/5">
                      <span className="text-[11px] text-slate-400 block mb-1">
                        {t("analyze.metrics.rowsCols")}
                      </span>
                      <span className="text-lg font-black text-slate-200">
                        {parsedData.metadata.rowCount !== undefined
                          ? t("analyze.metrics.rowsColsValue", {
                              rows: parsedData.metadata.rowCount,
                              cols: parsedData.metadata.columnCount || 0,
                            })
                          : t("analyze.metrics.na")}
                      </span>
                    </div>
                    <div className="bg-white/5 rounded-xl p-3 border border-white/5">
                      <span className="text-[11px] text-slate-400 block mb-1">
                        {t("analyze.metrics.accuracy")}
                      </span>
                      <span className="text-lg font-black text-emerald-400 capitalize">
                        {parsedData.metadata.confidence || t("analyze.metrics.high")}
                      </span>
                    </div>
                  </div>
                </div>

                {/* Sample Tabular Data if Available */}
                {parsedData.metadata.sampleData && parsedData.metadata.sampleData.length > 0 && (
                  <div className="glass rounded-2xl p-5 border border-white/5">
                    <h4 className="font-bold text-slate-200 text-sm mb-3 flex items-center gap-2">
                      <FileSpreadsheet className="w-4 h-4 text-emerald-400" />
                      {t("analyze.structuredTable")}
                    </h4>
                    <div className="overflow-x-auto rounded-xl border border-white/5 max-h-80">
                      <table className="w-full text-xs text-start">
                        <thead className="bg-slate-900/80 sticky top-0 border-b border-white/5 text-slate-400">
                          <tr>
                            {Object.keys(parsedData.metadata.sampleData[0] || {}).map((col) => (
                              <th key={col} className="p-2.5 font-semibold text-start whitespace-nowrap">
                                {col}
                              </th>
                            ))}
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-white/5">
                          {parsedData.metadata.sampleData.slice(0, 15).map((row, idx) => (
                            <tr key={idx} className="hover:bg-white/5 transition-colors">
                              {Object.values(row).map((val, cellIdx) => (
                                <td key={cellIdx} className="p-2.5 text-slate-300 whitespace-nowrap">
                                  {String(val ?? "")}
                                </td>
                              ))}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}

                {/* Extracted Text Content */}
                <div className="glass rounded-2xl p-5 border border-white/5">
                  <h4 className="font-bold text-slate-200 text-sm mb-3 flex items-center gap-2">
                    <Eye className="w-4 h-4 text-violet-400" />
                    {t("analyze.fullText")}
                  </h4>
                  <pre className="bg-slate-900/90 rounded-xl p-4 text-xs font-mono text-slate-300 overflow-x-auto max-h-96 whitespace-pre-wrap leading-relaxed border border-white/5" dir="ltr">
                    {parsedData.text}
                  </pre>
                </div>
              </div>
            )}
          </div>
        ) : (
          /* ══════════════════════════════════════════════════════════════════ */
          /* GENERATE MODE                                                     */
          /* ══════════════════════════════════════════════════════════════════ */
          <div className="space-y-6">
            {/* Quick Templates Bar */}
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs text-slate-400 font-semibold me-2">
                {t("generate.templatesLabel")}
              </span>
              <button
                onClick={() => loadTemplate("validationReport")}
                className="px-3 py-1.5 glass glass-hover rounded-xl text-xs text-slate-300 hover:text-white transition-colors"
              >
                {t("generate.templates.validation")}
              </button>
              <button
                onClick={() => loadTemplate("financialProjection")}
                className="px-3 py-1.5 glass glass-hover rounded-xl text-xs text-slate-300 hover:text-white transition-colors"
              >
                {t("generate.templates.financial")}
              </button>
              <button
                onClick={() => loadTemplate("teamDirectory")}
                className="px-3 py-1.5 glass glass-hover rounded-xl text-xs text-slate-300 hover:text-white transition-colors"
              >
                {t("generate.templates.team")}
              </button>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
              {/* Left Column: Configuration */}
              <div className="space-y-4">
                {/* Format Selection */}
                <div className="glass rounded-2xl p-4 border border-white/5 space-y-3">
                  <label className="text-xs font-semibold text-slate-400 uppercase tracking-wider block">
                    {t("generate.formatLabel")}
                  </label>
                  <div className="grid grid-cols-2 gap-2">
                    {FORMAT_OPTIONS.map((f) => (
                      <button
                        key={f.id}
                        type="button"
                        onClick={() => setFormat(f.id)}
                        className={`p-2.5 rounded-xl text-xs text-start border transition-all ${
                          format === f.id
                            ? "bg-violet-600/20 border-violet-500 text-white font-bold"
                            : "bg-white/5 border-white/5 text-slate-400 hover:bg-white/10"
                        }`}
                      >
                        <div className={`font-semibold ${f.color}`}>{f.label}</div>
                        <div className="text-[10px] text-slate-500">{f.ext}</div>
                      </button>
                    ))}
                  </div>
                </div>

                {/* Document Metadata Inputs */}
                <div className="glass rounded-2xl p-4 border border-white/5 space-y-3">
                  <div>
                    <label className="text-xs font-semibold text-slate-400 uppercase tracking-wider block mb-1">
                      {t("generate.docTitle")}
                    </label>
                    <input
                      value={docTitle}
                      onChange={(e) => setDocTitle(e.target.value)}
                      placeholder={t("generate.docTitlePlaceholder")}
                      className="w-full bg-white/5 border border-white/10 rounded-xl px-3 py-2 text-sm text-slate-200 outline-none focus:border-violet-500/50"
                    />
                  </div>

                  <div>
                    <label className="text-xs font-semibold text-slate-400 uppercase tracking-wider block mb-1">
                      {t("generate.docDesc")}
                    </label>
                    <textarea
                      value={docDescription}
                      onChange={(e) => setDocDescription(e.target.value)}
                      rows={2}
                      placeholder={t("generate.docDescPlaceholder")}
                      className="w-full bg-white/5 border border-white/10 rounded-xl px-3 py-2 text-xs text-slate-200 outline-none focus:border-violet-500/50"
                    />
                  </div>
                </div>

                {/* Generate Button */}
                <button
                  onClick={handleGenerate}
                  disabled={generating || !docTitle.trim()}
                  className="w-full py-3.5 rounded-xl font-bold text-sm flex items-center justify-center gap-2 btn-glow text-white disabled:opacity-40 disabled:cursor-not-allowed shadow-lg shadow-violet-600/20"
                >
                  {generating ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Download className="w-4 h-4" />
                  )}
                  {t("generate.generateCta", { format: format.toUpperCase() })}
                </button>

                {/* Feedback Alerts */}
                {generateSuccess && (
                  <div className="p-3.5 rounded-xl bg-emerald-500/10 border border-emerald-500/20 text-emerald-400 text-xs flex items-center gap-2">
                    <CheckCircle2 className="w-4 h-4 shrink-0" />
                    <span>{generateSuccess}</span>
                  </div>
                )}
                {generateError && (
                  <div className="p-3.5 rounded-xl bg-red-500/10 border border-red-500/20 text-red-400 text-xs flex items-center gap-2">
                    <AlertCircle className="w-4 h-4 shrink-0" />
                    <span>{generateError}</span>
                  </div>
                )}
              </div>

              {/* Right Column: Sections and Tabular Content */}
              <div className="lg:col-span-2 space-y-4">
                {/* Sections Editor */}
                <div className="glass rounded-2xl p-5 border border-white/5 space-y-4">
                  <div className="flex items-center justify-between">
                    <h3 className="font-bold text-slate-200 text-sm flex items-center gap-2">
                      <Layers className="w-4 h-4 text-violet-400" />
                      {t("generate.sectionsTitle")}
                    </h3>
                    <button
                      onClick={addSection}
                      className="px-2.5 py-1 rounded-lg bg-violet-600/20 text-violet-300 hover:bg-violet-600/30 text-xs flex items-center gap-1 transition-colors"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      {t("generate.addSection")}
                    </button>
                  </div>

                  <div className="space-y-3">
                    {sections.map((section, idx) => (
                      <div
                        key={idx}
                        className="bg-white/5 rounded-xl p-4 border border-white/5 space-y-3 relative group"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <input
                            value={section.heading}
                            onChange={(e) => updateSection(idx, "heading", e.target.value)}
                            placeholder={t("generate.headingPlaceholder")}
                            className="bg-transparent font-semibold text-sm text-slate-200 outline-none border-b border-transparent focus:border-violet-500/50 flex-1"
                          />
                          <button
                            onClick={() => removeSection(idx)}
                            className="text-slate-500 hover:text-red-400 p-1 transition-colors"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                        <textarea
                          value={section.content}
                          onChange={(e) => updateSection(idx, "content", e.target.value)}
                          placeholder={t("generate.contentPlaceholder")}
                          rows={2}
                          className="w-full bg-slate-900/60 border border-white/5 rounded-lg p-2.5 text-xs text-slate-300 outline-none focus:border-violet-500/50"
                        />
                      </div>
                    ))}
                  </div>
                </div>

                {/* Tabular Data Editor */}
                <div className="glass rounded-2xl p-5 border border-white/5 space-y-4">
                  <h3 className="font-bold text-slate-200 text-sm flex items-center gap-2">
                    <FileSpreadsheet className="w-4 h-4 text-emerald-400" />
                    {t("generate.tabularTitle")}
                  </h3>

                  <div>
                    <label className="text-[11px] font-semibold text-slate-400 block mb-1">
                      {t("generate.headersLabel")}
                    </label>
                    <input
                      value={headersText}
                      onChange={(e) => setHeadersText(e.target.value)}
                      placeholder={t("generate.headersPlaceholder")}
                      className="w-full bg-white/5 border border-white/10 rounded-xl px-3 py-2 text-xs text-slate-200 outline-none focus:border-violet-500/50 font-mono"
                      dir="ltr"
                    />
                  </div>

                  <div>
                    <label className="text-[11px] font-semibold text-slate-400 block mb-1">
                      {t("generate.rowsLabel")}
                    </label>
                    <textarea
                      value={rowsText}
                      onChange={(e) => setRowsText(e.target.value)}
                      rows={5}
                      placeholder={t("generate.rowsPlaceholder")}
                      className="w-full bg-slate-900/60 border border-white/5 rounded-xl p-3 text-xs text-slate-300 outline-none focus:border-violet-500/50 font-mono leading-relaxed"
                      dir="ltr"
                    />
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
