import "server-only";
import { createHmac, timingSafeEqual } from "node:crypto";
import { PROPOSED_ACTION_PREFIX } from "./cards";

const SIGNATURE_MARKER = "\n[approval:v1:";
const SIGNATURE_RE = /\n\[approval:v1:([a-f0-9]{64})\]$/;

export interface SignedProposalFields {
  id: string;
  conversationId: string;
  toolName: string;
  toolArgs: unknown;
  summary: string;
}

function signingKey(): string {
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!key) throw new Error("Assistant proposal signing key is unavailable");
  return key;
}

function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") {
    const encoded = JSON.stringify(value);
    if (encoded === undefined) throw new Error("Proposal value is not JSON serializable");
    return encoded;
  }
  if (Array.isArray(value)) {
    return `[${value.map(canonicalJson).join(",")}]`;
  }
  const record = value as Record<string, unknown>;
  return `{${Object.keys(record).sort().map((key) =>
    `${JSON.stringify(key)}:${canonicalJson(record[key])}`
  ).join(",")}}`;
}

function signature(fields: SignedProposalFields): Buffer {
  const payload = canonicalJson({
    id: fields.id,
    conversationId: fields.conversationId,
    toolName: fields.toolName,
    toolArgs: fields.toolArgs,
    summary: fields.summary,
  });
  return createHmac("sha256", signingKey()).update(payload).digest();
}

export function createSignedProposalContent(fields: SignedProposalFields): string {
  const signatureHex = signature(fields).toString("hex");
  return `${PROPOSED_ACTION_PREFIX}${fields.summary}${SIGNATURE_MARKER}${signatureHex}]`;
}

/** Returns the signed human-visible summary, or null when any signed field changed. */
export function verifySignedProposalContent(
  fields: Omit<SignedProposalFields, "summary"> & { content: string }
): string | null {
  if (!fields.content.startsWith(PROPOSED_ACTION_PREFIX)) return null;
  const match = SIGNATURE_RE.exec(fields.content);
  if (!match) return null;
  const summary = fields.content.slice(
    PROPOSED_ACTION_PREFIX.length,
    match.index,
  );
  const expected = signature({ ...fields, summary });
  const provided = Buffer.from(match[1], "hex");
  return provided.length === expected.length && timingSafeEqual(provided, expected)
    ? summary
    : null;
}
