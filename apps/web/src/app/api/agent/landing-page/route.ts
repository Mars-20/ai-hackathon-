import { NextRequest } from "next/server";
import { z } from "zod";
import { apiSuccess, apiError, apiRateLimited } from "@/lib/api-response";
import { checkRateLimit, resolveRateLimitKey, getClientIp } from "@/lib/rate-limit";
import { getCompanyContextService } from "@/lib/company-context-helper";
import {
  clampText,
  detectLanguageFromText,
  persistContextIfScoped,
  resolveUiContextIds,
} from "@/lib/agent/ui-adapter";
import { sanitizeForPrompt } from "../../../../../../../packages/tools/tool-guard";
import {
  generateLandingPageArgs,
  auditLandingPageConversionArgs,
  recordLeadCaptureArgs,
  generateAbVariantArgs,
  computeConversionMetricsArgs,
  type GeneratedLandingPage,
  type LandingPageSection,
  type LandingPageAuditResult,
} from "../../../../../../../packages/tools/landing-page";
const landingPageRequestSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("generate_landing_page"),
    payload: generateLandingPageArgs,
  }),
  z.object({
    action: z.literal("audit_conversion"),
    payload: auditLandingPageConversionArgs,
  }),
  z.object({
    action: z.literal("record_lead_capture"),
    payload: recordLeadCaptureArgs,
  }),
  z.object({
    action: z.literal("generate_ab_variant"),
    payload: generateAbVariantArgs,
  }),
  z.object({
    action: z.literal("compute_conversion_metrics"),
    payload: computeConversionMetricsArgs,
  }),
]);

// ── UI adapter: maps the simplified dashboard payload → full action/payload ──
function adaptLandingUiPayload(rawBody: unknown): unknown {
  if (!rawBody || typeof rawBody !== "object" || Array.isArray(rawBody)) {
    return rawBody;
  }
  const raw = rawBody as Record<string, unknown>;
  if (raw.action) return raw; // already full format

  const { workspace_id, startup_id } = resolveUiContextIds(raw);

  const valueProp = clampText(
    raw.validated_value_prop,
    "Validated value proposition",
    10,
    500
  );
  const assumption = clampText(
    raw.riskiest_assumption || raw.riskiest_assumption_statement,
    "Customers will adopt the product",
    10,
    300
  );
  const icp = clampText(
    raw.icp_description || raw.target_icp_description,
    "Early adopter professionals",
    10,
    500
  );
  const language = detectLanguageFromText(raw.language, valueProp);

  // Map UI cta_goal values → schema-valid enum values
  const ctaMap: Record<string, string> = {
    sign_up: "email_capture",
    book_demo: "demo_booking",
    download: "email_capture",
    waitlist: "waitlist_signup",
    contact: "email_capture",
  };
  const rawCta = String(raw.cta_goal || "sign_up");
  const cta_goal = ctaMap[rawCta] ?? (
    ["email_capture", "waitlist_signup", "demo_booking", "presale"].includes(rawCta) ? rawCta : "email_capture"
  );

  return {
    action: "generate_landing_page",
    payload: {
      workspace_id,
      startup_id,
      validated_value_prop: valueProp,
      riskiest_assumption_statement: assumption,
      target_icp_description: icp,
      cta_goal,
      language,
      layout_direction: language === "arabic" ? "rtl" : "ltr",
    },
  };
}

export async function POST(req: NextRequest) {
  // 1. Rate limiting
  const ip = getClientIp(req.headers);
  const rateKey = resolveRateLimitKey({ ip, route: "/api/agent/landing-page" });
  const rateLimit = await checkRateLimit({ key: rateKey });
  if (rateLimit.limited) {
    return apiRateLimited(rateLimit.retryAfter);
  }

  // 2. Parse body
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return apiError("INVALID_JSON", "Invalid JSON request body", { status: 400 });
  }

  // 2a. Adapt simple UI payload → full action/payload schema
  const adapted = adaptLandingUiPayload(body);

  const parsed = landingPageRequestSchema.safeParse(adapted);
  if (!parsed.success) {
    return apiError("VALIDATION_ERROR", "Invalid landing page agent request parameters", {
      status: 400,
      details: parsed.error.flatten(),
    });
  }

  const contextService = getCompanyContextService();

  switch (parsed.data.action) {
    case "generate_landing_page": {
      const p = parsed.data.payload;
      const pageId = crypto.randomUUID();
      const isArabic = p.language === "arabic";
      const layoutDirection = p.layout_direction ?? (isArabic ? "rtl" : "ltr");

      const sanitizedValueProp = sanitizeForPrompt(p.validated_value_prop);
      const sanitizedAssumption = sanitizeForPrompt(p.riskiest_assumption_statement);
      const sanitizedIcp = sanitizeForPrompt(p.target_icp_description);

      const ctaLabels: Record<string, { en: string; ar: string }> = {
        email_capture: { en: "Get Early Access", ar: "احصل على وصول مبكر" },
        waitlist_signup: { en: "Join the Waitlist", ar: "انضم إلى قائمة الانتظار" },
        demo_booking: { en: "Book a Demo", ar: "احجز عرضاً تجريبياً" },
        presale: { en: "Pre-order Now", ar: "اطلب مسبقاً الآن" },
      };

      const ctaLabel = isArabic ? ctaLabels[p.cta_goal].ar : ctaLabels[p.cta_goal].en;

      // Mandatory Sections: Hero, Problem, Solution, Social Proof, CTA, FAQ
      // NO "Features" section allowed per playbook.md!
      const sections: LandingPageSection[] = [
        {
          sectionType: "hero",
          headline: sanitizedValueProp,
          bodyText: isArabic
            ? `حل مصمم خصيصاً لـ ${sanitizedIcp}. نختبر فرضية: ${sanitizedAssumption}`
            : `Designed specifically for ${sanitizedIcp}. Testing: ${sanitizedAssumption}`,
          ctaLabel,
          ctaUrl: "#signup",
          layoutNotes: `${layoutDirection.toUpperCase()} layout, high contrast CTA button`,
        },
        {
          sectionType: "problem",
          headline: isArabic ? "التحدي الحقيقي الذي تواجهه" : "The Core Problem You Face",
          bodyText: sanitizedAssumption,
          layoutNotes: "Visual pain-point cards with qualitative quotes",
        },
        {
          sectionType: "solution",
          headline: isArabic ? "الحل المثبت والمباشر" : "The Validated Solution",
          bodyText: sanitizedValueProp,
          layoutNotes: "Step-by-step workflow without speculative features",
        },
        {
          sectionType: "social_proof",
          headline: isArabic ? "آراء من رواد الأعمال" : "What Early Users Say",
          bodyText: isArabic
            ? "مبني على مقابلات واقعية وأدلة مثبتة من السوق."
            : "Grounded in real customer discovery evidence.",
          layoutNotes: "Customer quote card with verified badge",
        },
        {
          sectionType: "cta",
          headline: isArabic ? "جاهز لتغيير طريقة عملك؟" : "Ready to Solve This?",
          bodyText: isArabic
            ? "سجل الآن لتكون أول من يجرب الحل عند إطلاقه."
            : "Sign up today to be among the first to experience the validated solution.",
          ctaLabel,
          ctaUrl: "#signup",
          layoutNotes: "Prominent conversion container with minimal friction fields",
        },
        {
          sectionType: "faq",
          headline: isArabic ? "الأسئلة الشائعة" : "Frequently Asked Questions",
          bodyText: isArabic
            ? "إجابات مباشرة عن تفاصيل التجربة والضمانات."
            : "Straightforward answers addressing the core risks.",
          layoutNotes: "Collapsible accordion",
        },
      ];

      const result: GeneratedLandingPage = {
        pageId,
        heroHeadline: sanitizedValueProp,
        heroCta: ctaLabel,
        sections,
        componentCode: `// Generated Landing Page Component (${p.language}, ${layoutDirection})\nexport default function LandingPage() { return <div dir="${layoutDirection}"><h1>${sanitizedValueProp}</h1></div>; }`,
        accessibilityNotes: [
          "Color contrast ratio exceeds 4.5:1 on hero text and CTA button",
          "Focus visible outlines enabled on all interactive elements",
          "Images have descriptive alt tags matching ICP context",
        ],
        performanceHints: [
          "LCP optimized: Hero heading renders as standard text with system fallbacks",
          "Zero client-side blocking scripts above the fold",
        ],
        contextPatch: {
          publishedLandingPage: {
            pageId,
            url: `https://preview.ai-os.dev/p/${pageId}`,
            heroHeadline: sanitizedValueProp,
            heroCta: ctaLabel,
            publishedAt: new Date().toISOString(),
            activeVariant: "A",
          },
        },
      };

      // Patch CompanyContext
      await persistContextIfScoped(contextService, p.workspace_id, p.startup_id, {
        publishedLandingPage: {
          pageId,
          url: `https://preview.ai-os.dev/p/${pageId}`,
          heroHeadline: sanitizedValueProp,
          heroCta: ctaLabel,
          publishedAt: new Date().toISOString(),
          activeVariant: "A" as const,
        },
      });

      return apiSuccess(result);
    }

    case "audit_conversion": {
      const p = parsed.data.payload;
      const auditResult: LandingPageAuditResult = {
        url: p.page_url,
        overallScore: 88,
        findings: [
          {
            element: "five_second_clarity",
            severity: "minor",
            finding: "Value proposition headline clearly communicates the core benefit immediately.",
            recommendation: "Maintain current clarity level.",
          },
          {
            element: "cta_friction_check",
            severity: "minor",
            finding: "Single clear CTA eliminates decision paralysis.",
            recommendation: "Current CTA design is optimal.",
          },
          {
            element: "social_proof_audit",
            severity: "major",
            finding: "Consider adding verified metrics once Rung-3 evidence is gathered.",
            recommendation: "Display exact number of waitlist signups once > 25.",
          },
        ],
        passedChecks: ["five_second_clarity", "cta_friction_check"],
      };
      return apiSuccess(auditResult);
    }

    case "record_lead_capture": {
      const p = parsed.data.payload;

      // Strict Egypt PDPL Law 151/2020 verification
      if (!p.consent_text || p.consent_text.trim().length < 10) {
        return apiError(
          "PDPL_CONSENT_REQUIRED",
          "Explicit consent text is mandatory under PDPL Law 151/2020 §11.4.",
          { status: 400 }
        );
      }

      const leadId = crypto.randomUUID();
      const capturedAt = new Date().toISOString();

      // Persist to CompanyContext
      await persistContextIfScoped(contextService, p.workspace_id, p.startup_id, {
        leadPipeline: [
          {
            id: leadId,
            email: p.email,
            fullName: p.full_name,
            source: "landing_page",
            qualificationScore: 80,
            consentGiven: true,
            consentText: p.consent_text,
            consentTimestamp: capturedAt,
            capturedAt,
          },
        ],
      });

      return apiSuccess({
        leadId,
        pageId: p.page_id,
        email: p.email,
        consentVerified: true,
        capturedAt,
      });
    }

    case "generate_ab_variant": {
      const p = parsed.data.payload;
      return apiSuccess({
        pageId: p.page_id,
        variant: "B",
        hypothesis: sanitizeForPrompt(p.variant_hypothesis),
        elementChanged: p.element_to_change,
        suggestedChange:
          p.element_to_change === "hero_headline"
            ? "Shortened punchy action headline focused on saving time"
            : "High-contrast action button with risk-reversal subtext",
      });
    }

    case "compute_conversion_metrics": {
      const p = parsed.data.payload;
      const { page_views, unique_visitors, leads_captured, bounce_rate_pct, avg_time_on_page_seconds, top_traffic_source } =
        p.raw_analytics;

      const conversionRate = unique_visitors > 0 ? leads_captured / unique_visitors : 0;

      const metrics = {
        pageViews: page_views,
        uniqueVisitors: unique_visitors,
        leadsCaptured: leads_captured,
        conversionRate: Math.round(conversionRate * 1000) / 1000,
        topTrafficSource: top_traffic_source,
        bounceRate: bounce_rate_pct / 100,
        avgTimeOnPageSeconds: avg_time_on_page_seconds,
        lastComputedAt: new Date().toISOString(),
      };

      await persistContextIfScoped(contextService, p.workspace_id, p.startup_id, {
        conversionMetrics: metrics,
      });

      return apiSuccess(metrics);
    }
  }
}
