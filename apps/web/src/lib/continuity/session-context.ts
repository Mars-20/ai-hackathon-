/**
 * Session context selection (Req 5.2).
 *
 * A new session resumes with the most relevant continuity points of its
 * workspace. The Continuity Layer can rank them by cosine similarity, but
 * that needs an embedding provider; this module ranks them without one so the
 * context of a session never depends on a third-party model being reachable.
 *
 * Pure module: no `server-only` guard, no Supabase import. The database
 * adapter lives in `continuity-server.ts`.
 */

import {
  toSessionContextPoints,
  type SessionContextPoint,
} from "@/lib/hermas/wiring";

/** The maximum number of points a session resumes with (Req 5.2). */
export const MAX_SESSION_CONTEXT_POINTS = 10;

/** How many recent rows the loader ranks over. */
export const CONTEXT_CANDIDATE_WINDOW = 200;

/** A continuity row as the selector sees it. */
export interface SessionContextRow {
  id: string;
  content: string;
  /** `continuity_memory.memory_type` — decision, assumption, experiment, … */
  memoryType: string;
  /** `continuity_memory.priority` — low, medium, high. */
  priority: string;
  createdAt: Date;
}

/**
 * Words that carry no signal when matching an intent against a memory.
 *
 * Both Arabic and English stop words are listed, because the intent may be
 * written in either language.
 */
const STOP_WORDS = new Set([
  // English
  "the", "and", "for", "with", "that", "this", "from", "into", "about",
  "have", "has", "was", "were", "are", "you", "your", "our", "not", "can",
  "will", "would", "should", "could", "but", "all", "any", "its", "it",
  "of", "to", "in", "on", "at", "by", "or", "is", "as", "be", "do", "if",
  "me", "my", "we", "us", "am", "so", "no", "yes",
  // Arabic
  "في", "من", "إلى", "على", "عن", "مع", "هذا", "هذه", "ذلك", "التي",
  "الذي", "كان", "كانت", "يكون", "تكون", "هل", "ما", "لا", "نعم", "كل",
  "بعد", "قبل", "عند", "بين", "هو", "هي", "أن", "إن", "أو", "ثم", "قد",
]);

/**
 * Splits a text into comparable tokens.
 *
 * Latin and Arabic letters and digits are word characters; everything else is
 * a separator. Tokens shorter than two characters carry no signal and are
 * dropped.
 */
export function tokenize(text: string): string[] {
  if (!text) return [];
  const matches = text.toLowerCase().match(/[\p{L}\p{N}]+/gu);
  if (!matches) return [];
  return matches.filter(
    (token) => token.length >= 2 && !STOP_WORDS.has(token),
  );
}

/**
 * Scores how well a memory matches an intent.
 *
 * The score is the number of distinct intent tokens the memory contains. A
 * memory that shares nothing with the intent scores zero and is only kept
 * when there is not enough else to fill the window.
 */
export function scoreContextRow(
  row: SessionContextRow,
  intentTokens: readonly string[]
): number {
  if (intentTokens.length === 0) return 0;
  const haystack = row.content.toLowerCase();
  let score = 0;
  for (const token of intentTokens) {
    if (haystack.includes(token)) score += 1;
  }
  return score;
}

/**
 * Ranks the candidate rows and keeps the best `limit` of them.
 *
 * Matching rows come first (strongest match first), then the remaining rows
 * by recency — a session that starts with a weak context is worse than one
 * that starts with nothing.
 */
export function selectSessionContextRows(
  rows: readonly SessionContextRow[],
  intent: string,
  limit: number = MAX_SESSION_CONTEXT_POINTS
): SessionContextRow[] {
  if (limit <= 0) return [];
  const intentTokens = tokenize(intent);
  const ranked = rows
    .map((row) => ({ row, score: scoreContextRow(row, intentTokens) }))
    .sort((a, b) => {
      if (a.score !== b.score) return b.score - a.score;
      return b.row.createdAt.getTime() - a.row.createdAt.getTime();
    })
    .map((entry) => entry.row);
  return ranked.slice(0, limit);
}

/** Projects the selected rows onto the pack-facing context points. */
export function toContextPoints(
  rows: readonly SessionContextRow[]
): SessionContextPoint[] {
  return toSessionContextPoints(
    rows.map((row) => ({
      id: row.id,
      content: row.content,
      createdAt: row.createdAt,
      metadata: { type: row.memoryType, priority: row.priority },
    })),
  );
}
