/**
 * Assistant Mode — session context and session summary.
 *
 * Spec: Professional AI Harness  |  Requirements: 5.2, 5.7
 *
 * Two things the assistant needs to show the user:
 *
 *   • the context points the session resumed with (Req 5.2) — they are
 *     loaded by the Continuity Layer and surfaced in the first turn;
 *   • the connected decisions of the session (Req 5.7) — every answer is
 *     built on the decisions that came before it.
 *
 * Pure module: no `server-only` guard, no database access.
 */

import {
  buildSessionSummary,
  type SessionDecision,
  type SessionSummary,
} from "@/lib/hermas/wiring";

/**
 * The phrases that mark an answer as a decision.
 *
 * The list mirrors the keyword heuristic of `autoSaveDecisionMemory`, so the
 * summary of a session and the memory saved from it agree on what a decision
 * is.
 */
export const DECISION_KEYWORDS: readonly string[] = [
  "قررنا",
  "قرار",
  "سنفعل",
  "خططنا",
  "decided",
  "decision",
  "will do",
  "action item",
  "next step",
  "اتفقنا",
  "الخطوة القادمة",
];

/** A message of the session, as far as the summary is concerned. */
export interface SessionMessageLike {
  role: string;
  content: string;
  id?: string;
  createdAt?: string;
}

/**
 * True when an answer states a decision.
 *
 * A very short answer is never a decision: "yes" and "ok" carry no decision.
 */
export function looksLikeDecision(content: string): boolean {
  if (typeof content !== "string") return false;
  const trimmed = content.trim();
  if (trimmed.length < 20) return false;
  const lower = trimmed.toLowerCase();
  return DECISION_KEYWORDS.some((keyword) => lower.includes(keyword.toLowerCase()));
}

/**
 * The decisions of a session, newest first.
 *
 * Only the assistant's own answers count: a question is not a decision.
 */
export function collectSessionDecisions(
  rows: SessionMessageLike[]
): SessionDecision[] {
  const decisions: SessionDecision[] = [];
  rows.forEach((row, index) => {
    if (row.role !== "assistant") return;
    if (!looksLikeDecision(row.content)) return;
    decisions.push({
      id: row.id ?? `decision-${index}`,
      content: row.content.trim().slice(0, 500),
      createdAt: row.createdAt ?? "",
    });
  });
  return decisions;
}

/**
 * The session summary shown to the user.
 *
 * Req 5.7 — the decisions of the session, so the user can see what the next
 * answer is built on.
 */
export function buildAssistantSessionSummary(
  sessionId: string,
  rows: SessionMessageLike[],
  currentReply?: string
): SessionSummary {
  const decisions = collectSessionDecisions(rows);
  if (currentReply && looksLikeDecision(currentReply)) {
    decisions.push({
      id: "current",
      content: currentReply.trim().slice(0, 500),
      createdAt: new Date().toISOString(),
    });
  }
  return buildSessionSummary(sessionId, decisions);
}
