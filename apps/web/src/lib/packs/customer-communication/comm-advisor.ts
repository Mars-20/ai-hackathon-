/**
 * Customer Communication pack core logic.
 *
 * Req 10.1 - 10.4, Properties 23 and 24.
 *
 * Pure domain core: a draft is grounded only in the approved sources, anything
 * else is highlighted before sending, the style match score stays inside
 * 0-100, and every reply destined for a customer passes the L3 approval gate.
 */

import type { L3ExecutionOutcome } from "@/lib/hermas/approval-gate";
import type { ApprovalResult, L3Action } from "@/lib/hermas/types";

export interface ApprovedFact {
  id: string;
  text: string;
}

export interface FounderMessage {
  id?: string;
  text: string;
}

export interface ConversationTurn {
  role: "customer" | "founder";
  text: string;
}

export interface DraftRequest {
  customerMessage: string;
  conversation?: ConversationTurn[];
  intent?: string;
}

export interface DraftReplyOptions {
  candidateDraft?: string;
  workspaceId?: string;
  actionId?: string;
}

export interface DraftReply {
  draft: string;
  highlighted: string[];
  missing_information: string[];
  style_match_score: number;
  requires_approval: true;
  approval: {
    level: "L3";
    status: "pending";
    action_id: string;
  };
}

export interface L3ApprovalPort {
  requestL3Approval(action: L3Action): Promise<ApprovalResult>;
  executeApprovedL3Action<T>(
    action: L3Action,
    executor: (approved: L3Action) => T | Promise<T>
  ): Promise<L3ExecutionOutcome<T>>;
  /**
   * The cached approval state of an action, when the port keeps one.
   *
   * Optional so a minimal port still works: without it every send raises a
   * fresh approval request, which is the safe direction.
   *
   * The workspace is part of the lookup: a grant recorded for one tenant never
   * authorises an action of another one.
   */
  getApproval?(actionId: string, workspaceId: string): ApprovalResult | undefined;
}

export interface DraftApprovalOptions {
  workspaceId: string;
  requestedBy: string;
  packId?: string;
  packName?: string;
  actionId?: string;
}

const DEFAULT_PACK_ID = "customer-communication";
const DEFAULT_PACK_NAME = "Customer Communication";
const GROUNDING_THRESHOLD = 0.6;
const MAX_MISSING = 5;
const STOP_WORDS = new Set([
  "the",
  "and",
  "for",
  "with",
  "that",
  "this",
  "from",
  "into",
  "your",
  "our",
  "you",
  "are",
  "was",
  "has",
  "have",
  "not",
  "but",
  "its",
  "his",
  "her",
  "their",
  "them",
  "they",
  "will",
  "can",
  "all",
  "any",
  "one",
  "two",
  "who",
  "what",
  "how",
  "why",
  "of",
  "to",
  "in",
  "on",
  "at",
  "by",
  "as",
  "is",
  "it",
  "be",
  "we",
  "i",
  "me",
  "us",
  "do",
  "does",
  "did",
  "if",
  "or",
  "so",
  "than",
  "then",
  "there",
  "here",
  "when",
  "which",
  "whoever",
  "thanks",
  "thank",
  "hi",
  "hello",
  "hey",
]);

function stem(token: string): string {
  if (token.length > 5 && token.endsWith("ies")) return `${token.slice(0, -3)}y`;
  if (token.length > 4 && token.endsWith("s") && !token.endsWith("ss")) {
    return token.slice(0, -1);
  }
  return token;
}

function tokenize(value: string): string[] {
  return value
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((token) => token.length >= 3 && !STOP_WORDS.has(token))
    .map(stem);
}

function splitSentences(value: string): string[] {
  return value
    .split(/(?<=[.!?])\s+|\r?\n+/)
    .map((sentence) => sentence.trim())
    .filter((sentence) => sentence.length > 0);
}

function tokenSet(values: string[]): Set<string> {
  const set = new Set<string>();
  for (const value of values) {
    for (const token of tokenize(value)) set.add(token);
  }
  return set;
}

function averageSentenceLength(text: string): number {
  const sentences = splitSentences(text);
  if (sentences.length === 0) return 0;
  const total = sentences.reduce((sum, sentence) => sum + sentence.split(/\s+/).length, 0);
  return total / sentences.length;
}

function hashText(value: string): string {
  let hash = 5381;
  for (let index = 0; index < value.length; index += 1) {
    hash = (hash * 33) ^ value.charCodeAt(index);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}

function draftActionId(draft: string, workspaceId: string): string {
  return `l3-${hashText(`${workspaceId}:${draft}`)}`;
}

function sourceTexts(
  approvedFacts: ApprovedFact[],
  founderMessages: FounderMessage[],
  request: DraftRequest
): string[] {
  const texts: string[] = [];
  for (const fact of approvedFacts) texts.push(fact.text);
  for (const message of founderMessages) texts.push(message.text);
  texts.push(request.customerMessage);
  for (const turn of request.conversation ?? []) texts.push(turn.text);
  return texts;
}

/**
 * Returns every sentence of a draft that is not supported by the sources.
 */
export function highlightUngroundedClaims(
  draft: string,
  sources: string[]
): string[] {
  const known = tokenSet(sources);
  const ungrounded: string[] = [];
  for (const sentence of splitSentences(draft)) {
    const tokens = tokenize(sentence);
    if (tokens.length === 0) continue;
    const supported = tokens.filter((token) => known.has(token)).length;
    const ratio = supported / tokens.length;
    if (ratio < GROUNDING_THRESHOLD) ungrounded.push(sentence);
  }
  return ungrounded;
}

/**
 * Returns the parts of the customer question that the approved facts do not
 * cover, so the founder can supply them before the reply is sent.
 */
export function findMissingInformation(
  request: DraftRequest,
  approvedFacts: ApprovedFact[]
): string[] {
  const covered = tokenSet(approvedFacts.map((fact) => fact.text));
  const missing: string[] = [];
  const seen = new Set<string>();
  for (const raw of request.customerMessage.toLowerCase().split(/[^a-z0-9]+/)) {
    if (raw.length < 4 || STOP_WORDS.has(raw)) continue;
    const token = stem(raw);
    if (covered.has(token) || seen.has(token)) continue;
    seen.add(token);
    missing.push(raw);
    if (missing.length >= MAX_MISSING) break;
  }
  return missing;
}

/**
 * Scores how closely a draft matches the founder's own style, from 0 to 100.
 */
export function computeStyleMatchScore(
  draft: string,
  founderMessages: FounderMessage[]
): number {
  if (founderMessages.length === 0) return 0;
  const draftTokens = tokenize(draft);
  if (draftTokens.length === 0) return 0;

  const founderTokens = tokenSet(founderMessages.map((message) => message.text));
  const covered = draftTokens.filter((token) => founderTokens.has(token)).length;
  const vocabulary = covered / draftTokens.length;

  const draftLength = averageSentenceLength(draft);
  const founderLength =
    founderMessages.reduce((sum, message) => sum + averageSentenceLength(message.text), 0) /
    founderMessages.length;
  const lengthGap = Math.abs(draftLength - founderLength);
  const length =
    founderLength === 0 ? 0 : Math.max(0, 1 - lengthGap / Math.max(founderLength, 1));

  const draftOpening = draftTokens[0];
  const founderOpenings = new Set(
    founderMessages
      .map((message) => tokenize(message.text)[0])
      .filter((token): token is string => typeof token === "string")
  );
  const opening = founderOpenings.has(draftOpening) ? 1 : 0;

  const score = Math.round(100 * (0.6 * vocabulary + 0.25 * length + 0.15 * opening));
  if (!Number.isFinite(score)) return 0;
  return Math.min(100, Math.max(0, score));
}

/**
 * Drafts a customer reply grounded only in the approved sources.
 *
 * Everything that is not covered by those sources is highlighted, the missing
 * information is reported, and the draft can never leave this pack without an
 * explicit L3 approval.
 */
export function draftReply(
  request: DraftRequest,
  approvedFacts: ApprovedFact[],
  founderMessages: FounderMessage[],
  options: DraftReplyOptions = {}
): DraftReply {
  const sources = sourceTexts(approvedFacts, founderMessages, request);
  const draft =
    options.candidateDraft ??
    buildGroundedDraft(approvedFacts, founderMessages);

  const highlighted = highlightUngroundedClaims(draft, sources);
  const missingInformation = findMissingInformation(request, approvedFacts);
  const styleMatchScore = computeStyleMatchScore(draft, founderMessages);
  const workspaceId = options.workspaceId ?? "unknown";
  const actionId = options.actionId ?? draftActionId(draft, workspaceId);

  return {
    draft,
    highlighted,
    missing_information: missingInformation,
    style_match_score: styleMatchScore,
    requires_approval: true,
    approval: {
      level: "L3",
      status: "pending",
      action_id: actionId,
    },
  };
}

function buildGroundedDraft(
  approvedFacts: ApprovedFact[],
  founderMessages: FounderMessage[]
): string {
  const parts: string[] = [];
  const opening = founderMessages[founderMessages.length - 1];
  if (opening) {
    const firstLine = splitSentences(opening.text)[0];
    if (firstLine) parts.push(firstLine);
  }
  for (const fact of approvedFacts) {
    const text = fact.text.trim();
    if (text.length > 0) parts.push(text);
  }
  return parts.join(" ");
}

/**
 * Builds the L3 action that carries a drafted reply to the customer.
 */
export function buildApprovalAction(
  draft: DraftReply,
  options: DraftApprovalOptions
): L3Action {
  return {
    id: options.actionId ?? draft.approval.action_id,
    packId: options.packId ?? DEFAULT_PACK_ID,
    packName: options.packName ?? DEFAULT_PACK_NAME,
    description: "Send the drafted reply to the customer",
    autonomyLevel: "L3",
    payload: {
      draft: draft.draft,
      highlighted: draft.highlighted,
      missing_information: draft.missing_information,
      style_match_score: draft.style_match_score,
    },
    workspaceId: options.workspaceId,
    requestedBy: options.requestedBy,
  };
}

/**
 * Raises the L3 approval request for a drafted reply. The reply is not sent.
 */
export async function requestDraftApproval(
  draft: DraftReply,
  gate: L3ApprovalPort,
  options: DraftApprovalOptions
): Promise<ApprovalResult> {
  const action = buildApprovalAction(draft, options);
  return gate.requestL3Approval(action);
}

/**
 * Sends a drafted reply, but only through the L3 approval gate. When the
 * approval was never granted, nothing is sent.
 */
export async function sendApprovedDraft<T>(
  action: L3Action,
  gate: L3ApprovalPort,
  sender: (approved: L3Action) => T | Promise<T>
): Promise<L3ExecutionOutcome<T>> {
  return gate.executeApprovedL3Action(action, sender);
}

/** The approval state of a drafted reply when the send was attempted. */
export type DraftApprovalStatus = "pending" | "granted" | "denied" | "not_requested";

/** The outcome of a send attempt, including the approval state. */
export interface CustomerReplyOutcome<T = unknown> extends L3ExecutionOutcome<T> {
  approvalStatus: DraftApprovalStatus;
  /** The id of the L3 action the reply was bound to. */
  actionId: string;
}

/**
 * Sends a drafted reply to the customer — but never before the L3 approval
 * gate has recorded the request and the user has granted it.
 *
 * The order is deliberate:
 *   1. an approval request is raised (and audited) for this exact action;
 *   2. the send runs through `executeApprovedL3Action`, which refuses unless
 *      the grant is present in the audit trail.
 *
 * A reply that was never approved is therefore never sent — not even when the
 * caller forgot to ask for the approval first.
 *
 * Req 10.3
 */
export async function sendCustomerReply<T>(
  draft: DraftReply,
  gate: L3ApprovalPort,
  sender: (approved: L3Action) => T | Promise<T>,
  options: DraftApprovalOptions
): Promise<CustomerReplyOutcome<T>> {
  const action = buildApprovalAction(draft, options);
  const cached = gate.getApproval?.(action.id, action.workspaceId);

  if (!cached || cached.status === "pending") {
    await gate.requestL3Approval(action);
  }

  const outcome = await gate.executeApprovedL3Action(action, sender);
  const current = gate.getApproval?.(action.id, action.workspaceId);

  return {
    ...outcome,
    actionId: action.id,
    approvalStatus: current?.status ?? "not_requested",
  };
}
