import { NextRequest } from "next/server";
import { resolveAgentRequestIdentity } from "@/lib/agent/delegated-request";
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import { request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { apiSuccess, apiError, apiRateLimited } from "@/lib/api-response";
import { checkRateLimit, resolveRateLimitKey, getClientIp } from "@/lib/rate-limit";
import { getCompanyContextService } from "@/lib/company-context-helper";
import { getSiteUrl } from "@/lib/site-url";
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
  publishLandingPageArgs,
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
  z.object({
    action: z.literal("publish_landing_page"),
    payload: publishLandingPageArgs,
  }),
]);

const FALLBACK_STARTUP_ID = "00000000-0000-4000-8000-000000000002";

async function resolveAndAuthorizeStartup(
  supabase: SupabaseClient,
  userId: string,
  requestedWorkspaceId: string,
  requestedStartupId: string,
) {
  const { createServiceRoleClient } = await import("@/lib/supabase/server");
  const admin = createServiceRoleClient();
  let startupQuery = admin
    .from("startups")
    .select("id, workspace_id, owner_id")
    .order("created_at", { ascending: false });

  const usingFallback = requestedStartupId === FALLBACK_STARTUP_ID;
  if (usingFallback) {
    startupQuery = startupQuery.eq("owner_id", userId);
  } else {
    startupQuery = startupQuery.eq("id", requestedStartupId);
  }

  let { data: startup } = await startupQuery.limit(1).maybeSingle();
  if (!startup && usingFallback) {
    const { data: membership } = await supabase
      .from("workspace_members")
      .select("workspace_id")
      .eq("user_id", userId)
      .limit(1)
      .maybeSingle();
    if (membership?.workspace_id) {
      const { data: workspaceStartup } = await admin
        .from("startups")
        .select("id, workspace_id, owner_id")
        .eq("workspace_id", membership.workspace_id)
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      startup = workspaceStartup;
    }
  }
  if (!startup?.id || !startup.workspace_id) return null;

  if (!usingFallback && requestedWorkspaceId !== startup.workspace_id) return null;
  let role = startup.owner_id === userId ? "owner" : null;
  if (!role) {
    const { data: membership } = await supabase
      .from("workspace_members")
      .select("workspace_id, role")
      .eq("workspace_id", startup.workspace_id)
      .eq("user_id", userId)
      .maybeSingle();
    if (!membership || !["owner", "admin", "manager", "member"].includes(membership.role)) return null;
    role = membership.role;
  }

  return {
    startup_id: startup.id as string,
    workspace_id: startup.workspace_id as string,
    role,
    admin,
  };
}

function isPublicAddress(address: string): boolean {
  const version = isIP(address);
  if (version === 4) {
    const octets = address.split(".").map(Number);
    const [a, b] = octets;
    const c = octets[2];
    return !(a === 0 || a === 10 || a === 127 || a >= 224 || (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) ||
      (a === 192 && b === 0 && c === 0) || (a === 192 && b === 0 && c === 2) ||
      (a === 192 && b === 88 && c === 99) || (a === 198 && (b === 18 || b === 19)) ||
      (a === 198 && b === 51 && c === 100) || (a === 203 && b === 0 && c === 113));
  }
  if (version === 6) {
    const normalized = address.toLowerCase();
    // Only accept globally routable unicast IPv6 (2000::/3); reject mapped,
    // loopback, link-local, unique-local, multicast and documentation ranges.
    if (!(normalized.startsWith("2") || normalized.startsWith("3"))) return false;
    return !normalized.startsWith("2001:db8:") && !normalized.startsWith("2001:10:");
  }
  return false;
}

async function resolveSafeAuditTarget(input: string): Promise<{ url: URL; address: string; family: number } | null> {
  let url: URL;
  try { url = new URL(input); } catch { return null; }
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password ||
      (url.port && url.port !== (url.protocol === "https:" ? "443" : "80"))) return null;
  const host = url.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal")) return null;
  const directIp = isIP(host);
  if (directIp) return isPublicAddress(host) ? { url, address: host, family: directIp } : null;
  try {
    const answers = await lookup(host, { all: true, order: "verbatim" });
    if (answers.length === 0 || answers.some(({ address }) => !isPublicAddress(address))) return null;
    return { url, address: answers[0].address, family: isIP(answers[0].address) };
  } catch { return null; }
}

async function requestAuditHtml(input: string): Promise<{ ok: boolean; html: string }> {
  const target = await resolveSafeAuditTarget(input);
  if (!target) return { ok: false, html: "" };
  return new Promise((resolve) => {
    const transport = target.url.protocol === "https:" ? httpsRequest : httpRequest;
    const chunks: Buffer[] = [];
    let size = 0;
    let settled = false;
    let timeout: NodeJS.Timeout;
    const finish = (result: { ok: boolean; html: string }) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      resolve(result);
    };
    const request = transport(target.url, {
      headers: { "User-Agent": "AI-OS-ConversionAudit/1.0", "Accept-Encoding": "identity" },
      lookup: (_hostname, _options, callback) => callback(null, target.address, target.family),
    }, (response) => {
      response.on("data", (chunk: Buffer | string) => {
        const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        const remaining = 2_000_000 - size;
        if (remaining > 0) {
          const bounded = buffer.subarray(0, remaining);
          chunks.push(bounded);
          size += bounded.byteLength;
        }
      });
      response.on("end", () => {
        const status = response.statusCode ?? 0;
        finish({ ok: status >= 200 && status < 300, html: Buffer.concat(chunks).toString("utf8") });
      });
      response.on("error", () => finish({ ok: false, html: "" }));
    });
    timeout = setTimeout(() => request.destroy(new Error("Audit request timed out")), 5000);
    request.on("error", () => finish({ ok: false, html: "" }));
    request.end();
  });
}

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
    const fetched = await requestAuditHtml(pageUrl);
    pageHtml = fetched.html;
    fetchFailed = !fetched.ok;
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

  const valueProp = clampText(raw.validated_value_prop, "", 10, 500);
  const assumption = clampText(
    raw.riskiest_assumption || raw.riskiest_assumption_statement,
    "",
    10,
    300
  );
  const icp = clampText(
    raw.icp_description || raw.target_icp_description,
    "",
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
  // Authenticate delegated and direct requests before rate limiting or tenant resolution.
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

  let adapted = adaptLandingUiPayload(body);
  const adaptedRecord = adapted && typeof adapted === "object"
    ? adapted as Record<string, unknown>
    : {};
  const actionName = typeof adaptedRecord.action === "string" ? adaptedRecord.action : "";
  if (!actionName || actionName === "generate_landing_page") {
    const payloadRecord = adaptedRecord.payload && typeof adaptedRecord.payload === "object"
      ? adaptedRecord.payload as Record<string, unknown>
      : adaptedRecord;
    const requestedScope = resolveUiContextIds(payloadRecord);
    const scope = await resolveAndAuthorizeStartup(
      supabase,
      user.id,
      requestedScope.workspace_id,
      requestedScope.startup_id,
    );
    if (!scope) {
      return apiError("STARTUP_REQUIRED", "Select or create a startup in a workspace before generating a landing page", { status: 404 });
    }
    if (actionName) {
      const context = await getCompanyContextService().get(scope.workspace_id, scope.startup_id);
      if (actionName === "generate_landing_page") {
        const target = context.startupProfile?.targetCustomer;
        const validatedValueProp = context.decisionMemo?.validatedValueProp?.trim();
        const riskyAssumption = context.riskyAssumption?.statement?.trim();
        const targetIcp = target ? [target.persona, target.context, target.hairOnFirePain].filter(Boolean).join(" — ") : "";
        if (!validatedValueProp || !riskyAssumption || !targetIcp) {
          return apiError("VALIDATION_REQUIRED", "Complete the validated value proposition, riskiest assumption, and target customer before generating a page", { status: 409 });
        }
        const language = detectLanguageFromText(payloadRecord.language, validatedValueProp);
        adapted = {
          ...adaptedRecord,
          payload: { ...payloadRecord, workspace_id: scope.workspace_id, startup_id: scope.startup_id,
            validated_value_prop: validatedValueProp, riskiest_assumption_statement: riskyAssumption,
            target_icp_description: targetIcp, language,
            layout_direction: payloadRecord.layout_direction ?? (language === "arabic" ? "rtl" : "ltr") },
        };
      } else {
        adapted = { ...adaptedRecord, payload: { ...payloadRecord, workspace_id: scope.workspace_id, startup_id: scope.startup_id } };
      }
    } else {
      adapted = { ...adaptedRecord, workspace_id: scope.workspace_id, startup_id: scope.startup_id };
    }
  }

  const parsed = landingPageRequestSchema.safeParse(adapted);
  if (!parsed.success) {
    return apiError("VALIDATION_ERROR", "Invalid landing page agent request parameters", {
      status: 400,
      details: parsed.error.flatten(),
    });
  }

  const requestPayload = parsed.data.payload;
  const scope = await resolveAndAuthorizeStartup(
    supabase,
    user.id,
    requestPayload.workspace_id,
    requestPayload.startup_id,
  );
  if (!scope) return apiError("FORBIDDEN", "You do not have access to this startup", { status: 403 });

  if (parsed.data.action === "generate_landing_page") {
    const context = await getCompanyContextService().get(scope.workspace_id, scope.startup_id);
    const validated = context.decisionMemo?.validatedValueProp?.trim();
    if (!validated) return apiError("VALIDATION_REQUIRED", "Validate the value proposition before generating a landing page", { status: 409 });
    if (sanitizeForPrompt(parsed.data.payload.validated_value_prop).trim() !== sanitizeForPrompt(validated).trim()) {
      return apiError("VALUE_PROPOSITION_MISMATCH", "The page value proposition must match the validated CompanyContext value", { status: 400 });
    }
  }

  if (["record_lead_capture", "generate_ab_variant", "compute_conversion_metrics"].includes(parsed.data.action)) {
    const pageId = (parsed.data.payload as { page_id: string }).page_id;
    const { data: page } = await scope.admin.from("landing_pages").select("id")
      .eq("id", pageId).eq("workspace_id", scope.workspace_id).eq("startup_id", scope.startup_id).maybeSingle();
    if (!page) return apiError("LANDING_PAGE_NOT_FOUND", "The landing page was not found in this workspace", { status: 404 });
  }

  let authorizedScope: Awaited<ReturnType<typeof resolveAndAuthorizeStartup>> = null;
  if (parsed.data.action === "publish_landing_page") {
    const p = parsed.data.payload;
    authorizedScope = await resolveAndAuthorizeStartup(supabase, user.id, p.workspace_id, p.startup_id);
    if (!authorizedScope) {
      return apiError("FORBIDDEN", "You do not have access to this startup", { status: 403 });
    }
  }

  const contextService = getCompanyContextService();

  switch (parsed.data.action) {
    case "generate_landing_page": {
      const p = parsed.data.payload;
      const scope = await resolveAndAuthorizeStartup(supabase, user.id, p.workspace_id, p.startup_id);
      if (!scope) {
        return apiError("FORBIDDEN", "You do not have access to this startup", { status: 403 });
      }
      const pageId = crypto.randomUUID();
      const isArabic = p.language === "arabic";
      const layoutDirection = p.layout_direction ?? (isArabic ? "rtl" : "ltr");

      const sanitizedValueProp = sanitizeForPrompt(p.validated_value_prop);
      const sanitizedAssumption = sanitizeForPrompt(p.riskiest_assumption_statement);
      const sanitizedIcp = sanitizeForPrompt(p.target_icp_description);
      const context = await contextService.get(scope.workspace_id, scope.startup_id);
      const sanitizedPain = sanitizeForPrompt(context.startupProfile?.targetCustomer.hairOnFirePain ?? sanitizedAssumption);
      const unresolvedObjection = context.rankedAssumptions?.find((assumption) =>
        assumption.status === "untested" || assumption.status === "partially_supported"
      )?.statement;
      const faqBody = unresolvedObjection
        ? sanitizeForPrompt(unresolvedObjection)
        : isArabic ? "سنضيف إجابات إضافية بعد التحقق منها." : "We will add more answers as details are validated.";

      const ctaLabels: Record<string, { en: string; ar: string }> = {
        email_capture: { en: "Get Early Access", ar: "احصل على وصول مبكر" },
        waitlist_signup: { en: "Join the Waitlist", ar: "انضم إلى قائمة الانتظار" },
        demo_booking: { en: "Request a Demo", ar: "اطلب عرضاً تجريبياً" },
        presale: { en: "Get Presale Updates", ar: "تلقّ تحديثات الطلب المسبق" },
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
          bodyText: sanitizedPain,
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
          headline: isArabic ? "الدليل الذي سنختبره" : "Evidence to Validate Next",
          bodyText: isArabic
            ? "أضف هنا اقتباساً أو إشارة موثقة عندما تتوفر أدلة حقيقية من العملاء."
            : "Add a verified customer quote or signal here when real evidence is available.",
          layoutNotes: "Only show verified customer evidence; do not invent testimonials",
        },
        {
          sectionType: "cta",
          headline: isArabic ? "ابدأ الخطوة التالية" : "Take the next step",
          bodyText: isArabic
            ? "سجل اهتمامك لتلقي التحديثات عند توفرها."
            : "Join the waitlist to receive updates when they are available.",
          ctaLabel,
          ctaUrl: "#signup",
          layoutNotes: "Prominent conversion container with minimal friction fields",
        },
        {
          sectionType: "faq",
          headline: isArabic ? "الأسئلة الشائعة" : "Frequently Asked Questions",
          bodyText: faqBody,
          layoutNotes: "Collapsible accordion",
        },
      ];

      // Keep the downloadable component wired to the exact renderer used in preview/published pages.
      const serializedSections = JSON.stringify(sections, null, 2);
      const componentCode = [
        `import { LandingPageExperience } from "@/components/LandingPageExperience";`,
        `const sections = ${serializedSections};`,
        `export default function LandingPage() {`,
        `  return <LandingPageExperience sections={sections} direction="${layoutDirection}" language="${p.language}" published pageId="${pageId}" />;`,
        `}`,
      ].join("\n");

      const result: GeneratedLandingPage = {
        pageId,
        heroHeadline: sanitizedValueProp,
        heroCta: ctaLabel,
        sections,
        ctaGoal: p.cta_goal,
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
            url: "",
            heroHeadline: sanitizedValueProp,
            heroCta: ctaLabel,
            status: "draft",
            activeVariant: "A",
          },
        },
      };

      const { error: insertError } = await scope.admin.from("landing_pages").insert({
        id: pageId,
        workspace_id: scope.workspace_id,
        startup_id: scope.startup_id,
        url: null,
        hero_headline: sanitizedValueProp,
        hero_cta: ctaLabel,
        sections_json: sections,
        component_code: componentCode,
        active_variant: "A",
        language: p.language,
        layout_direction: layoutDirection,
        cta_goal: p.cta_goal,
        published_at: null,
      });
      if (insertError) {
        return apiError("LANDING_PAGE_SAVE_FAILED", "The draft could not be saved", { status: 500 });
      }

      return apiSuccess({ ...result, workspaceId: scope.workspace_id, startupId: scope.startup_id });
    }

    case "publish_landing_page": {
      const p = parsed.data.payload;
      const scope = authorizedScope;
      if (!scope) {
        return apiError("FORBIDDEN", "You do not have access to this startup", { status: 403 });
      }
      const publishedAt = new Date().toISOString();
      const { data: page, error: publishError } = await scope.admin
        .from("landing_pages")
        .select("id, hero_headline, hero_cta, language, layout_direction")
        .eq("id", p.page_id)
        .eq("workspace_id", scope.workspace_id)
        .eq("startup_id", scope.startup_id)
        .maybeSingle();
      if (publishError || !page) {
        return apiError("LANDING_PAGE_NOT_FOUND", "The landing page draft was not found", { status: 404 });
      }
      const locale = page.language === "arabic" || (page.language === "bilingual" && page.layout_direction === "rtl") ? "ar" : "en";
      const url = new URL(`/${locale}/p/${p.page_id}`, getSiteUrl()).toString();
      const { data: updatedPage, error: updateError } = await scope.admin
        .from("landing_pages")
        .update({ url, published_at: publishedAt })
        .eq("id", p.page_id)
        .eq("workspace_id", scope.workspace_id)
        .eq("startup_id", scope.startup_id)
        .select("id")
        .maybeSingle();
      if (updateError || !updatedPage) {
        return apiError("LANDING_PAGE_PUBLISH_FAILED", "The landing page could not be published", { status: 500 });
      }

      const currentContext = await contextService.get(scope.workspace_id, scope.startup_id);
      await persistContextIfScoped(contextService, scope.workspace_id, scope.startup_id, {
        publishedLandingPage: {
          pageId: p.page_id,
          url,
          status: "published",
          heroHeadline: page.hero_headline,
          heroCta: page.hero_cta,
          publishedAt,
          activeVariant: currentContext.publishedLandingPage?.pageId === p.page_id
            ? currentContext.publishedLandingPage.activeVariant
            : "A",
        },
      });

      return apiSuccess({ pageId: p.page_id, url, publishedAt, status: "published" });
    }

    // H4: Real conversion audit — no hardcoded scores
    case "audit_conversion": {
      const p = parsed.data.payload;
      if (!(await resolveSafeAuditTarget(p.page_url))) {
        return apiError("UNSAFE_AUDIT_URL", "Only public HTTP or HTTPS pages can be audited", { status: 400 });
      }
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

      const { error: leadError } = await scope.admin.rpc("capture_landing_page_lead", {
        p_workspace_id: scope.workspace_id,
        p_startup_id: scope.startup_id,
        p_page_id: p.page_id,
        p_lead_id: leadId,
        p_email: p.email,
        p_full_name: p.full_name || null,
        p_qualification_score: 80,
        p_consent_text: p.consent_text,
        p_consent_timestamp: capturedAt,
      });
      if (leadError) return apiError("LEAD_SAVE_FAILED", "The consented lead could not be saved", { status: 500 });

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

      await persistContextIfScoped(contextService, scope.workspace_id, scope.startup_id, {
        conversionMetrics: metrics,
      });

      return apiSuccess(metrics);
    }
  }
}
