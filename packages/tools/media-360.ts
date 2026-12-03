/**
 * Media 360 Tools — brand monitoring, sentiment analysis, ads ROI.
 *
 * Hard rules:
 *  - Sentiment scores are computed deterministically via lexicon scoring;
 *    LLM classification is a secondary signal, never the sole source.
 *  - Crisis detection (severity ≥ "medium") triggers L3 alert —
 *    auto-reply is NEVER generated without human approval.
 *  - All mention sources must have a valid URL (same grounding rule as
 *    grounded_search — no URL = not returned).
 *  - Ads ROI computed in TypeScript; LLM never does media math.
 */

import { z } from "zod";
import type { SentimentLabel } from "../context/types";

// ── Argument schemas ──────────────────────────────────────────────────────────

export const monitorBrandMentionsArgs = z.object({
  brandName: z.string().min(1).max(200),
  keywords: z.array(z.string().min(1)).min(1).max(20),
  dateRangeStart: z.string().datetime(),
  dateRangeEnd: z.string().datetime(),
  lang: z.enum(["ar", "en", "both"]).default("both"),
});

export const analyzeSentimentArgs = z.object({
  text: z.string().min(1).max(5000),
  lang: z.enum(["ar", "en"]).default("en"),
  context: z.string().max(500).optional(), // brand/industry context hint
});

export const detectCrisisSignalArgs = z.object({
  mentions: z.array(
    z.object({
      text: z.string(),
      sentimentScore: z.number().min(-1).max(1),
      sourceUrl: z.string().url(),
      detectedAt: z.string().datetime(),
    })
  ).min(1),
  baselineSentiment: z.number().min(-1).max(1).optional(),
  spikeThresholdMultiplier: z.number().min(1).max(10).default(2),
});

export const computeShareOfVoiceArgs = z.object({
  brand: z.string().min(1),
  competitors: z.array(z.string().min(1)).min(1).max(10),
  mentionCounts: z.record(z.string(), z.number().min(0)),
});

export const ingestAdsCampaignArgs = z.object({
  platform: z.enum(["meta", "google", "tiktok", "snapchat", "linkedin"]),
  campaigns: z.array(
    z.object({
      campaignId: z.string().min(1),
      name: z.string().min(1),
      spend: z.number().min(0),
      revenue: z.number().min(0),
      impressions: z.number().min(0).int(),
      clicks: z.number().min(0).int(),
      conversions: z.number().min(0).int().default(0),
      startDate: z.string().datetime(),
      endDate: z.string().datetime().optional(),
      status: z.enum(["active", "paused", "completed"]),
    })
  ).min(1).max(50),
});

export const computeAdsRoiArgs = z.object({
  campaigns: z.array(
    z.object({
      campaignId: z.string(),
      platform: z.string(),
      spend: z.number().min(0),
      revenue: z.number().min(0),
      impressions: z.number().min(0),
      clicks: z.number().min(0),
      conversions: z.number().min(0),
    })
  ).min(1),
});

export const generateMediaReportArgs = z.object({
  brandName: z.string().min(1),
  workspaceId: z.string().uuid(),
  dateRangeStart: z.string().datetime(),
  dateRangeEnd: z.string().datetime(),
});

export const scheduleMonitoringJobArgs = z.object({
  workspaceId: z.string().uuid(),
  brandName: z.string().min(1).max(200),
  keywords: z.array(z.string().min(1)).min(1).max(20),
  frequency: z.enum(["hourly", "daily", "weekly"]),
  lang: z.enum(["ar", "en", "both"]).default("both"),
});

// ── Result types ──────────────────────────────────────────────────────────────

export interface MentionRecord {
  id: string;
  text: string;
  sourceUrl: string;
  sourceType: "news" | "social" | "blog" | "forum" | "other";
  sentimentScore: number;      // -1.0 to +1.0
  sentimentLabel: SentimentLabel;
  topicsDetected: string[];
  detectedAt: string;
  lang: "ar" | "en" | "other";
}

export interface SentimentResult {
  score: number;               // -1.0 to +1.0
  label: SentimentLabel;
  confidence: number;          // 0.0–1.0
  dominantTopics: string[];
  emotionSignals: string[];    // e.g. ["frustration", "satisfaction"]
  computedAt: string;
  // F-032: Flag low-confidence sentiment for manual review
  flags: string[];             // e.g. ["low_confidence_review_recommended"]
}

export interface CrisisSignalResult {
  isCrisis: boolean;
  severity: "none" | "low" | "medium" | "high";
  negativeSpike: number;      // ratio vs baseline
  evidenceSamples: string[];  // top 3 negative mentions
  recommendedAction: string;
  requiresL3Approval: boolean;
  computedAt: string;
}

export interface ShareOfVoiceResult {
  total: number;
  entries: Array<{
    brand: string;
    mentionCount: number;
    share: number;             // 0.0–1.0
    isTarget: boolean;
  }>;
  targetBrandShare: number;
  computedAt: string;
}

export interface NormalizedCampaign {
  campaignId: string;
  name: string;
  platform: string;
  spend: number;
  revenue: number;
  roas: number;
  ctr: number;                // clicks / impressions
  cpc: number;                // spend / clicks
  cpa: number;                // spend / conversions (or Infinity)
  impressions: number;
  clicks: number;
  conversions: number;
  status: string;
  startDate: string;
  endDate?: string;
}

export interface AdsRoiResult {
  totalSpend: number;
  totalRevenue: number;
  totalImpressions: number;
  totalClicks: number;
  totalConversions: number;
  overallRoas: number;
  overallCtr: number;
  overallCpa: number;
  bestCampaign: { id: string; roas: number } | null;
  worstCampaign: { id: string; roas: number } | null;
  byPlatform: Array<{
    platform: string;
    spend: number;
    roas: number;
    share: number; // fraction of total spend
  }>;
  computedAt: string;
}

export interface MediaReport {
  brandName: string;
  periodStart: string;
  periodEnd: string;
  totalMentions: number;
  sentimentBreakdown: Record<SentimentLabel, number>;
  sentimentTrend: "improving" | "stable" | "declining";
  overallSentimentScore: number;
  crisisAlert: boolean;
  topTopics: string[];
  estimatedReach: number;
  computedAt: string;
}

// ── Arabic lexicon (simplified; LLM refines in playbook) ─────────────────────

const AR_POSITIVE = new Set([
  "ممتاز", "رائع", "جيد", "جميل", "مذهل", "أحببت", "نوصي", "ثقة", "احترافي",
  "سريع", "متميز", "شكراً", "راضٍ", "أفضل", "مريح", "سهل", "دقيق",
]);

const AR_NEGATIVE = new Set([
  "سيء", "فظيع", "مروع", "بطيء", "خسارة", "احتيال", "كارثة", "مشكلة",
  "خطأ", "فشل", "لا أوصي", "مخيب", "ضعيف", "مزعج", "غير راضٍ", "كذب",
]);

const EN_POSITIVE = new Set([
  "excellent", "great", "amazing", "love", "awesome", "good", "fantastic",
  "reliable", "fast", "professional", "satisfied", "best", "easy", "accurate",
  "recommend", "trust", "brilliant", "smooth", "perfect",
]);

const EN_NEGATIVE = new Set([
  "bad", "terrible", "awful", "slow", "scam", "fraud", "disaster", "problem",
  "error", "failure", "broken", "useless", "disappointing", "weak", "poor",
  "unreliable", "annoying", "worse", "wrong", "regret",
]);

/** Deterministic lexicon-based sentiment scorer. */
export function computeLexiconSentiment(
  text: string,
  lang: "ar" | "en"
): { score: number; label: SentimentLabel; confidence: number } {
  const tokens = text.toLowerCase().split(/\s+/);
  const posLex = lang === "ar" ? AR_POSITIVE : EN_POSITIVE;
  const negLex = lang === "ar" ? AR_NEGATIVE : EN_NEGATIVE;

  let pos = 0;
  let neg = 0;
  for (const tok of tokens) {
    const clean = tok.replace(/[^\u0600-\u06FFa-z]/g, "");
    if (posLex.has(clean)) pos++;
    if (negLex.has(clean)) neg++;
  }

  const total = pos + neg;
  if (total === 0) {
    return { score: 0, label: "neutral", confidence: 0.4 };
  }

  const score = (pos - neg) / total; // -1 to +1
  const label: SentimentLabel =
    score > 0.1 ? "positive" : score < -0.1 ? "negative" : "neutral";
  const confidence = Math.min(0.95, 0.5 + total * 0.05);

  return {
    score: Math.round(score * 1000) / 1000,
    label,
    confidence: Math.round(confidence * 1000) / 1000,
  };
}

/** Sentiment analysis — lexicon first, then topic extraction. */
export function analyzeSentiment(
  args: z.infer<typeof analyzeSentimentArgs>
): SentimentResult {
  const lex = computeLexiconSentiment(args.text, args.lang);

  // Topic signals (keywords indicating subject matter)
  const topicKeywords: Record<string, string[]> = {
    "product_quality": ["quality", "جودة", "product", "منتج", "feature", "ميزة"],
    "customer_service": ["support", "دعم", "service", "خدمة", "team", "فريق", "response", "رد"],
    "pricing": ["price", "سعر", "expensive", "غالي", "cheap", "رخيص", "cost", "تكلفة"],
    "delivery": ["delivery", "توصيل", "shipping", "شحن", "late", "تأخير", "fast", "سريع"],
    "trust": ["trust", "ثقة", "reliable", "موثوق", "safe", "أمان", "secure"],
  };

  const textLower = args.text.toLowerCase();
  const dominantTopics = Object.entries(topicKeywords)
    .filter(([, kws]) => kws.some((kw) => textLower.includes(kw)))
    .map(([topic]) => topic);

  const emotionSignals: string[] = [];
  if (lex.score < -0.3) emotionSignals.push("frustration");
  if (lex.score > 0.5) emotionSignals.push("delight");
  if (/مشكلة|problem|issue|خطأ|error/i.test(args.text)) emotionSignals.push("concern");

  // F-032: Flag low-confidence sentiment
  const flags: string[] = [];
  const LOW_CONFIDENCE_THRESHOLD = 0.7;
  if (lex.confidence < LOW_CONFIDENCE_THRESHOLD) {
    flags.push("low_confidence_review_recommended");
  }

  return {
    score: lex.score,
    label: lex.label,
    confidence: lex.confidence,
    dominantTopics,
    emotionSignals,
    flags,
    computedAt: new Date().toISOString(),
  };
}

/** Detects spikes in negative sentiment vs baseline. */
export function detectCrisisSignal(
  args: z.infer<typeof detectCrisisSignalArgs>
): CrisisSignalResult {
  const negativeMentions = args.mentions.filter((m) => m.sentimentScore < -0.2);
  const negRatio = negativeMentions.length / args.mentions.length;

  const baseline = args.baselineSentiment ?? 0;
  const avgSentiment =
    args.mentions.reduce((s, m) => s + m.sentimentScore, 0) / args.mentions.length;
  const drop = baseline - avgSentiment;

  const negativeSpike = drop > 0 ? drop * args.spikeThresholdMultiplier : 0;

  let severity: CrisisSignalResult["severity"] = "none";
  if (negRatio >= 0.6 || negativeSpike >= 0.8) severity = "high";
  else if (negRatio >= 0.4 || negativeSpike >= 0.4) severity = "medium";
  else if (negRatio >= 0.2 || negativeSpike >= 0.2) severity = "low";

  const isCrisis = severity !== "none";
  const requiresL3Approval = severity === "medium" || severity === "high";

  const evidenceSamples = negativeMentions
    .sort((a, b) => a.sentimentScore - b.sentimentScore)
    .slice(0, 3)
    .map((m) => m.text.slice(0, 200));

  const recommendedAction =
    severity === "high"
      ? "Escalate immediately — draft response requires founder approval (L3)"
      : severity === "medium"
      ? "Monitor hourly — prepare response for founder review (L3)"
      : severity === "low"
      ? "Flag for weekly review — no immediate action required"
      : "No action required";

  return {
    isCrisis,
    severity,
    negativeSpike: Math.round(negativeSpike * 1000) / 1000,
    evidenceSamples,
    recommendedAction,
    requiresL3Approval,
    computedAt: new Date().toISOString(),
  };
}

/** Computes share of voice as fraction of total brand mentions. */
export function computeShareOfVoice(
  args: z.infer<typeof computeShareOfVoiceArgs>
): ShareOfVoiceResult {
  const allBrands = [args.brand, ...args.competitors];
  const total = allBrands.reduce(
    (s, b) => s + (args.mentionCounts[b] ?? 0),
    0
  );

  const entries = allBrands.map((brand) => {
    const count = args.mentionCounts[brand] ?? 0;
    return {
      brand,
      mentionCount: count,
      share: total > 0 ? Math.round((count / total) * 1000) / 1000 : 0,
      isTarget: brand === args.brand,
    };
  });

  entries.sort((a, b) => b.share - a.share);
  const targetEntry = entries.find((e) => e.isTarget);

  return {
    total,
    entries,
    targetBrandShare: targetEntry?.share ?? 0,
    computedAt: new Date().toISOString(),
  };
}

/** Normalizes raw campaign data from any platform into a standard shape. */
export function ingestAdsCampaign(
  args: z.infer<typeof ingestAdsCampaignArgs>
): NormalizedCampaign[] {
  return args.campaigns.map((c) => ({
    campaignId: c.campaignId,
    name: c.name,
    platform: args.platform,
    spend: Math.round(c.spend * 100) / 100,
    revenue: Math.round(c.revenue * 100) / 100,
    roas: c.spend > 0 ? Math.round((c.revenue / c.spend) * 1000) / 1000 : 0,
    ctr: c.impressions > 0
      ? Math.round((c.clicks / c.impressions) * 10000) / 10000
      : 0,
    cpc: c.clicks > 0 ? Math.round((c.spend / c.clicks) * 100) / 100 : 0,
    cpa: c.conversions > 0
      ? Math.round((c.spend / c.conversions) * 100) / 100
      : Infinity,
    impressions: c.impressions,
    clicks: c.clicks,
    conversions: c.conversions,
    status: c.status,
    startDate: c.startDate,
    endDate: c.endDate,
  }));
}

/** Full ads ROI across all campaigns and platforms. */
export function computeAdsRoi(
  args: z.infer<typeof computeAdsRoiArgs>
): AdsRoiResult {
  const totalSpend = args.campaigns.reduce((s, c) => s + c.spend, 0);
  const totalRevenue = args.campaigns.reduce((s, c) => s + c.revenue, 0);
  const totalImpressions = args.campaigns.reduce((s, c) => s + c.impressions, 0);
  const totalClicks = args.campaigns.reduce((s, c) => s + c.clicks, 0);
  const totalConversions = args.campaigns.reduce((s, c) => s + c.conversions, 0);

  const overallRoas = totalSpend > 0 ? totalRevenue / totalSpend : 0;
  const overallCtr = totalImpressions > 0 ? totalClicks / totalImpressions : 0;
  const overallCpa = totalConversions > 0 ? totalSpend / totalConversions : 0;

  const sorted = [...args.campaigns].sort(
    (a, b) =>
      (a.spend > 0 ? b.revenue / b.spend : 0) -
      (a.spend > 0 ? a.revenue / a.spend : 0)
  );

  const bestCampaign =
    sorted.length > 0 && sorted[sorted.length - 1].spend > 0
      ? {
          id: sorted[sorted.length - 1].campaignId,
          roas:
            Math.round(
              (sorted[sorted.length - 1].revenue /
                sorted[sorted.length - 1].spend) *
                1000
            ) / 1000,
        }
      : null;

  const worstCampaign =
    sorted.length > 0 && sorted[0].spend > 0
      ? {
          id: sorted[0].campaignId,
          roas:
            Math.round(
              (sorted[0].revenue / sorted[0].spend) * 1000
            ) / 1000,
        }
      : null;

  // By platform aggregation
  const platformMap: Record<string, { spend: number; revenue: number }> = {};
  for (const c of args.campaigns) {
    if (!platformMap[c.platform])
      platformMap[c.platform] = { spend: 0, revenue: 0 };
    platformMap[c.platform].spend += c.spend;
    platformMap[c.platform].revenue += c.revenue;
  }

  const byPlatform = Object.entries(platformMap).map(([platform, data]) => ({
    platform,
    spend: Math.round(data.spend * 100) / 100,
    roas:
      data.spend > 0
        ? Math.round((data.revenue / data.spend) * 1000) / 1000
        : 0,
    share:
      totalSpend > 0
        ? Math.round((data.spend / totalSpend) * 1000) / 1000
        : 0,
  }));

  return {
    totalSpend: Math.round(totalSpend * 100) / 100,
    totalRevenue: Math.round(totalRevenue * 100) / 100,
    totalImpressions,
    totalClicks,
    totalConversions,
    overallRoas: Math.round(overallRoas * 1000) / 1000,
    overallCtr: Math.round(overallCtr * 10000) / 10000,
    overallCpa: Math.round(overallCpa * 100) / 100,
    bestCampaign,
    worstCampaign,
    byPlatform,
    computedAt: new Date().toISOString(),
  };
}
