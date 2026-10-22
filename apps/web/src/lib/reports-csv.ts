// ─────────────────────────────────────────────────────────────────────────────
// Shared CSV builders for founder-report export (spec §3).
// Extracted verbatim from app/api/reports/[startupId]/export/route.ts
// (resolveLocale, formatNumber, formatDate, str, num, cell, buildRows).
// Route is a thin wrapper; Task 8 imports these for the portfolio route.
// ─────────────────────────────────────────────────────────────────────────────
import type { NextRequest } from "next/server";
import { isGroundedEvidence, redactPiiString } from "@/lib/skills-helpers";
import { toCsvLine } from "@/lib/csv";
// Task 3 Step-7: row types live in the gateway (single source beside the
// executors); this module re-exports them so existing @/lib/reports-csv
// type consumers (the export route) keep working unchanged.
import type { StartupDetail } from "../../../../packages/tools/schemas.ts";

export type { DecisionRow, StartupDetail } from "../../../../packages/tools/schemas.ts";

export type AppLocale = "ar" | "en";

export const FILENAME_PREFIX = "report-";

// Locale the same way the UI does: NEXT_LOCALE cookie (written by the
// LanguageSwitcher the history page reads via useLocale) wins, then the
// Accept-Language prefix (middleware detectLocale precedent), else "en".
export function resolveLocale(request: NextRequest): AppLocale {
  const cookie = request.cookies.get("NEXT_LOCALE")?.value;
  if (cookie === "ar" || cookie === "en") return cookie;
  const al = request.headers.get("accept-language") ?? "";
  return /^ar\b/i.test(al.split(",")[0]?.trim() ?? "") ? "ar" : "en";
}

// History-page precedent (history/page.tsx: formatNumber + toLocaleDateString
// with ar-EG-u-nu-latn / en-US by locale).
export function formatNumber(n: number, locale: AppLocale): string {
  return new Intl.NumberFormat(locale === "ar" ? "ar-EG-u-nu-latn" : "en-US").format(n);
}

export function formatDate(iso: string, locale: AppLocale): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (isNaN(d.getTime())) return "";
  // The report is a document, not a live view: the date is pinned to UTC so a
  // server in another timezone cannot shift it by a day.
  return d.toLocaleDateString(locale === "ar" ? "ar-EG-u-nu-latn" : "en-US", {
    timeZone: "UTC",
  });
}

export function str(v: unknown): string {
  if (v === null || v === undefined) return "";
  // Task 10: redact lead channels (emails/phones) from free-text cells.
  // Machine-formatted values (dates/numbers) bypass str/cell, so locale
  // output and the ISO generated_at footer stay byte-identical.
  return redactPiiString(String(v));
}

export function num(v: unknown, locale: AppLocale): string {
  return typeof v === "number" && Number.isFinite(v) ? formatNumber(v, locale) : "";
}

export function cell(v: unknown, locale: AppLocale): string {
  if (v === null || v === undefined) return "";
  if (typeof v === "number") return num(v, locale);
  if (typeof v === "object") return redactPiiString(JSON.stringify(v));
  return redactPiiString(String(v));
}

/**
 * Reads a field of an experiment design.
 *
 * The design is free-form JSON that the gateway types as `unknown`, so every
 * field is read defensively.
 */
export function designField(design: unknown, field: string): unknown {
  if (!design || typeof design !== "object") return undefined;
  return (design as Record<string, unknown>)[field];
}

/** Reads a numeric field of an experiment design. */
export function designNumber(design: unknown, field: string): number | null {
  const value = designField(design, field);
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

export function buildRows(startup: StartupDetail, locale: AppLocale): string[][] {
  const rows: string[][] = [];
  const push = (section: string, item: string, field: string, value: string) => {
    rows.push([section, item, field, value]);
  };

  // ── Header block ─────────────────────────────────────────────────────────
  push("header", "startup", "name", str(startup.name));
  push("header", "startup", "domain", str(startup.domain));
  push("header", "startup", "stage", str(startup.stage));
  push("header", "startup", "created_at", startup.created_at ? formatDate(startup.created_at, locale) : "");

  // ── Decision (latest by created_at) ──────────────────────────────────────
  const decisions = [...(startup.decisions ?? [])].sort(
    (a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime(),
  );
  const latest = decisions[0] ?? null;
  if (latest) {
    push("decision", latest.id, "verdict", str(latest.verdict));
    push("decision", latest.id, "confidence", str(latest.confidence));
    push("decision", latest.id, "rationale", str(latest.rationale));
    push("decision", latest.id, "next_experiment", str(latest.next_experiment));
    push("decision", latest.id, "sample_size", num(latest.sample_size, locale));
    push("decision", latest.id, "created_at", latest.created_at ? formatDate(latest.created_at, locale) : "");
  } else {
    push("decision", "none", "status", "no_decision");
  }

  // ── Assumptions ──────────────────────────────────────────────────────────
  for (const a of startup.assumptions ?? []) {
    push("assumption", a.id, "statement", str(a.statement));
    push("assumption", a.id, "category", str(a.category));
    push("assumption", a.id, "risk_level", str(a.risk_level));
    push("assumption", a.id, "status", str(a.status));
    push("assumption", a.id, "reasoning", str(a.reasoning));
  }

  // ── Evidence (with source URLs) ──────────────────────────────────────────
  for (const e of startup.evidence ?? []) {
    push("evidence", e.id, "claim", str(e.claim));
    push("evidence", e.id, "evidence_type", str(e.evidence_type));
    push("evidence", e.id, "source_type", str(e.source_type));
    push("evidence", e.id, "source_url", str(e.source_url));
    push("evidence", e.id, "strength", str(e.strength));
    push("evidence", e.id, "sample_size", num(e.sample_size, locale));
    push("evidence", e.id, "collected_at", e.collected_at ? formatDate(e.collected_at, locale) : "");
    push("evidence", e.id, "grounding_status", str(e.grounding_status));
  }

  // ── Experiments ──────────────────────────────────────────────────────────
  for (const x of startup.experiments ?? []) {
    push("experiment", x.id, "type", str(x.type));
    push("experiment", x.id, "status", str(x.status));
    push("experiment", x.id, "design", cell(x.design, locale));
    push("experiment", x.id, "created_at", x.created_at ? formatDate(x.created_at, locale) : "");
  }

  // ── Scorecard: latest decision WITH a non-null scorecard, date-labeled ───
  // (spec §2/§6 staleness rule). Null everywhere → block omitted. Rendered
  // as stored — no re-validation, no verifier pass.
  const scored = decisions.find((d) => d.scorecard !== null && d.scorecard !== undefined) ?? null;
  if (scored?.scorecard) {
    const s = scored.scorecard;
    push("scorecard", scored.id, "decision_date", scored.created_at ? formatDate(scored.created_at, locale) : "");
    push("scorecard", scored.id, "overall", num(s.overall_1_10, locale));
    push("scorecard", scored.id, "verdict_fit", str(s.verdict_fit));
    for (const sig of s.signals ?? []) {
      push("scorecard", scored.id, `signal:${sig.key}`, num(sig.score_1_10, locale));
    }
    for (const [i, gap] of (s.top_gaps ?? []).entries()) {
      push("scorecard", scored.id, `top_gap:${i + 1}`, str(gap));
    }
  }

  // ── Footer: grounding summary counts from persisted rows only ─────────────
  // (run verifier stats are SSE-only and explicitly excluded).
  const evidence = startup.evidence ?? [];
  push("footer", "grounding", "total", formatNumber(evidence.length, locale));
  push("footer", "grounding", "grounded", formatNumber(evidence.filter((e) => isGroundedEvidence(e)).length, locale));
  push("footer", "grounding", "quarantined", formatNumber(evidence.filter((e) => e.quarantined_at !== null && e.quarantined_at !== undefined).length, locale));
  push("footer", "report", "generated_at", new Date().toISOString());

  return rows;
}

/**
 * Tabular Excel CSV Builder:
 * Human-readable, spreadsheet-optimized CSV with UTF-8 BOM, clear sections,
 * and standard columns. Safe against comma/quote-splitting and mojibake.
 */
export function buildTabularCsv(startup: StartupDetail, locale: AppLocale): string {
  const isAr = locale === "ar";
  const lines: string[] = [];

  // Section 1: Overview
  lines.push(toCsvLine([isAr ? "=== معلومات المشروع ===" : "=== STARTUP OVERVIEW ==="]));
  lines.push(toCsvLine([isAr ? "الحقل" : "Field", isAr ? "القيمة" : "Value"]));
  lines.push(toCsvLine([isAr ? "اسم المشروع" : "Startup Name", str(startup.name)]));
  lines.push(toCsvLine([isAr ? "المجال" : "Domain", str(startup.domain)]));
  lines.push(toCsvLine([isAr ? "المرحلة" : "Stage", str(startup.stage)]));
  lines.push(toCsvLine([isAr ? "تاريخ الإنشاء" : "Created At", startup.created_at ? formatDate(startup.created_at, locale) : ""]));
  lines.push("");

  // Section 2: Latest Decision Memo
  const decisions = [...(startup.decisions ?? [])].sort(
    (a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime(),
  );
  const latest = decisions[0] ?? null;
  lines.push(toCsvLine([isAr ? "=== مذكرة القرار والتحقق ===" : "=== DECISION MEMO & VERDICT ==="]));
  if (latest) {
    lines.push(toCsvLine([
      isAr ? "القرار" : "Verdict",
      isAr ? "مستوى الثقة" : "Confidence",
      isAr ? "حجم العينة" : "Sample Size",
      isAr ? "تاريخ القرار" : "Decision Date",
      isAr ? "المبررات" : "Rationale",
      isAr ? "التجربة التالية" : "Next Experiment"
    ]));
    lines.push(toCsvLine([
      str(latest.verdict),
      str(latest.confidence),
      num(latest.sample_size, locale),
      latest.created_at ? formatDate(latest.created_at, locale) : "",
      str(latest.rationale),
      str(latest.next_experiment)
    ]));
  } else {
    lines.push(toCsvLine([isAr ? "الحالة" : "Status", isAr ? "لا يوجد قرار مسجل بعد" : "No decision recorded yet"]));
  }
  lines.push("");

  // Section 3: Investor Readiness Scorecard
  const scored = decisions.find((d) => d.scorecard !== null && d.scorecard !== undefined) ?? null;
  if (scored?.scorecard) {
    const s = scored.scorecard;
    lines.push(toCsvLine([isAr ? "=== بطاقة الجاهزية الاستثمارية ===" : "=== INVESTOR READINESS SCORECARD ==="]));
    lines.push(toCsvLine([
      isAr ? "التقييم الإجمالي" : "Overall Score",
      isAr ? "ملاءمة القرار" : "Verdict Fit",
      isAr ? "تاريخ التقييم" : "Evaluation Date"
    ]));
    lines.push(toCsvLine([
      `${num(s.overall_1_10, locale)}/10`,
      str(s.verdict_fit),
      scored.created_at ? formatDate(scored.created_at, locale) : ""
    ]));
    lines.push("");
    lines.push(toCsvLine([isAr ? "المؤشر" : "Signal", isAr ? "الدرجة" : "Score", isAr ? "الملاحظات" : "Notes"]));
    for (const sig of s.signals ?? []) {
      lines.push(toCsvLine([sig.key, `${num(sig.score_1_10, locale)}/10`, str(sig.note)]));
    }
    if (s.top_gaps && s.top_gaps.length > 0) {
      lines.push("");
      lines.push(toCsvLine([isAr ? "أهم الفجوات" : "Top Gaps"]));
      for (const gap of s.top_gaps) {
        lines.push(toCsvLine(["• " + str(gap)]));
      }
    }
    lines.push("");
  }

  // Section 4: Key Assumptions
  lines.push(toCsvLine([isAr ? "=== الافتراضات الأساسية ===" : "=== KEY ASSUMPTIONS ==="]));
  lines.push(toCsvLine([
    "#",
    isAr ? "نص الافتراض" : "Assumption Statement",
    isAr ? "التصنيف" : "Category",
    isAr ? "مستوى المخاطرة" : "Risk Level",
    isAr ? "الحالة" : "Status",
    isAr ? "التعليل" : "Reasoning"
  ]));
  const assumptions = startup.assumptions ?? [];
  if (assumptions.length === 0) {
    lines.push(toCsvLine(["—", isAr ? "لا توجد افتراضات مسجلة" : "No assumptions recorded", "—", "—", "—", "—"]));
  } else {
    assumptions.forEach((a, i) => {
      lines.push(toCsvLine([
        i + 1,
        str(a.statement),
        str(a.category),
        str(a.risk_level),
        str(a.status),
        str(a.reasoning)
      ]));
    });
  }
  lines.push("");

  // Section 5: Evidence
  lines.push(toCsvLine([isAr ? "=== الأدلة والبيانات الميدانية ===" : "=== EMPIRICAL EVIDENCE MATRIX ==="]));
  lines.push(toCsvLine([
    "#",
    isAr ? "الادعاء / الدليل" : "Claim / Signal",
    isAr ? "قوة الدليل" : "Strength",
    isAr ? "نوع الدليل" : "Evidence Type",
    isAr ? "مصدر الدليل" : "Source Type",
    isAr ? "حجم العينة" : "Sample Size",
    isAr ? "حالة التوثيق" : "Grounding Status",
    isAr ? "رابط المصدر" : "Source URL"
  ]));
  const evidence = startup.evidence ?? [];
  if (evidence.length === 0) {
    lines.push(toCsvLine(["—", isAr ? "لا توجد أدلة مجمعة" : "No evidence collected", "—", "—", "—", "—", "—", "—"]));
  } else {
    evidence.forEach((e, i) => {
      lines.push(toCsvLine([
        i + 1,
        str(e.claim),
        str(e.strength),
        str(e.evidence_type),
        str(e.source_type),
        num(e.sample_size, locale),
        str(e.grounding_status),
        str(e.source_url)
      ]));
    });
  }
  lines.push("");

  // Section 6: Experiments
  lines.push(toCsvLine([isAr ? "=== تجارب التحقق ===" : "=== VALIDATION EXPERIMENTS ==="]));
  lines.push(toCsvLine([
    "#",
    isAr ? "عنوان التجربة" : "Experiment Title",
    isAr ? "النوع" : "Type",
    isAr ? "الحالة" : "Status",
    isAr ? "العينة المستهدفة" : "Target Sample",
    isAr ? "التكلفة التقديرية" : "Estimated Cost",
    isAr ? "مدة التنفيذ" : "Time To Run",
    isAr ? "معايير النجاح" : "Success Criteria"
  ]));
  const experiments = startup.experiments ?? [];
  if (experiments.length === 0) {
    lines.push(toCsvLine(["—", isAr ? "لا توجد تجارب مسجلة" : "No experiments recorded", "—", "—", "—", "—", "—", "—"]));
  } else {
    experiments.forEach((x, i) => {
      const targetSampleSize = designNumber(x.design, "target_sample_size");
      lines.push(toCsvLine([
        i + 1,
        str(designField(x.design, "title") || x.type || (isAr ? `تجربة ${i + 1}` : `Experiment ${i + 1}`)),
        str(x.type),
        str(x.status),
        targetSampleSize !== null ? formatNumber(targetSampleSize, locale) : "",
        str(designField(x.design, "estimated_cost")),
        str(designField(x.design, "time_to_run")),
        str(designField(x.design, "success_criteria"))
      ]));
    });
  }
  lines.push("");

  // Section 7: Audit Summary
  lines.push(toCsvLine([isAr ? "=== ملخص تدقيق الأدلة ومكافحة الهلوسة ===" : "=== ANTI-HALLUCINATION AUDIT SUMMARY ==="]));
  lines.push(toCsvLine([isAr ? "إجمالي الأدلة" : "Total Evidence", formatNumber(evidence.length, locale)]));
  lines.push(toCsvLine([isAr ? "الأدلة الموثقة" : "Grounded Evidence", formatNumber(evidence.filter((e) => isGroundedEvidence(e)).length, locale)]));
  lines.push(toCsvLine([isAr ? "الأدلة المعزولة" : "Quarantined Evidence", formatNumber(evidence.filter((e) => e.quarantined_at !== null && e.quarantined_at !== undefined).length, locale)]));
  lines.push(toCsvLine([isAr ? "تاريخ التصدير" : "Exported At", new Date().toISOString()]));

  return "\uFEFF" + lines.join("\n") + "\n";
}

/**
 * Publication-Grade HTML / Printable Document Generator:
 * Standalone, high-fidelity styled document with automatic print trigger and
 * clean A4 / Letter PDF styling.
 */
export function generateReportHtml(startup: StartupDetail, locale: AppLocale): string {
  const isAr = locale === "ar";
  const decisions = [...(startup.decisions ?? [])].sort(
    (a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime(),
  );
  const latest = decisions[0] ?? null;
  const scored = decisions.find((d) => d.scorecard !== null && d.scorecard !== undefined) ?? null;
  const assumptions = startup.assumptions ?? [];
  const evidence = startup.evidence ?? [];
  const experiments = startup.experiments ?? [];

  const groundedCount = evidence.filter((e) => isGroundedEvidence(e)).length;
  const quarantinedCount = evidence.filter((e) => e.quarantined_at !== null && e.quarantined_at !== undefined).length;

  const escapeHtml = (text: string | null | undefined) => {
    if (!text) return "";
    return String(text)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#039;");
  };

  /**
   * The URL of an external evidence source.
   *
   * The value is written by an agent or a founder, so it is untrusted input.
   * Only `http` and `https` are allowed: a `javascript:` or `data:` URL would
   * otherwise become an executable link inside a document that is served from
   * the platform's own origin. Everything else yields `null` and the link is
   * rendered as plain text.
   */
  const safeExternalUrl = (raw: string | null | undefined): string | null => {
    if (!raw) return null;
    try {
      const parsed = new URL(String(raw).trim());
      if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
      return parsed.toString();
    } catch {
      return null;
    }
  };

  /** The evidence rows with their link already validated. */
  const evidenceRows = evidence.map((e) => ({
    e,
    url: safeExternalUrl(e.source_url),
  }));

  const verdictColor = latest?.verdict === "go" ? "#16a34a" : latest?.verdict === "iterate" ? "#ca8a04" : latest?.verdict === "stop" ? "#dc2626" : "#2563eb";

  return `<!DOCTYPE html>
<html lang="${locale}" dir="${isAr ? "rtl" : "ltr"}">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(startup.name)} — ${isAr ? "تقرير التحقق التنفيذي" : "Executive Validation Report"}</title>
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body {
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
      background: #f8fafc;
      color: #0f172a;
      line-height: 1.5;
      padding: 24px;
    }
    .container { max-width: 900px; margin: 0 auto; background: #ffffff; padding: 40px; border-radius: 12px; box-shadow: 0 4px 20px rgba(0,0,0,0.06); }
    .toolbar {
      display: flex;
      align-items: center;
      justify-content: space-between;
      margin-bottom: 24px;
      padding-bottom: 16px;
      border-bottom: 1px solid #e2e8f0;
    }
    .btn {
      display: inline-flex;
      align-items: center;
      gap: 8px;
      padding: 10px 18px;
      border-radius: 8px;
      font-size: 13px;
      font-weight: 600;
      cursor: pointer;
      text-decoration: none;
      transition: all 0.15s ease;
    }
    .btn-primary { background: #2563eb; color: #ffffff; border: 1px solid #1d4ed8; }
    .btn-primary:hover { background: #1d4ed8; }
    .btn-secondary { background: #f1f5f9; color: #334155; border: 1px solid #cbd5e1; }
    .btn-secondary:hover { background: #e2e8f0; }
    .header { margin-bottom: 32px; padding-bottom: 24px; border-bottom: 2px solid #e2e8f0; }
    .header h1 { font-size: 28px; font-weight: 800; color: #0f172a; margin-bottom: 8px; }
    .header p { font-size: 14px; color: #475569; margin-bottom: 16px; }
    .meta-badges { display: flex; flex-wrap: wrap; gap: 8px; font-size: 12px; }
    .badge { padding: 4px 10px; border-radius: 9999px; background: #f1f5f9; border: 1px solid #e2e8f0; color: #475569; font-weight: 500; }
    .section { margin-bottom: 32px; break-inside: avoid; page-break-inside: avoid; }
    .section-title { font-size: 16px; font-weight: 700; color: #0f172a; margin-bottom: 12px; border-bottom: 1px solid #e2e8f0; padding-bottom: 6px; }
    .card { background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 10px; padding: 20px; margin-bottom: 16px; }
    .verdict-box { border-left: ${isAr ? "none" : `6px solid ${verdictColor}`}; border-right: ${isAr ? `6px solid ${verdictColor}` : "none"}; }
    .verdict-title { font-size: 24px; font-weight: 900; text-transform: uppercase; color: ${verdictColor}; margin-bottom: 6px; }
    table { width: 100%; border-collapse: collapse; margin-top: 10px; font-size: 13px; }
    th { background: #f1f5f9; text-align: ${isAr ? "right" : "left"}; padding: 10px 12px; font-weight: 600; color: #334155; border: 1px solid #e2e8f0; }
    td { padding: 10px 12px; border: 1px solid #e2e8f0; vertical-align: top; color: #1e293b; }
    tr:nth-child(even) td { background: #f8fafc; }
    .footer { margin-top: 40px; padding-top: 20px; border-top: 1px solid #e2e8f0; font-size: 12px; color: #64748b; display: flex; justify-content: space-between; flex-wrap: wrap; gap: 12px; }
    @media print {
      body { background: #ffffff !important; padding: 0 !important; }
      .container { box-shadow: none !important; border-radius: 0 !important; padding: 0 !important; max-width: 100% !important; }
      .no-print { display: none !important; }
      .section { break-inside: avoid-page !important; page-break-inside: avoid !important; }
      a { color: #0f172a !important; text-decoration: none !important; }
    }
  </style>
</head>
<body>
  <div class="container">
    <div class="toolbar no-print">
      <div style="font-weight: 700; color: #2563eb; font-size: 14px;">
        Validation Copilot — AI-OS
      </div>
      <div style="display: flex; gap: 10px;">
        <button class="btn btn-primary" onclick="window.print()">
          🖨️ ${isAr ? "طباعة / حفظ كـ PDF" : "Print / Save PDF"}
        </button>
        <button class="btn btn-secondary" onclick="window.close(); if(!window.closed) history.back();">
          ${isAr ? "إغلاق" : "Close"}
        </button>
      </div>
    </div>

    <div class="header">
      <h1>${escapeHtml(startup.name)}</h1>
      ${startup.one_liner ? `<p>${escapeHtml(startup.one_liner)}</p>` : ""}
      <div class="meta-badges">
        ${startup.domain ? `<span class="badge">${isAr ? "المجال: " : "Domain: "}${escapeHtml(startup.domain)}</span>` : ""}
        ${startup.stage ? `<span class="badge">${isAr ? "المرحلة: " : "Stage: "}${escapeHtml(startup.stage)}</span>` : ""}
        ${startup.created_at ? `<span class="badge">${isAr ? "الإنشاء: " : "Created: "}${formatDate(startup.created_at, locale)}</span>` : ""}
        <span class="badge" style="background: #ecfdf5; color: #059669; border-color: #a7f3d0;">✓ ${isAr ? "تدقيق موثق ضد الهلوسة" : "Verified Anti-Hallucination Audit"}</span>
      </div>
    </div>

    <!-- Section 1: Latest Decision Memo -->
    <div class="section">
      <div class="section-title">${isAr ? "مذكرة القرار التنفيذي" : "Executive Decision Memo"}</div>
      ${latest ? `
        <div class="card verdict-box">
          <div class="verdict-title">${escapeHtml(latest.verdict)}</div>
          <div style="display: flex; gap: 16px; font-size: 13px; color: #475569; margin-bottom: 12px;">
            ${latest.confidence ? `<span><strong>${isAr ? "مستوى الثقة: " : "Confidence: "}</strong>${escapeHtml(latest.confidence)}</span>` : ""}
            ${latest.sample_size ? `<span><strong>${isAr ? "العينة: " : "Sample Size: "}</strong>n=${num(latest.sample_size, locale)}</span>` : ""}
            ${latest.created_at ? `<span><strong>${isAr ? "التاريخ: " : "Date: "}</strong>${formatDate(latest.created_at, locale)}</span>` : ""}
          </div>
          ${latest.rationale ? `<div style="margin-bottom: 12px; font-size: 14px; color: #1e293b;"><strong>${isAr ? "السبب والمبررات: " : "Rationale: "}</strong><br/>${escapeHtml(latest.rationale)}</div>` : ""}
          ${latest.next_experiment ? `<div style="padding: 10px; background: #ffffff; border-radius: 6px; border: 1px solid #e2e8f0; font-size: 13px;"><strong>${isAr ? "التجربة التالية الموصى بها: " : "Next Experiment: "}</strong>${escapeHtml(latest.next_experiment)}</div>` : ""}
        </div>
      ` : `<p style="font-size: 13px; color: #64748b;">${isAr ? "لا يوجد قرار مسجل بعد." : "No decision recorded yet."}</p>`}
    </div>

    <!-- Section 2: Investor Readiness Scorecard -->
    ${scored?.scorecard ? `
      <div class="section">
        <div class="section-title">${isAr ? "بطاقة الجاهزية الاستثمارية" : "Investor Readiness Scorecard"}</div>
        <div class="card">
          <div style="display: flex; align-items: baseline; gap: 12px; margin-bottom: 12px;">
            <span style="font-size: 28px; font-weight: 800; color: #2563eb;">${num(scored.scorecard.overall_1_10, locale)}/10</span>
            <span class="badge" style="font-weight: 700; text-transform: uppercase;">${escapeHtml(scored.scorecard.verdict_fit)}</span>
            <span style="font-size: 12px; color: #64748b;">${formatDate(scored.created_at, locale)}</span>
          </div>
          <table>
            <thead>
              <tr>
                <th style="width: 30%;">${isAr ? "المؤشر الاستثماري" : "Investment Signal"}</th>
                <th style="width: 15%;">${isAr ? "التقييم" : "Score"}</th>
                <th>${isAr ? "الملاحظات" : "Notes"}</th>
              </tr>
            </thead>
            <tbody>
              ${(scored.scorecard.signals ?? []).map(sig => `
                <tr>
                  <td><strong>${escapeHtml(sig.key.replace(/_/g, " "))}</strong></td>
                  <td><strong>${num(sig.score_1_10, locale)}/10</strong></td>
                  <td>${escapeHtml(sig.note)}</td>
                </tr>
              `).join("")}
            </tbody>
          </table>
          ${(scored.scorecard.top_gaps ?? []).length > 0 ? `
            <div style="margin-top: 14px; padding: 12px; background: #fffbeb; border: 1px solid #fef3c7; border-radius: 8px;">
              <strong style="font-size: 12px; color: #92400e; text-transform: uppercase;">${isAr ? "أهم الفجوات ونقاط التطوير:" : "Top Gaps & Bottlenecks:"}</strong>
              <ul style="margin-top: 6px; padding-${isAr ? "right" : "left"}: 20px; font-size: 13px; color: #78350f;">
                ${scored.scorecard.top_gaps.map(g => `<li>${escapeHtml(g)}</li>`).join("")}
              </ul>
            </div>
          ` : ""}
        </div>
      </div>
    ` : ""}

    <!-- Section 3: Assumptions -->
    <div class="section">
      <div class="section-title">${isAr ? "الافتراضات الأساسية ومستويات المخاطرة" : "Key Assumptions & Risk Ranking"}</div>
      ${assumptions.length > 0 ? `
        <table>
          <thead>
            <tr>
              <th style="width: 5%;">#</th>
              <th>${isAr ? "الافتراض" : "Assumption Statement"}</th>
              <th style="width: 15%;">${isAr ? "التصنيف" : "Category"}</th>
              <th style="width: 15%;">${isAr ? "المخاطرة" : "Risk Level"}</th>
              <th style="width: 15%;">${isAr ? "الحالة" : "Status"}</th>
            </tr>
          </thead>
          <tbody>
            ${assumptions.map((a, i) => `
              <tr>
                <td>${i + 1}</td>
                <td>
                  <strong>${escapeHtml(a.statement)}</strong>
                  ${a.reasoning ? `<div style="font-size: 11px; color: #64748b; margin-top: 4px;">${escapeHtml(a.reasoning)}</div>` : ""}
                </td>
                <td style="text-transform: capitalize;">${escapeHtml(a.category)}</td>
                <td style="text-transform: capitalize; font-weight: 600;">${escapeHtml(a.risk_level)}</td>
                <td style="text-transform: capitalize;">${escapeHtml(a.status)}</td>
              </tr>
            `).join("")}
          </tbody>
        </table>
      ` : `<p style="font-size: 13px; color: #64748b;">${isAr ? "لا توجد افتراضات مسجلة." : "No assumptions recorded."}</p>`}
    </div>

    <!-- Section 4: Evidence -->
    <div class="section">
      <div class="section-title">${isAr ? "مصفوفة الأدلة الميدانية" : "Empirical Evidence Matrix"}</div>
      ${evidence.length > 0 ? `
        <table>
          <thead>
            <tr>
              <th style="width: 5%;">#</th>
              <th>${isAr ? "الادعاء / الدليل" : "Claim / Signal"}</th>
              <th style="width: 15%;">${isAr ? "قوة الالتزام" : "Strength"}</th>
              <th style="width: 15%;">${isAr ? "النوع والمصدر" : "Type / Source"}</th>
              <th style="width: 15%;">${isAr ? "التوثيق" : "Grounding"}</th>
            </tr>
          </thead>
          <tbody>
            ${evidenceRows.map(({ e, url }, i) => `
              <tr>
                <td>${i + 1}</td>
                <td>
                  ${escapeHtml(e.claim)}
                  ${url ? `<div style="margin-top: 4px;"><a href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer" style="font-size: 11px; color: #2563eb;">🔗 ${escapeHtml(url)}</a></div>` : (e.source_url ? `<div style="margin-top: 4px; font-size: 11px; color: #64748b;">${escapeHtml(String(e.source_url))}</div>` : "")}
                </td>
                <td style="font-weight: 600; text-transform: capitalize;">${escapeHtml(e.strength)}</td>
                <td>${escapeHtml(e.evidence_type)} ${e.source_type ? `(${escapeHtml(e.source_type)})` : ""}</td>
                <td>
                  ${e.grounding_status === "grounded" ? `<span style="color: #16a34a; font-weight: 600;">✓ ${isAr ? "موثق" : "Grounded"}</span>` : `<span style="color: #ca8a04;">${escapeHtml(e.grounding_status || (isAr ? "غير موثق" : "Unverified"))}</span>`}
                </td>
              </tr>
            `).join("")}
          </tbody>
        </table>
      ` : `<p style="font-size: 13px; color: #64748b;">${isAr ? "لا توجد أدلة مجمعة." : "No evidence collected."}</p>`}
    </div>

    <!-- Section 5: Experiments -->
    <div class="section">
      <div class="section-title">${isAr ? "تجارب التحقق المنفذة والمقترحة" : "Validation Experiments"}</div>
      ${experiments.length > 0 ? `
        <table>
          <thead>
            <tr>
              <th style="width: 5%;">#</th>
              <th>${isAr ? "التجربة" : "Experiment"}</th>
              <th style="width: 15%;">${isAr ? "النوع" : "Type"}</th>
              <th style="width: 15%;">${isAr ? "الحالة" : "Status"}</th>
              <th style="width: 25%;">${isAr ? "المعايير والتكلفة" : "Criteria & Cost"}</th>
            </tr>
          </thead>
          <tbody>
            ${experiments.map((x, i) => `
              <tr>
                <td>${i + 1}</td>
                <td>
                  <strong>${escapeHtml(String(designField(x.design, "title") || x.type || (isAr ? `تجربة ${i + 1}` : `Experiment ${i + 1}`)))}</strong>
                  ${designField(x.design, "description") ? `<div style="font-size: 12px; color: #64748b; margin-top: 2px;">${escapeHtml(String(designField(x.design, "description")))}</div>` : ""}
                </td>
                <td style="text-transform: capitalize;">${escapeHtml(x.type)}</td>
                <td style="text-transform: capitalize; font-weight: 600;">${escapeHtml(x.status)}</td>
                <td style="font-size: 12px;">
                  ${designNumber(x.design, "target_sample_size") !== null ? `<div>${isAr ? "العينة: " : "Sample: "}n≥${num(designNumber(x.design, "target_sample_size"), locale)}</div>` : ""}
                  ${designField(x.design, "estimated_cost") ? `<div>${isAr ? "التكلفة: " : "Cost: "}${escapeHtml(String(designField(x.design, "estimated_cost")))}</div>` : ""}
                  ${designField(x.design, "time_to_run") ? `<div>${isAr ? "المدة: " : "Duration: "}${escapeHtml(String(designField(x.design, "time_to_run")))}</div>` : ""}
                </td>
              </tr>
            `).join("")}
          </tbody>
        </table>
      ` : `<p style="font-size: 13px; color: #64748b;">${isAr ? "لا توجد تجارب مسجلة." : "No experiments recorded."}</p>`}
    </div>

    <!-- Footer -->
    <div class="footer">
      <div>
        <strong>${isAr ? "تدقيق الأدلة: " : "Grounding Audit: "}</strong>
        ${formatNumber(groundedCount, locale)} ${isAr ? "موثقة" : "grounded"} · 
        ${formatNumber(quarantinedCount, locale)} ${isAr ? "معزولة" : "quarantined"} · 
        ${formatNumber(evidence.length, locale)} ${isAr ? "إجمالي" : "total"}
      </div>
      <div>
        ${isAr ? "تم توليد التقرير: " : "Report Generated: "} ${new Date().toLocaleString(locale === "ar" ? "ar-EG" : "en-US")}
      </div>
    </div>
  </div>

  <script>
    if (window.location.search.includes('print=true') || window.location.search.includes('format=pdf')) {
      window.addEventListener('load', () => setTimeout(() => window.print(), 350));
    }
  </script>
</body>
</html>`;
}
