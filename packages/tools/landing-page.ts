/**
 * Landing Page Agent — tool schemas.
 *
 * Key design rule: every page generation tool REQUIRES the validated ICP
 * and riskiest assumption as inputs. This prevents generating generic
 * landing pages disconnected from real validation data.
 *
 * DSH pattern: tools are model-facing contracts. Executors live in the
 * agent route (apps/web/src/app/api/agent/landing-page/).
 */

import { z } from "zod";

// ── Argument schemas ───────────────────────────────────────────────────────────

export const generateLandingPageArgs = z.object({
  workspace_id: z.string().uuid(),
  startup_id: z.string().uuid(),
  /**
   * The validated value proposition extracted from the decision memo.
   * Required: a landing page built on unvalidated assumptions is prohibited.
   */
  validated_value_prop: z.string().min(10).max(500),
  /**
   * The single riskiest assumption being tested by this page.
   * Becomes the Hero section focus.
   */
  riskiest_assumption_statement: z.string().min(10).max(300),
  target_icp_description: z.string().min(10).max(500),
  cta_goal: z.enum(["email_capture", "waitlist_signup", "demo_booking", "presale"]),
  language: z.enum(["arabic", "english", "bilingual"]),
  layout_direction: z.enum(["ltr", "rtl"]).default("ltr"),
  brand_color_hex: z.string().regex(/^#[0-9A-Fa-f]{6}$/).optional(),
});

export const auditLandingPageConversionArgs = z.object({
  workspace_id: z.string().uuid(),
  startup_id: z.string().uuid(),
  page_url: z.string().url(),
  focus_elements: z
    .array(
      z.enum([
        "five_second_clarity",
        "value_prop_sharpness",
        "social_proof_audit",
        "cta_friction_check",
        "copy_credibility",
        "rtl_layout_check",
        "accessibility_aa",
        "core_web_vitals",
      ])
    )
    .min(1)
    .optional(),
  /** Output language for audit findings text. */
  language: z.enum(["arabic", "english"]).optional(),
});

export const recordLeadCaptureArgs = z.object({
  workspace_id: z.string().uuid(),
  startup_id: z.string().uuid(),
  page_id: z.string().uuid(),
  email: z.string().email(),
  full_name: z.string().max(200).optional(),
  /**
   * Egypt PDPL 151/2020 §11.4: consent text must be exact,
   * never implied. The model must pass the actual checkbox label text.
   */
  consent_text: z.string().min(10).max(500),
});

export const generateAbVariantArgs = z.object({
  workspace_id: z.string().uuid(),
  startup_id: z.string().uuid(),
  page_id: z.string().uuid(),
  /**
   * The specific assumption this variant tests (must differ from the control).
   */
  variant_hypothesis: z.string().min(10).max(300),
  element_to_change: z.enum(["hero_headline", "cta_text", "hero_image", "value_prop_bullets", "social_proof"]),
});

export const computeConversionMetricsArgs = z.object({
  workspace_id: z.string().uuid(),
  startup_id: z.string().uuid(),
  page_id: z.string().uuid(),
  raw_analytics: z.object({
    page_views: z.number().int().min(0),
    unique_visitors: z.number().int().min(0),
    leads_captured: z.number().int().min(0),
    bounce_rate_pct: z.number().min(0).max(100),
    avg_time_on_page_seconds: z.number().min(0),
    top_traffic_source: z.string(),
  }),
  /** Output language for warning notes. */
  language: z.enum(["arabic", "english"]).optional(),
});

export const publishLandingPageArgs = z.object({
  workspace_id: z.string().uuid(),
  startup_id: z.string().uuid(),
  page_id: z.string().uuid(),
});

// ── Result shapes ─────────────────────────────────────────────────────────────

export interface LandingPageSection {
  sectionType:
    | "hero"
    | "problem"
    | "solution"
    | "social_proof"
    | "cta"
    | "faq";
  headline: string;
  bodyText: string;
  ctaLabel?: string;
  ctaUrl?: string;
  layoutNotes: string; // RTL/LTR, responsive hints
}

export interface GeneratedLandingPage {
  pageId: string;
  heroHeadline: string;
  heroCta: string;
  ctaGoal: "email_capture" | "waitlist_signup" | "demo_booking" | "presale";
  sections: LandingPageSection[];
  /** Ready-to-use Tailwind + React component code */
  componentCode: string;
  /** Accessibility notes (WCAG 2.2 AA) */
  accessibilityNotes: string[];
  /** Perf hints targeting Core Web Vitals */
  performanceHints: string[];
  contextPatch: {
    publishedLandingPage: object;
  };
}

export interface LandingPageAuditResult {
  url: string;
  overallScore: number; // 0–100
  findings: Array<{
    element: string;
    severity: "critical" | "major" | "minor";
    finding: string;
    recommendation: string;
  }>;
  passedChecks: string[];
}

export interface AbVariantResult {
  variantId: string;
  controlPageId: string;
  hypothesis: string;
  elementChanged: string;
  variantComponentCode: string;
  successMetric: string;
  minimumSampleSizeForSignificance: number;
}

export interface ConversionMetricsResult {
  pageId: string;
  conversionRate: number; // 0.0–1.0
  qualityScore: number; // 0–100; penalizes low time-on-page
  interpretation: string;
  recommendation: string;
  contextPatch: {
    conversionMetrics: object;
  };
}

// ── Tool registry export ──────────────────────────────────────────────────────

export const LANDING_PAGE_TOOL_SCHEMAS = {
  generate_landing_page: generateLandingPageArgs,
  audit_landing_page_conversion: auditLandingPageConversionArgs,
  record_lead_capture: recordLeadCaptureArgs,
  generate_ab_variant: generateAbVariantArgs,
  compute_conversion_metrics: computeConversionMetricsArgs,
} as const;

export type LandingPageToolName = keyof typeof LANDING_PAGE_TOOL_SCHEMAS;
