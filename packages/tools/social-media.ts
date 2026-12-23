/**
 * Social Media Agent — tool schemas and executors.
 *
 * DSH harness pattern: each exported function is a model-facing tool.
 * Tool names match the DSH catalog convention: snake_case, verb-first.
 *
 * All tools are Commands (side effects) or Queries (pure reads). No tool
 * does both (CQS). Writers merge into CompanyContextService; readers return
 * data without persisting.
 */

import { z } from "zod";

// ── Argument schemas (single source of truth — never duplicated) ──────────────

export const extractBrandVoiceArgs = z.object({
  workspace_id: z.string().uuid(),
  startup_id: z.string().uuid(),
  /** Raw founder-written text samples to infer brand voice from. */
  writing_samples: z.array(z.string().min(10)).min(1).max(10),
  /** F-028: URLs of source posts for brand voice extraction (required for grounding) */
  source_post_urls: z.array(z.string().url()).min(3).max(10).optional().describe("URLs of 3-10 actual posts from which brand voice is extracted"),
});

export const generatePlatformPostArgs = z.object({
  workspace_id: z.string().uuid(),
  startup_id: z.string().uuid(),
  platform: z.enum(["linkedin", "instagram", "x", "facebook", "tiktok"]),
  /**
   * The core message to convey. Must be a pain or insight from the
   * validated assumption map — not a marketing phrase.
   */
  core_message: z.string().min(10).max(500),
  post_format: z.enum(["text", "carousel_script", "short_video_script", "thread"]),
  language: z.enum(["arabic", "english", "bilingual"]),
  dialect: z.enum(["formal", "egyptian", "gulf", "levantine"]).optional(),
});

export const buildContentCalendarArgs = z.object({
  workspace_id: z.string().uuid(),
  startup_id: z.string().uuid(),
  horizon_weeks: z.number().int().min(1).max(12),
  platforms: z.array(z.enum(["linkedin", "instagram", "x", "facebook", "tiktok"])).min(1),
  posts_per_week: z.number().int().min(1).max(14),
  /** Output language for calendar topic labels and prompts. */
  language: z.enum(["arabic", "english"]).optional(),
});

export const analyzeEngagementArgs = z.object({
  workspace_id: z.string().uuid(),
  startup_id: z.string().uuid(),
  platform: z.enum(["linkedin", "instagram", "x", "facebook", "tiktok"]),
  /** Raw engagement data: array of {post_id, likes, comments, shares, views} */
  raw_metrics: z.array(
    z.object({
      post_id: z.string(),
      likes: z.number().int().min(0),
      comments: z.number().int().min(0),
      shares: z.number().int().min(0),
      views: z.number().int().min(0),
    })
  ).min(1).max(500),
  /** Output language for audience insights text. */
  language: z.enum(["arabic", "english"]).optional(),
});

export const draftAutoReplyArgs = z.object({
  workspace_id: z.string().uuid(),
  startup_id: z.string().uuid(),
  /** The comment or DM text that needs a reply. */
  incoming_message: z.string().min(1).max(2000),
  platform: z.enum(["linkedin", "instagram", "x", "facebook", "tiktok"]),
  reply_intent: z.enum(["nurture", "support", "qualify_lead", "deflect_crisis"]),
});

// ── Result shapes ─────────────────────────────────────────────────────────────

export interface BrandVoiceResult {
  toneKeywords: string[];
  avoidKeywords: string[];
  writingSample: string;
  languagePreference: "arabic" | "english" | "bilingual";
  dialectPreference?: "formal" | "egyptian" | "gulf" | "levantine";
  // F-028: Source URLs for auditability
  sample_posts: string[];
  extracted_at: string;
}

export interface PlatformPostResult {
  platform: string;
  format: string;
  body: string;
  hashtags: string[];
  suggestedPostingTime: string;
  estimatedReachTier: "low" | "medium" | "high";
  brandVoiceAlignmentScore: number; // 0.0–1.0
}

export interface ContentCalendarResult {
  startDate: string; // ISO date
  endDate: string;
  posts: Array<{
    scheduledAt: string; // ISO date-time
    platform: string;
    format: string;
    topicPillars: string[];
    draftPrompt: string; // Seed for generate_platform_post
  }>;
}

export interface EngagementAnalysisResult {
  platform: string;
  avgEngagementRate: number; // 0.0–1.0
  topPerformingPostId: string;
  audienceInsights: string[];
  contentFormatsRanked: string[];
  bestPostingWindows: string[];
  icpMatchScore: number | null; // null when audience data is unavailable
  contextPatch: {
    platformMetrics: object;
    audienceInsight?: object;
  };
}

export interface AutoReplyResult {
  replyText: string;
  intent: string;
  escalateToHuman: boolean;
  escalationReason?: string;
}

// ── Tool registry export (matches DSH TOOL_SCHEMAS pattern) ──────────────────

export const SOCIAL_MEDIA_TOOL_SCHEMAS = {
  extract_brand_voice: extractBrandVoiceArgs,
  generate_platform_post: generatePlatformPostArgs,
  build_content_calendar: buildContentCalendarArgs,
  analyze_engagement: analyzeEngagementArgs,
  draft_auto_reply: draftAutoReplyArgs,
} as const;

export type SocialMediaToolName = keyof typeof SOCIAL_MEDIA_TOOL_SCHEMAS;
