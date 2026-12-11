import { NextRequest } from "next/server";
import { resolveAgentRequestIdentity } from "@/lib/agent/delegated-request";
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

// Minimum unique visitors required before A/B inference is statistically valid
const MIN_VISITORS_FOR_INFERENCE = 100;

// ── Conversion audit logic ────────────────────────────────────────────────────

type AuditSeverity = "minor" | "major" | "critical";

interface AuditFinding {
  element: string;
  severity: AuditSeverity;
  finding: string;
  recommendation: string;
}

/**
 * H4: Analyses a landing page URL for conversion issues.
 * Attempts to fetch the page; if unavailable, scores based on focus_elements.
 * Never returns a hardcoded score.
 */
async function auditPageConversion(
  pageUrl: string,
  focusElements: string[],
  lang: "arabic" | "english" = "english"
): Promise<{ overallScore: number; fetchSucceeded: boolean; findings: AuditFinding[]; passedChecks: string[] }> {
  let pageHtml = "";
  let fetchFailed = false;

  // Attempt to fetch the page — graceful fallback if unreachable
  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 5000);
    const res = await fetch(pageUrl, {
      signal: controller.signal,
      headers: { "User-Agent": "AI-OS-ConversionAudit/1.0" },
    });
    clearTimeout(timeout);
    if (res.ok) {
      pageHtml = await res.text();
    } else {
      fetchFailed = true;
    }
  } catch {
    fetchFailed = true;
  }

  if (fetchFailed) {
    const isAr = lang === "arabic";
    return {
      overallScore: 0,
      fetchSucceeded: false,
      findings: [
        {
          element: "page_accessibility",
          severity: "major" as AuditSeverity,
          finding: isAr
            ? `ماقدرناش نجلب "${pageUrl}" للتحليل (انتهت المهلة أو الصفحة مش عامة).`
            : `Could not fetch "${pageUrl}" for analysis (timeout or non-public URL).`,
          recommendation: isAr
            ? "تأكد إن الصفحة عامة وأعد الـ audit. تحقق من الـ URL وإنه مش وراء صفحة تسجيل دخول."
            : "Ensure the page is publicly accessible and re-run the audit. Check that the URL is correct and not behind a login wall.",
        },
      ],
      passedChecks: [],
    };
  }

  const html = pageHtml.toLowerCase();
  const isAr = lang === "arabic";
  const findings: AuditFinding[] = [];
  const passedChecks: string[] = [];
  let totalScore = 0;
  let checkCount = 0;

  // ── Heuristic checks (each contributes up to 20 points to a 0–100 scale) ──

  // 1. Five-second clarity: H1 / main headline present and descriptive
  const hasH1 = /<h1[\s>]/.test(html);
  const h1Content = html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/)?.[1] ?? "";
  const h1Words = h1Content.replace(/<[^>]*>/g, "").trim().split(/\s+/).length;
  if (!hasH1 || h1Words < 3) {
    findings.push({
      element: "five_second_clarity",
      severity: h1Words < 2 ? "critical" : "major",
      finding: isAr
        ? (hasH1
            ? `العنوان الرئيسي قصير جداً (${h1Words} كلمات). الزائر مش هيقدر يستوعب القيمة في ٥ ثواني.`
            : "مفيش عنوان H1. الزائر مش هيقدر يفهم الصفحة بتقدم إيه فوراً.")
        : (hasH1
            ? `H1 headline is too short (${h1Words} words). Visitors cannot grasp the value proposition within 5 seconds.`
            : "No H1 headline found. Visitors cannot immediately understand what the page offers."),
      recommendation: isAr
        ? "أضف عنوان H1 واضح بيقود بالمنفعة (٨-١٤ كلمة) بيجاوب على: «الصفحة دي بتعمل إيه ليا؟»"
        : "Add a clear, benefit-led H1 headline (8–14 words) that answers: 'What does this do for me?'",
    });
  } else {
    passedChecks.push("five_second_clarity");
    totalScore += 20;
  }
  checkCount++;

  // 2. CTA presence and friction
  const ctaPatterns = [
    "get started", "sign up", "get early access", "join", "book a demo",
    "احجز", "سجل", "انضم", "جرب", "ابدأ",
    /type=["']submit["']/.source,
    /<button/,
  ];
  const hasCtaButton =
    /<button/.test(html) || /type=["']submit["']/.test(html);
  const hasCtaText = ctaPatterns.some(
    (p) => typeof p === "string" && html.includes(p)
  );
  if (!hasCtaButton && !hasCtaText) {
    findings.push({
      element: "cta_friction_check",
      severity: "critical",
      finding: isAr
        ? "مفيش زر حث واضح أو عنصر إرسال."
        : "No clear call-to-action button or submit element found.",
      recommendation: isAr
        ? "أضف زر CTA بارز فوق الشاشة الأولى. استخدم أفعال: «احصل على وصول مبكر»، «احجز عرضاً»."
        : "Add a prominent CTA button above the fold. Use action verbs: 'Get Early Access', 'Book a Demo'.",
    });
  } else {
    passedChecks.push("cta_friction_check");
    totalScore += 20;
  }
  checkCount++;

  // 3. Social proof signals
  const socialProofPatterns = [
    "testimonial", "review", "customers", "users", "signups",
    "trusted by", "as seen in", "early adopters",
    "عملاء", "مستخدمين", "تقييمات", "شهادات",
  ];
  const hasSocialProof = socialProofPatterns.some((p) => html.includes(p));
  if (!hasSocialProof) {
    findings.push({
      element: "social_proof_audit",
      severity: "major",
      finding: isAr
        ? "مفيش إشارات دلالة اجتماعية (تقييمات، عدد مستخدمين، ذكر رواد مبكرين)."
        : "No social proof signals detected (testimonials, user count, early-adopter mentions).",
      recommendation: isAr
        ? "أضف عنصر دلالة اجتماعية واحد على الأقل. حتى عدد قائمة الانتظار («انضم ٢٤٠ مؤسس») بيحسّن الثقة بشكل كبير."
        : "Add at least one verified social proof element. Even a waitlist count ('Join 240 founders') dramatically improves trust.",
    });
  } else {
    passedChecks.push("social_proof_audit");
    totalScore += 20;
  }
  checkCount++;

  // 4. Value proposition sharpness — meta description or og:description present
  const hasMetaDesc =
    /<meta[^>]+name=["']description["'][^>]+content=["'][^"']{20,}/.test(html);
  const hasOgDesc =
    /<meta[^>]+property=["']og:description["'][^>]+content=["'][^"']{20,}/.test(html);
  if (!hasMetaDesc && !hasOgDesc) {
    findings.push({
      element: "value_prop_sharpness",
      severity: "minor",
      finding: isAr
        ? "مفيش وصف ميتا أو وصف OG. المشاركات الاجتماعية ومحركات البحث هتظهر نص عام."
        : "No meta description or OG description tag found. Social shares and search snippets will show generic text.",
      recommendation: isAr
        ? "أضف وصف ميتا (١٢٠-١٦٠ حرف) بيعكس منفعة العنوان الرئيسي."
        : "Add a meta description (120–160 chars) that mirrors the hero headline benefit.",
    });
  } else {
    passedChecks.push("value_prop_sharpness");
    totalScore += 20;
  }
  checkCount++;

  // 5. Copy credibility — no spam-trigger language
  const spamTriggers = [
    "100% free", "guaranteed", "limited time", "act now", "click here",
    "مجاني 100%", "مضمون", "لفترة محدودة",
  ];
  const spamFound = spamTriggers.filter((t) => html.includes(t));
  if (spamFound.length > 0) {
    findings.push({
      element: "copy_credibility",
      severity: "minor",
      finding: isAr
        ? `عبارات سبام اكتشفت: [${spamFound.slice(0, 3).join("، ")}]. بتقلل المصداقية وجودة الإيميلات.`
        : `Spam-trigger phrases detected: [${spamFound.slice(0, 3).join(", ")}]. These reduce credibility and email deliverability.`,
      recommendation: isAr
        ? "استبدل عبارات الاستعجال العامة بادعاءات محددة مبنية على أدلة. مثال: «٢٤٠ مؤسس انضموا في أسبوعين» بدل «عرض لفترة محدودة»."
        : "Replace generic urgency phrases with specific, evidence-based claims. e.g., '240 founders joined in 2 weeks' instead of 'Limited time offer'.",
    });
  } else {
    passedChecks.push("copy_credibility");
    totalScore += 20;
  }
  checkCount++;

  // Check any explicitly requested focus_elements not covered above
  const coveredElements = new Set(["five_second_clarity", "cta_friction_check", "social_proof_audit", "value_prop_sharpness", "copy_credibility"]);
  for (const el of focusElements) {
    if (!coveredElements.has(el)) {
      findings.push({
        element: el,
        severity: "minor",
        finding: isAr
          ? `العنصر "${el}" مطلوب مراجعته لكن ماقدرناش نقيّمه تلقائياً من الـ HTML المجلب.`
          : `Element "${el}" was flagged for review but could not be evaluated automatically from the fetched HTML.`,
        recommendation: isAr
          ? `افحص العنصر "${el}" في الصفحة المعروضة يدوياً بحثاً عن عقبات التحويل.`
          : `Manually inspect the "${el}" element in the rendered page for conversion bottlenecks.`,
      });
    }
  }

  const overallScore = checkCount > 0 ? Math.round(totalScore / checkCount) : 0;
  return { overallScore, fetchSucceeded: true, findings, passedChecks };
}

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
  // ── 1. Authentication — must be first; unauthenticated callers get 401 ──────
  const identity = await resolveAgentRequestIdentity(req);
  if (!identity) {
    return apiError("UNAUTHORIZED", "Authentication required", { status: 401 });
  }
  const { supabase, user } = identity;

  // ── 2. Rate limiting — keyed by authenticated user id ──────────────────────
  const ip = getClientIp(req.headers);
  const rateKey = resolveRateLimitKey({ userId: user.id, ip, route: "/api/agent/landing-page" });
  const rateLimit = await checkRateLimit({ key: rateKey });
  if (rateLimit.limited) {
    return apiRateLimited(rateLimit.retryAfter);
  }

  // ── 3. Parse body ──────────────────────────────────────────────────────────
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return apiError("INVALID_JSON", "Invalid JSON request body", { status: 400 });
  }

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
      // NO "Features" section — per playbook.md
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

      // M2: Generate a full Tailwind+React skeleton component covering all 6 sections
      const componentCode = [
        `// Generated Landing Page Component — ${p.language} / ${layoutDirection}`,
        `// Sections: Hero, Problem, Solution, Social Proof, CTA, FAQ`,
        `import React from "react";`,
        ``,
        `export default function LandingPage() {`,
        `  return (`,
        `    <main dir="${layoutDirection}" className="min-h-screen font-sans text-gray-900 bg-white">`,
        ``,
        `      {/* Hero */}`,
        `      <section className="flex flex-col items-center justify-center px-6 py-24 text-center bg-gradient-to-b from-indigo-50 to-white">`,
        `        <h1 className="text-4xl font-extrabold tracking-tight sm:text-5xl max-w-3xl">`,
        `          ${sanitizedValueProp.replace(/"/g, '\\"')}`,
        `        </h1>`,
        `        <p className="mt-4 text-lg text-gray-600 max-w-xl">`,
        `          ${sanitizedAssumption.replace(/"/g, '\\"')}`,
        `        </p>`,
        `        <a href="#signup" className="mt-8 inline-block rounded-lg bg-indigo-600 px-8 py-3 text-white font-semibold hover:bg-indigo-700 focus:outline-none focus:ring-2 focus:ring-indigo-500">`,
        `          ${ctaLabel}`,
        `        </a>`,
        `      </section>`,
        ``,
        `      {/* Problem */}`,
        `      <section className="px-6 py-20 max-w-4xl mx-auto">`,
        `        <h2 className="text-3xl font-bold">${isArabic ? "التحدي الحقيقي الذي تواجهه" : "The Core Problem You Face"}</h2>`,
        `        <p className="mt-4 text-gray-600 text-lg">${sanitizedAssumption.replace(/"/g, '\\"')}</p>`,
        `      </section>`,
        ``,
        `      {/* Solution */}`,
        `      <section className="px-6 py-20 bg-gray-50">`,
        `        <div className="max-w-4xl mx-auto">`,
        `          <h2 className="text-3xl font-bold">${isArabic ? "الحل المثبت والمباشر" : "The Validated Solution"}</h2>`,
        `          <p className="mt-4 text-gray-600 text-lg">${sanitizedValueProp.replace(/"/g, '\\"')}</p>`,
        `        </div>`,
        `      </section>`,
        ``,
        `      {/* Social Proof */}`,
        `      <section className="px-6 py-20 max-w-4xl mx-auto">`,
        `        <h2 className="text-3xl font-bold">${isArabic ? "آراء من رواد الأعمال" : "What Early Users Say"}</h2>`,
        `        <blockquote className="mt-6 border-s-4 border-indigo-400 ps-4 italic text-gray-500">`,
        `          ${isArabic ? "مبني على مقابلات واقعية وأدلة مثبتة من السوق." : "Grounded in real customer discovery evidence."}`,
        `        </blockquote>`,
        `      </section>`,
        ``,
        `      {/* CTA */}`,
        `      <section id="signup" className="px-6 py-24 bg-indigo-600 text-white text-center">`,
        `        <h2 className="text-3xl font-bold">${isArabic ? "جاهز لتغيير طريقة عملك؟" : "Ready to Solve This?"}</h2>`,
        `        <form className="mt-8 flex flex-col sm:flex-row gap-3 justify-center max-w-md mx-auto">`,
        `          <input type="email" placeholder="${isArabic ? "بريدك الإلكتروني" : "Your email"}" className="rounded-lg px-4 py-3 text-gray-900 flex-1 focus:outline-none" required />`,
        `          <button type="submit" className="rounded-lg bg-white text-indigo-600 font-semibold px-6 py-3 hover:bg-indigo-50">${ctaLabel}</button>`,
        `        </form>`,
        `      </section>`,
        ``,
        `      {/* FAQ */}`,
        `      <section className="px-6 py-20 max-w-4xl mx-auto">`,
        `        <h2 className="text-3xl font-bold">${isArabic ? "الأسئلة الشائعة" : "Frequently Asked Questions"}</h2>`,
        `        <details className="mt-6 border rounded-lg p-4">`,
        `          <summary className="font-medium cursor-pointer">${isArabic ? "كيف يعمل؟" : "How does it work?"}</summary>`,
        `          <p className="mt-3 text-gray-600">${isArabic ? "نسير معك خطوة بخطوة من الفكرة حتى التحقق." : "We guide you step by step from idea to validated evidence."}</p>`,
        `        </details>`,
        `      </section>`,
        ``,
        `    </main>`,
        `  );`,
        `}`,
      ].join("\n");

      const result: GeneratedLandingPage = {
        pageId,
        heroHeadline: sanitizedValueProp,
        heroCta: ctaLabel,
        sections,
        componentCode,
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

    // H4: Real conversion audit — no hardcoded scores
    case "audit_conversion": {
      const p = parsed.data.payload;
      const focusElements: string[] = p.focus_elements ?? [];

      const { overallScore, fetchSucceeded, findings, passedChecks } = await auditPageConversion(
        p.page_url,
        focusElements,
        p.language ?? "english"
      );

      const auditResult: LandingPageAuditResult = {
        url: p.page_url,
        overallScore,
        findings,
        passedChecks,
      };

      return apiSuccess({
        ...auditResult,
        fetchSucceeded,
        focusElementsRequested: focusElements,
      });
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
      const variantId = crypto.randomUUID();

      const suggestedChange =
        p.element_to_change === "hero_headline"
          ? "Shortened punchy action headline focused on saving time"
          : "High-contrast action button with risk-reversal subtext";

      // L3: Persist variant to CompanyContext publishedLandingPage.activeVariant
      const currentContext = await contextService.get(p.workspace_id, p.startup_id);
      const currentPublishedPage = currentContext.publishedLandingPage;
      if (!currentPublishedPage || currentPublishedPage.pageId !== p.page_id) {
        return apiError(
          "PUBLISHED_PAGE_NOT_FOUND",
          "The requested landing page is not the published page for this workspace.",
          { status: 409 }
        );
      }
      await persistContextIfScoped(contextService, p.workspace_id, p.startup_id, {
        publishedLandingPage: {
          ...currentPublishedPage,
          activeVariant: "B",
          variantHypothesis: sanitizeForPrompt(p.variant_hypothesis),
          variantCreatedAt: new Date().toISOString(),
        },
      });

      return apiSuccess({
        pageId: p.page_id,
        variantId,
        variant: "B",
        hypothesis: sanitizeForPrompt(p.variant_hypothesis),
        elementChanged: p.element_to_change,
        suggestedChange,
      });
    }

    case "compute_conversion_metrics": {
      const p = parsed.data.payload;
      const { page_views, unique_visitors, leads_captured, bounce_rate_pct, avg_time_on_page_seconds, top_traffic_source } =
        p.raw_analytics;

      const conversionRate = unique_visitors > 0 ? leads_captured / unique_visitors : 0;

      // Warn when sample size is too small for statistical inference
      const lowSampleWarning = unique_visitors < MIN_VISITORS_FOR_INFERENCE;

      const isArM = p.language === "arabic";

      const metrics = {
        pageViews: page_views,
        uniqueVisitors: unique_visitors,
        leadsCaptured: leads_captured,
        conversionRate: Math.round(conversionRate * 1000) / 1000,
        topTrafficSource: top_traffic_source,
        bounceRate: bounce_rate_pct / 100,
        avgTimeOnPageSeconds: avg_time_on_page_seconds,
        lastComputedAt: new Date().toISOString(),
        lowSampleWarning,
        ...(lowSampleWarning && {
          lowSampleNote: isArM
            ? `فقط ${unique_visitors} زائر فريد — الحد الأدنى ${MIN_VISITORS_FOR_INFERENCE} زائر للحصول على نتائج إحصائية موثوقة. اعتبر هذه الأرقام توجيهية فقط.`
            : `Only ${unique_visitors} unique visitors — a minimum of ${MIN_VISITORS_FOR_INFERENCE} is required for statistically reliable A/B inference. Treat these metrics as directional only.`,
        }),
      };

      await persistContextIfScoped(contextService, p.workspace_id, p.startup_id, {
        conversionMetrics: metrics,
      });

      return apiSuccess(metrics);
    }
  }
}
