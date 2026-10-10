// ─────────────────────────────────────────────────────────────────────────────
// Shared CSV builders for founder-report export (spec §3).
// Extracted verbatim from app/api/reports/[startupId]/export/route.ts
// (resolveLocale, formatNumber, formatDate, str, num, cell, buildRows).
// Route is a thin wrapper; Task 8 imports these for the portfolio route.
// ─────────────────────────────────────────────────────────────────────────────
import type { NextRequest } from "next/server";
import { isGroundedEvidence } from "@/lib/skills-helpers";
import type { InvestorScorecard } from "@/lib/types";

export type AppLocale = "ar" | "en";

export const FILENAME_PREFIX = "report-";

export interface DecisionRow {
  id: string;
  verdict: string;
  confidence: string;
  rationale: string | null;
  next_experiment: string | null;
  sample_size?: number | null;
  scorecard?: InvestorScorecard | null;
  created_at: string;
}

export interface StartupDetail {
  id: string;
  name: string;
  domain: string | null;
  stage: string;
  created_at: string;
  decisions?: DecisionRow[] | null;
  assumptions?: {
    id: string;
    statement: string;
    category: string | null;
    risk_level: string | null;
    status: string | null;
    reasoning: string | null;
  }[] | null;
  evidence?: {
    id: string;
    assumption_id: string | null;
    evidence_type: string | null;
    source_type: string | null;
    source_url: string | null;
    claim: string;
    strength: string | null;
    sample_size?: number | null;
    collected_at: string | null;
    grounding_status?: string | null;
    quarantined_at?: string | null;
  }[] | null;
  experiments?: {
    id: string;
    type: string | null;
    status: string | null;
    design: unknown;
    created_at: string | null;
  }[] | null;
}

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
  return new Date(iso).toLocaleDateString(locale === "ar" ? "ar-EG-u-nu-latn" : "en-US");
}

export function str(v: unknown): string {
  return v === null || v === undefined ? "" : String(v);
}

export function num(v: unknown, locale: AppLocale): string {
  return typeof v === "number" && Number.isFinite(v) ? formatNumber(v, locale) : "";
}

export function cell(v: unknown, locale: AppLocale): string {
  if (v === null || v === undefined) return "";
  if (typeof v === "number") return num(v, locale);
  if (typeof v === "object") return JSON.stringify(v);
  return String(v);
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
