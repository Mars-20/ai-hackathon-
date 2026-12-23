import { NextRequest } from "next/server";
import { z } from "zod";
import { apiSuccess, apiError, apiRateLimited } from "@/lib/api-response";
import { checkRateLimit, resolveRateLimitKey, getClientIp } from "@/lib/rate-limit";
import { getCompanyContextService } from "@/lib/company-context-helper";
import {
  clampText,
  detectLanguageFromText,
  FALLBACK_WORKSPACE_ID,
  normalizeSocialPlatform,
  persistContextIfScoped,
  resolveUiContextIds,
} from "@/lib/agent/ui-adapter";
import { sanitizeForPrompt } from "../../../../../../../packages/tools/tool-guard";
import { checkSkillEnabled } from "@/lib/skill-registry";
import { resolveEffectiveWorkspaceId } from "@/lib/agent-workspace";
import { authorizeStartupScope } from "@/lib/agent/startup-scope-access";
import {
  extractBrandVoiceArgs,
  generatePlatformPostArgs,
  buildContentCalendarArgs,
  analyzeEngagementArgs,
  draftAutoReplyArgs,
  type BrandVoiceResult,
  type PlatformPostResult,
  type ContentCalendarResult,
  type EngagementAnalysisResult,
  type AutoReplyResult,
} from "../../../../../../../packages/tools/social-media";

const socialMediaRequestSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("extract_brand_voice"),
    payload: extractBrandVoiceArgs,
  }),
  z.object({
    action: z.literal("generate_platform_post"),
    payload: generatePlatformPostArgs,
  }),
  z.object({
    action: z.literal("build_content_calendar"),
    payload: buildContentCalendarArgs,
  }),
  z.object({
    action: z.literal("analyze_engagement"),
    payload: analyzeEngagementArgs,
  }),
  // C4: draft_auto_reply — L3 crisis-escalation gate
  z.object({
    action: z.literal("draft_auto_reply"),
    payload: draftAutoReplyArgs,
  }),
]);

const PLATFORM_CHAR_LIMITS: Record<string, number> = {
  linkedin: 3000,
  instagram: 2200,
  x: 280,
  facebook: 5000,
  tiktok: 1000,
};

// ── Brand voice alignment scoring ────────────────────────────────────────────

const BUZZWORDS_TO_PENALIZE = [
  "revolutionary", "disrupting", "game-changer", "game changer",
  "synergy", "paradigm", "ninja", "rockstar", "10x", "disruptive",
];

/**
 * H3: Computes brand voice alignment score [0.0–1.0] based on playbook §6.
 * - Deducts 0.1 per detected buzzword (case-insensitive)
 * - Adds 0.05 per pain-anchor keyword from CompanyContext brandVoice.toneKeywords
 * - Deducts 0.1 if toneKeywords are defined but none appear in the body
 * - Falls back to 0.70 when no brand voice context is available
 */
function computeBrandVoiceAlignment(
  body: string,
  toneKeywords: string[] | undefined
): number {
  const lower = body.toLowerCase();
  let score = 1.0;

  // Penalty: buzzwords
  for (const buzz of BUZZWORDS_TO_PENALIZE) {
    if (lower.includes(buzz.toLowerCase())) {
      score -= 0.1;
    }
  }

  if (!toneKeywords || toneKeywords.length === 0) {
    // No brand voice loaded — neutral fallback, not 0.85 (which is misleading)
    return Math.max(0, Math.min(1, Math.round((0.70 + score - 1.0) * 100) / 100));
  }

  // Bonus: pain-anchor keyword presence
  let toneMatchCount = 0;
  for (const kw of toneKeywords) {
    if (lower.includes(kw.toLowerCase())) {
      score += 0.05;
      toneMatchCount++;
    }
  }

  // Penalty: tone keywords defined but none appear
  if (toneMatchCount === 0) {
    score -= 0.1;
  }

  return Math.max(0, Math.min(1, Math.round(score * 100) / 100));
}

// ── Crisis signal detection for draft_auto_reply (L3 gate) ───────────────────

const CRISIS_SIGNALS = [
  "lawsuit", "legal action", "sue", "court", "lawyer", "attorney",
  "fraud", "scam", "scandal", "breach", "hack", "data leak",
  "refund", "chargeback", "dispute", "threatening",
  "urgent", "emergency", "immediately", "press", "media", "journalist",
  // Arabic
  "قضية", "محكمة", "محامي", "احتيال", "فضيحة", "اختراق", "بيانات مسربة",
  "استرداد", "خلاف", "تهديد", "عاجل", "صحافة", "صحفي",
];

function detectCrisisSignals(text: string): { isCrisis: boolean; signals: string[] } {
  const lower = text.toLowerCase();
  const matched = CRISIS_SIGNALS.filter((s) => lower.includes(s.toLowerCase()));
  return { isCrisis: matched.length > 0, signals: matched };
}

// ── UI adapter: maps the simplified dashboard payload → full action/payload ──
function adaptUiPayload(rawBody: unknown): unknown {
  if (!rawBody || typeof rawBody !== "object" || Array.isArray(rawBody)) {
    return rawBody;
  }
  const raw = rawBody as Record<string, unknown>;
  if (raw.action) return raw;

  const task = raw.task_type as string | undefined;
  const { workspace_id, startup_id } = resolveUiContextIds(raw);

  if (task === "brand_voice") {
    const writingSample = typeof raw.writing_sample === "string" ? raw.writing_sample.trim() : "";
    return {
      action: "extract_brand_voice",
      // Brand names are not writing samples. Let schema validation reject an
      // empty sample instead of fabricating text and presenting it as analysis.
      payload: { workspace_id, startup_id, writing_samples: writingSample ? [writingSample] : [] },
    };
  }
  if (task === "post") {
    const core_message = clampText(raw.core_message, "Share our latest update", 10, 500);
    return {
      action: "generate_platform_post",
      payload: {
        workspace_id,
        startup_id,
        platform: normalizeSocialPlatform(raw.platform),
        core_message,
        post_format: "text",
        language: detectLanguageFromText(raw.language, core_message),
      },
    };
  }
  if (task === "calendar") {
    return {
      action: "build_content_calendar",
      payload: {
        workspace_id,
        startup_id,
        horizon_weeks: 4,
        platforms: [normalizeSocialPlatform(raw.platform)],
        posts_per_week: 3,
        language: raw.language === "arabic" ? "arabic" : "english",
      },
    };
  }

  // Unknown task_type — return raw and let schema validation produce a clear error
  return raw;
}

export async function POST(req: NextRequest) {
  // ── 1. Authentication — must be first; unauthenticated callers get 401 ──────
  const { createServerSupabaseClient } = await import("@/lib/supabase/server");
  const supabase = await createServerSupabaseClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) {
    return apiError("UNAUTHORIZED", "Authentication required", { status: 401 });
  }

  // ── 2. Rate limiting — keyed by authenticated user id ──────────────────────
  const ip = getClientIp(req.headers);
  const rateKey = resolveRateLimitKey({ userId: user.id, ip, route: "/api/agent/social-media" });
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

  const adapted = adaptUiPayload(body);

  const parsed = socialMediaRequestSchema.safeParse(adapted);
  if (!parsed.success) {
    return apiError("VALIDATION_ERROR", "Invalid social media agent request parameters", {
      status: 400,
      details: parsed.error.flatten(),
    });
  }

  const { workspace_id, startup_id } = parsed.data.payload;
  const authorized = await authorizeStartupScope(supabase, user.id, workspace_id, startup_id);
  if (!authorized) {
    return apiError("FORBIDDEN", "You cannot use social media tools for this workspace startup", { status: 403 });
  }
  const skillWorkspaceId = workspace_id === FALLBACK_WORKSPACE_ID
    ? await resolveEffectiveWorkspaceId(supabase, user.id, "")
    : workspace_id;
  if (!skillWorkspaceId) {
    return apiError("WORKSPACE_REQUIRED", "A workspace is required to use social media tools", { status: 403 });
  }
  const skillCheck = await checkSkillEnabled(skillWorkspaceId, "hr-social");
  if (skillCheck.available === false) {
    return apiError("SKILL_CHECK_UNAVAILABLE", "Skill entitlement checks are temporarily unavailable", { status: 503 });
  }
  if (!skillCheck.enabled) {
    return apiError("SKILL_NOT_ENABLED", skillCheck.reason || "HR and Social tools are not enabled for this workspace", { status: 403 });
  }

  const contextService = getCompanyContextService();

  switch (parsed.data.action) {
    case "extract_brand_voice": {
      const p = parsed.data.payload;
      const sanitizedSamples = p.writing_samples.map((s) => sanitizeForPrompt(s));
      const combinedSamples = sanitizedSamples.join(" ");

      const isArabic = /[\u0600-\u06FF]/.test(combinedSamples);

      // L2: Extract tone keywords from actual sample content instead of static list
      const allWords = combinedSamples.toLowerCase().split(/\W+/).filter((w) => w.length > 4);
      const wordFreq = new Map<string, number>();
      for (const w of allWords) {
        wordFreq.set(w, (wordFreq.get(w) ?? 0) + 1);
      }

      // Pick top 5 words by frequency that aren't stop words
      const stopWords = new Set([
        "about", "their", "which", "would", "could", "should", "there",
        "these", "those", "where", "while", "after", "before", "other",
        "every", "first", "being", "right", "going",
      ]);
      const toneKeywords = [...wordFreq.entries()]
        .filter(([w]) => !stopWords.has(w))
        .sort((a, b) => b[1] - a[1])
        .slice(0, 5)
        .map(([w]) => w);

      // If not enough frequency-derived keywords, seed with style signals from text
      const styleSignals: string[] = [];
      if (/\bdata\b|\bmetric\b|\bproof\b|\bevidence\b/.test(combinedSamples)) styleSignals.push("evidence-backed");
      if (/\bdirect\b|\bclear\b|\bsimple\b|\bstraight/.test(combinedSamples)) styleSignals.push("direct");
      if (/\bhuman\b|\bperson\b|\bstory\b|\bpeople\b/.test(combinedSamples)) styleSignals.push("human-first");
      if (/\banalysi\b|\banalyze\b|\banalyse\b|\bdata-driven/.test(combinedSamples)) styleSignals.push("analytical");

      const finalToneKeywords = [
        ...new Set([...toneKeywords, ...styleSignals]),
      ].slice(0, 6);

      const avoidKeywords = [...BUZZWORDS_TO_PENALIZE].slice(0, 6);

      const result: BrandVoiceResult = {
        toneKeywords: finalToneKeywords.length > 0 ? finalToneKeywords : ["authentic", "direct"],
        avoidKeywords,
        writingSample: sanitizedSamples[0],
        languagePreference: isArabic ? "arabic" : "english",
        dialectPreference: isArabic ? "formal" : undefined,
        sample_posts: sanitizedSamples,
        extracted_at: new Date().toISOString(),
      };

      await persistContextIfScoped(contextService, p.workspace_id, p.startup_id, {
        brandVoice: result,
      });

      return apiSuccess({
        ...result,
        inferredLanguage: isArabic ? "arabic" : "english",
        representativeSample: sanitizedSamples[0],
      });
    }

    case "generate_platform_post": {
      const p = parsed.data.payload;
      const isArabic = p.language === "arabic";
      const sanitizedMessage = sanitizeForPrompt(p.core_message);

      let content = "";
      if (p.platform === "linkedin") {
        content = isArabic
          ? `لماذا تفشل أغلب المشاريع في هذه النقطة بالتحديد؟\n\nخلال عملنا، لاحظنا الآتي:\n"${sanitizedMessage}"\n\nما رأيك في هذه التجربة؟ شاركنا رأيك في التعليقات.`
          : `Why do most startups stumble on this exact point?\n\nHere is what the real data shows:\n"${sanitizedMessage}"\n\nHow does your team handle this? Drop your thoughts below.`;
      } else if (p.platform === "x") {
        content = isArabic
          ? `حقيقة مثبتة: ${sanitizedMessage} 🧵👇`
          : `Validated insight: ${sanitizedMessage} 🧵👇`;
      } else if (p.platform === "tiktok") {
        content = isArabic
          ? `[المشهد: المتحدث أمام الكاميرا مباشرة]\n"لو بتعاني من ${sanitizedMessage}، لازم تشوف الحل ده..."`
          : `[Scene: Direct to camera, high energy hook]\n"If you struggle with ${sanitizedMessage}, stop scrolling..."`;
      } else {
        content = `${sanitizedMessage}\n\n#startups #validation #buildinpublic`;
      }

      // Enforce character limit
      const limit = PLATFORM_CHAR_LIMITS[p.platform] || 2000;
      if (content.length > limit) {
        content = content.slice(0, limit - 3) + "...";
      }

      // H3: Load brand voice from CompanyContext for real alignment scoring
      let toneKeywords: string[] | undefined;
      try {
        const ctx = await contextService.get(p.workspace_id, p.startup_id);
        toneKeywords = ctx?.brandVoice?.toneKeywords as string[] | undefined;
      } catch {
        toneKeywords = undefined;
      }

      const brandVoiceAlignmentScore = computeBrandVoiceAlignment(content, toneKeywords);

      const postResult: PlatformPostResult = {
        platform: p.platform,
        format: p.post_format,
        body: content,
        hashtags: ["#startups", "#validation", "#buildinpublic"],
        suggestedPostingTime: p.platform === "linkedin" ? "Tuesday 8-10am" : "Sunday 7-9pm",
        estimatedReachTier: content.length > 500 ? "medium" : "low",
        brandVoiceAlignmentScore,
      };

      return apiSuccess({
        ...postResult,
        content,
        characterCount: content.length,
        anchoredMessage: sanitizedMessage,
        language: p.language,
        postId: crypto.randomUUID(),
      });
    }

    case "build_content_calendar": {
      const p = parsed.data.payload;
      const isAr = p.language === "arabic";
      const startDate = new Date();
      const endDate = new Date(startDate);
      endDate.setDate(endDate.getDate() + p.horizon_weeks * 7);

      const posts: ContentCalendarResult["posts"] = [];

      for (let week = 1; week <= p.horizon_weeks; week++) {
        for (let postIndex = 0; postIndex < p.posts_per_week; postIndex++) {
          const platform = p.platforms[postIndex % p.platforms.length];
          const scheduledAt = new Date(startDate);
          scheduledAt.setDate(scheduledAt.getDate() + (week - 1) * 7 + postIndex);
          posts.push({
            scheduledAt: scheduledAt.toISOString(),
            platform,
            format: platform === "tiktok" ? "short_video_script" : "text",
            topicPillars: [
              postIndex % 2 === 0
                ? (isAr ? "تعمّق في مشكلة العميل" : "Customer Pain Deep-Dive")
                : (isAr ? "رؤية حل مُثبتة" : "Validated Solution Insight"),
            ],
            draftPrompt: isAr
              ? `اعمل منشور ${platform} ${platform === "tiktok" ? "سكريبت فيديو قصير" : "نصي"} عن أخطر افتراض للأسبوع ${week}`
              : `Generate a ${platform} ${platform === "tiktok" ? "short_video_script" : "text"} post about the riskiest assumption for week ${week}`,
          });
        }
      }

      const calendarResult: ContentCalendarResult = {
        startDate: startDate.toISOString().split("T")[0],
        endDate: endDate.toISOString().split("T")[0],
        posts,
      };

      return apiSuccess({
        ...calendarResult,
        totalPosts: posts.length,
        horizonWeeks: p.horizon_weeks,
        platformsCovered: p.platforms,
        scheduledPosts: posts.map((post, i) => ({
          id: crypto.randomUUID(),
          weekNumber: Math.floor(i / p.posts_per_week) + 1,
          platform: post.platform,
          theme: post.topicPillars[0],
          postFormat: post.format,
          status: "draft" as const,
        })),
      });
    }

    case "analyze_engagement": {
      const p = parsed.data.payload;
      let totalInteractions = 0;
      let totalViews = 0;

      for (const m of p.raw_metrics) {
        totalInteractions += m.likes + m.comments + m.shares;
        totalViews += m.views;
      }

      const avgRate = totalViews > 0 ? totalInteractions / totalViews : 0;
      const normalizedRate = Math.round(avgRate * 1000) / 1000;

      // Select the highest interaction-count post from the supplied metrics.
      const topPost = p.raw_metrics.reduce(
        (best, m) => {
          const score = m.likes + m.comments + m.shares;
          return score > best.score ? { post_id: m.post_id, score } : best;
        },
        { post_id: p.raw_metrics[0]?.post_id ?? "", score: -1 }
      );

      // The request does not include post format, follower, or audience data.
      // Do not infer format rankings or ICP match from aggregate engagement.
      const contentFormatsRanked: string[] = [];
      const existingContext = await contextService.get(p.workspace_id, p.startup_id);
      const existingMetric = existingContext.platformMetrics?.find((metric) => metric.platform === p.platform);

      const metricEntry = {
        platform: p.platform,
        avgEngagementRate: normalizedRate,
        audienceSize: existingMetric?.audienceSize ?? 0,
        primaryAudienceSegment: existingMetric?.primaryAudienceSegment ?? "Unknown; audience data was not provided",
        lastUpdatedAt: new Date().toISOString(),
      };

      await persistContextIfScoped(contextService, p.workspace_id, p.startup_id, {
        platformMetrics: [
          ...(existingContext.platformMetrics ?? []).filter((metric) => metric.platform !== p.platform),
          metricEntry,
        ],
      });

      const isArEng = p.language === "arabic";

      const analysisResult: EngagementAnalysisResult = {
        platform: p.platform,
        avgEngagementRate: normalizedRate,
        topPerformingPostId: topPost.post_id,
        audienceInsights: [
          isArEng
            ? `متوسط معدل تفاعل ${(normalizedRate * 100).toFixed(1)}% عبر ${p.raw_metrics.length} منشور`
            : `Average engagement rate of ${(normalizedRate * 100).toFixed(1)}% across ${p.raw_metrics.length} posts`,
          isArEng
            ? "لا تتوفر بيانات ديموغرافية أو عن نوع المحتوى لتقييم ملاءمة الجمهور أو ترتيب الصيغ."
            : "Audience demographics and post formats were not provided, so ICP fit and format rankings cannot be assessed.",
        ],
        contentFormatsRanked,
        bestPostingWindows: [],
        icpMatchScore: null,
        contextPatch: {
          platformMetrics: metricEntry,
        },
      };

      return apiSuccess({
        ...analysisResult,
        postsAnalyzed: p.raw_metrics.length,
        averageEngagementRate: normalizedRate,
        recommendation: isArEng
          ? `معدل التفاعل المحسوب من البيانات المقدمة: ${(normalizedRate * 100).toFixed(1)}%. لم تُقدّم بيانات مقارنة أو جمهور لتحديد ملاءمة الجمهور أو مستوى الأداء.`
          : `Calculated engagement rate from the supplied metrics: ${(normalizedRate * 100).toFixed(1)}%. No comparison baseline or audience data was provided, so audience fit and performance level cannot be determined.`,
      });
    }

    // ── C4: draft_auto_reply — L3 crisis-escalation gate ────────────────────
    // IMPORTANT: This tool NEVER auto-sends. If escalateToHuman is true,
    // the caller MUST route to human review before any reply is sent.
    // This is an L3 action per the agent safety spec.
    case "draft_auto_reply": {
      const p = parsed.data.payload;
      const sanitizedMessage = sanitizeForPrompt(p.incoming_message);

      // Crisis detection — classify before drafting any reply
      const { isCrisis, signals } = detectCrisisSignals(sanitizedMessage);

      if (isCrisis || p.reply_intent === "deflect_crisis") {
        // Hard escalation: do NOT draft a reply body
        // The founder must craft the response with full context
        const result: AutoReplyResult = {
          replyText: "",
          intent: "escalate",
          escalateToHuman: true,
          escalationReason: isCrisis
            ? `Crisis signals detected: [${signals.join(", ")}]. Auto-reply suppressed. Founder review required before any response is sent.`
            : "Reply intent is deflect_crisis — mandatory human review before sending.",
        };
        return apiSuccess(result);
      }

      // Load brand voice for tone alignment
      let toneKeywords: string[] = [];
      let brandVoiceSample = "";
      try {
        const ctx = await contextService.get(p.workspace_id, p.startup_id);
        toneKeywords = (ctx?.brandVoice?.toneKeywords as string[]) ?? [];
        brandVoiceSample = (ctx?.brandVoice?.writingSample as string) ?? "";
      } catch {
        // Proceed without brand voice if context unavailable
      }

      const isArabic = /[\u0600-\u06FF]/.test(sanitizedMessage);

      // Draft a contextual reply based on intent
      let replyText = "";
      if (p.reply_intent === "nurture") {
        replyText = isArabic
          ? `شكراً جزيلاً على تعليقك! يسعدنا أن هذا الموضوع يهمك. لو عندك أسئلة أو تجربة مشابهة، شاركنا في التعليقات 💬`
          : `Thank you for engaging — this means a lot. If you have questions or a similar experience, we'd love to hear more in the comments.`;
      } else if (p.reply_intent === "support") {
        replyText = isArabic
          ? `نقدر تواصلك معنا ونريد مساعدتك في أقرب وقت. ممكن تراسلنا على البريد الإلكتروني أو الرسائل المباشرة وهنتابع معك؟`
          : `We appreciate you reaching out. Please send us a direct message with more details so we can resolve this for you as quickly as possible.`;
      } else if (p.reply_intent === "qualify_lead") {
        replyText = isArabic
          ? `يبدو أنك مهتم بمعرفة المزيد! هل تمانع لو نحجز معك مكالمة قصيرة ١٥ دقيقة نشرح فيها كيف نقدر نساعدك؟`
          : `Sounds like this resonates with you! Would you be open to a quick 15-minute call so we can understand your situation better?`;
      } else {
        replyText = isArabic
          ? `شكراً على تفاعلك! نقدر ملاحظاتك وسنأخذها بعين الاعتبار.`
          : `Thank you for your feedback — we genuinely appreciate it and will take it on board.`;
      }

      // Align tone with brand voice if available
      if (toneKeywords.length > 0 && brandVoiceSample) {
        // Append a brand-consistent closing if the voice is evidence-backed
        if (toneKeywords.some((k) => ["evidence-backed", "analytical", "data"].includes(k))) {
          replyText += isArabic
            ? " بنيت قراراتنا على أدلة حقيقية من العملاء."
            : " Our decisions are grounded in real customer evidence.";
        }
      }

      const result: AutoReplyResult = {
        replyText,
        intent: p.reply_intent,
        escalateToHuman: false,
      };

      return apiSuccess(result);
    }
  }
}
