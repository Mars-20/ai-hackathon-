// Consent gate (Req 11.5, Property 19).
//
// Every external send must clear this gate first. The gate answers exactly one
// question: does `leads.consent_given = true` for this lead? A lead that is
// missing, has not consented, has unsubscribed, or belongs to another
// workspace is rejected immediately, and the rejection is recorded in the
// audit trail.
//
// This module is pure. Every side effect goes through an injected port.

import { AUDIT_ACTION_TYPES, type AuditEvent } from "@/lib/workspace/audit-writer";

export type ConsentDenialReason =
  | "lead_not_found"
  | "consent_not_given"
  | "unsubscribed"
  | "workspace_mismatch";

export interface LeadConsentRecord {
  id: string;
  /** Workspace the lead belongs to. `null` when the column is not populated. */
  workspaceId: string | null;
  consentGiven: boolean;
  unsubscribed: boolean;
  consentTimestamp: string | null;
  consentText: string | null;
}

export interface LeadConsentStore {
  findById(leadId: string): Promise<LeadConsentRecord | null>;
}

export interface ConsentAuditSink {
  record(event: AuditEvent): Promise<void>;
}

export interface ConsentGateContext {
  workspaceId: string;
  requestedBy: string;
  packId?: string;
  ipAddress?: string;
}

export interface ConsentDecision {
  allowed: boolean;
  leadId: string;
  workspaceId: string;
  reason: ConsentDenialReason | null;
  checkedAt: string;
  consentTimestamp: string | null;
}

export interface CheckConsentOptions extends ConsentGateContext {
  store: LeadConsentStore;
  audit?: ConsentAuditSink;
  now?: () => Date;
}

export class ConsentDeniedError extends Error {
  readonly code = "consent_denied";
  readonly reason: ConsentDenialReason;
  readonly leadId: string;
  readonly workspaceId: string;
  /** Set when the rejection could not be written to the audit trail. */
  readonly auditError?: Error;

  constructor(params: {
    reason: ConsentDenialReason;
    leadId: string;
    workspaceId: string;
    auditError?: Error;
  }) {
    super(
      `Consent required (403): ${params.reason} for lead ${params.leadId} in workspace ${params.workspaceId}`,
    );
    this.name = "ConsentDeniedError";
    this.reason = params.reason;
    this.leadId = params.leadId;
    this.workspaceId = params.workspaceId;
    if (params.auditError) this.auditError = params.auditError;
  }
}

/**
 * Pure consent evaluation. Denials are ordered from the most specific to the
 * least so the recorded reason explains exactly why the send was refused.
 */
export function evaluateConsent(
  record: LeadConsentRecord | null,
  context: { workspaceId: string },
): { allowed: boolean; reason: ConsentDenialReason | null } {
  if (!record) return { allowed: false, reason: "lead_not_found" };
  if (record.workspaceId !== null && record.workspaceId !== context.workspaceId) {
    return { allowed: false, reason: "workspace_mismatch" };
  }
  if (record.unsubscribed) return { allowed: false, reason: "unsubscribed" };
  if (!record.consentGiven) return { allowed: false, reason: "consent_not_given" };
  return { allowed: true, reason: null };
}

function buildAuditEvent(
  decision: ConsentDecision,
  context: ConsentGateContext,
): AuditEvent {
  return {
    workspaceId: decision.workspaceId,
    actorId: context.requestedBy,
    actionType: decision.allowed
      ? AUDIT_ACTION_TYPES.CONSENT_VERIFIED
      : AUDIT_ACTION_TYPES.CONSENT_REJECTED,
    entityType: "lead",
    entityId: decision.leadId,
    packId: context.packId,
    ipAddress: context.ipAddress,
    payload: {
      lead_id: decision.leadId,
      allowed: decision.allowed,
      reason: decision.reason,
      consent_timestamp: decision.consentTimestamp,
    },
  };
}

async function recordDecision(
  decision: ConsentDecision,
  options: CheckConsentOptions,
): Promise<void> {
  if (!options.audit) return;
  await options.audit.record(buildAuditEvent(decision, options));
}

/**
 * Verifies consent for a lead. Returns `true` only when the lead exists, has
 * not unsubscribed, and carries `consent_given = true`.
 *
 * A denial always stands, even when the audit trail could not be written. A
 * successful verification, on the other hand, fails closed: an unauditable
 * consent check never authorises a send.
 */
export async function checkConsent(
  leadId: string,
  options: CheckConsentOptions,
): Promise<boolean> {
  const decision = await evaluateLeadConsent(leadId, options);
  try {
    await recordDecision(decision, options);
  } catch (error) {
    if (!decision.allowed) return false;
    throw error;
  }
  return decision.allowed;
}

/** Evaluates consent and returns the full decision without auditing. */
export async function evaluateLeadConsent(
  leadId: string,
  options: Pick<CheckConsentOptions, "store" | "workspaceId" | "now">,
): Promise<ConsentDecision> {
  const now = options.now ? options.now() : new Date();
  const record = await options.store.findById(leadId);
  const verdict = evaluateConsent(record, { workspaceId: options.workspaceId });
  return {
    allowed: verdict.allowed,
    leadId,
    workspaceId: options.workspaceId,
    reason: verdict.reason,
    checkedAt: now.toISOString(),
    consentTimestamp: record?.consentTimestamp ?? null,
  };
}

/**
 * Throws `ConsentDeniedError` when the lead has no consent. Used by every
 * external send path.
 */
export async function assertConsentForSend(
  leadId: string,
  options: CheckConsentOptions,
): Promise<ConsentDecision> {
  const decision = await evaluateLeadConsent(leadId, options);
  let auditError: Error | undefined;
  try {
    await recordDecision(decision, options);
  } catch (error) {
    auditError = error instanceof Error ? error : new Error(String(error));
  }
  if (!decision.allowed) {
    throw new ConsentDeniedError({
      reason: decision.reason ?? "consent_not_given",
      leadId,
      workspaceId: decision.workspaceId,
      ...(auditError ? { auditError } : {}),
    });
  }
  if (auditError) throw auditError;
  return decision;
}

/**
 * Runs an external send only when the lead has consent. The send is never
 * attempted for a lead without consent.
 */
export async function sendWithConsentGate<T>(
  leadId: string,
  send: () => Promise<T>,
  options: CheckConsentOptions,
): Promise<T> {
  await assertConsentForSend(leadId, options);
  return send();
}
