// Feature: professional-ai-harness, Requirement 11.5: consent gate unit behaviour
//
// The gate is the only thing standing between a Skill Pack and an external
// send. These tests pin the exact denial reasons, the audit trail writes, and
// the fail-closed behaviour.

import { describe, expect, it, vi } from "vitest";

import {
  ConsentDeniedError,
  assertConsentForSend,
  checkConsent,
  evaluateConsent,
  evaluateLeadConsent,
  sendWithConsentGate,
  type ConsentAuditSink,
  type LeadConsentRecord,
  type LeadConsentStore,
} from "@/lib/compliance/consent-gate";
import { AUDIT_ACTION_TYPES, type AuditEvent } from "@/lib/workspace/audit-writer";

const WORKSPACE_ID = "11111111-1111-4111-8111-111111111111";
const OTHER_WORKSPACE_ID = "22222222-2222-4222-8222-222222222222";
const LEAD_ID = "33333333-3333-4333-8333-333333333333";
const ACTOR_ID = "44444444-4444-4444-8444-444444444444";

function makeLead(overrides: Partial<LeadConsentRecord> = {}): LeadConsentRecord {
  return {
    id: LEAD_ID,
    workspaceId: WORKSPACE_ID,
    consentGiven: true,
    unsubscribed: false,
    consentTimestamp: "2026-01-01T00:00:00.000Z",
    consentText: "I agree to be contacted.",
    ...overrides,
  };
}

function makeStore(record: LeadConsentRecord | null): LeadConsentStore & {
  calls: string[];
} {
  const calls: string[] = [];
  return {
    calls,
    async findById(leadId: string) {
      calls.push(leadId);
      if (!record) return null;
      if (record.id !== leadId) return null;
      return record;
    },
  };
}

function makeAudit(): ConsentAuditSink & { events: AuditEvent[] } {
  const events: AuditEvent[] = [];
  return {
    events,
    async record(event: AuditEvent) {
      events.push(event);
    },
  };
}

const baseOptions = {
  workspaceId: WORKSPACE_ID,
  requestedBy: ACTOR_ID,
  packId: "customer-communication",
};

describe("consent gate: evaluateConsent", () => {
  it("allows a consented lead of the same workspace", () => {
    expect(evaluateConsent(makeLead(), { workspaceId: WORKSPACE_ID })).toEqual({
      allowed: true,
      reason: null,
    });
  });

  it("denies a missing lead", () => {
    expect(evaluateConsent(null, { workspaceId: WORKSPACE_ID })).toEqual({
      allowed: false,
      reason: "lead_not_found",
    });
  });

  it("denies a lead of another workspace", () => {
    const verdict = evaluateConsent(makeLead({ workspaceId: OTHER_WORKSPACE_ID }), {
      workspaceId: WORKSPACE_ID,
    });
    expect(verdict.allowed).toBe(false);
    expect(verdict.reason).toBe("workspace_mismatch");
  });

  it("denies an unsubscribed lead even when consent was given", () => {
    const verdict = evaluateConsent(makeLead({ unsubscribed: true }), {
      workspaceId: WORKSPACE_ID,
    });
    expect(verdict.allowed).toBe(false);
    expect(verdict.reason).toBe("unsubscribed");
  });

  it("denies a lead without consent", () => {
    const verdict = evaluateConsent(makeLead({ consentGiven: false }), {
      workspaceId: WORKSPACE_ID,
    });
    expect(verdict.allowed).toBe(false);
    expect(verdict.reason).toBe("consent_not_given");
  });
});

describe("consent gate: checkConsent", () => {
  it("returns true and records a verified event for a consented lead", async () => {
    const audit = makeAudit();
    const allowed = await checkConsent(LEAD_ID, {
      ...baseOptions,
      store: makeStore(makeLead()),
      audit,
    });

    expect(allowed).toBe(true);
    expect(audit.events).toHaveLength(1);
    expect(audit.events[0].actionType).toBe(AUDIT_ACTION_TYPES.CONSENT_VERIFIED);
    expect(audit.events[0].entityType).toBe("lead");
    expect(audit.events[0].entityId).toBe(LEAD_ID);
    expect(audit.events[0].workspaceId).toBe(WORKSPACE_ID);
    expect(audit.events[0].actorId).toBe(ACTOR_ID);
    expect(audit.events[0].packId).toBe("customer-communication");
  });

  it("returns false and records a rejected event when consent is missing", async () => {
    const audit = makeAudit();
    const allowed = await checkConsent(LEAD_ID, {
      ...baseOptions,
      store: makeStore(makeLead({ consentGiven: false })),
      audit,
    });

    expect(allowed).toBe(false);
    expect(audit.events).toHaveLength(1);
    expect(audit.events[0].actionType).toBe(AUDIT_ACTION_TYPES.CONSENT_REJECTED);
    expect(audit.events[0].payload).toMatchObject({
      lead_id: LEAD_ID,
      allowed: false,
      reason: "consent_not_given",
    });
  });

  it("keeps the denial when the audit trail write fails", async () => {
    const audit: ConsentAuditSink = {
      record: async () => {
        throw new Error("audit unavailable");
      },
    };

    await expect(
      checkConsent(LEAD_ID, {
        ...baseOptions,
        store: makeStore(makeLead({ consentGiven: false })),
        audit,
      }),
    ).resolves.toBe(false);
  });

  it("fails closed when the audit trail write fails on a successful check", async () => {
    const audit: ConsentAuditSink = {
      record: async () => {
        throw new Error("audit unavailable");
      },
    };

    await expect(
      checkConsent(LEAD_ID, {
        ...baseOptions,
        store: makeStore(makeLead()),
        audit,
      }),
    ).rejects.toThrow("audit unavailable");
  });
});

describe("consent gate: assertConsentForSend", () => {
  it("throws ConsentDeniedError with the exact reason", async () => {
    const audit = makeAudit();
    const error = await assertConsentForSend(LEAD_ID, {
      ...baseOptions,
      store: makeStore(makeLead({ consentGiven: false })),
      audit,
    }).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(ConsentDeniedError);
    const denied = error as ConsentDeniedError;
    expect(denied.code).toBe("consent_denied");
    expect(denied.reason).toBe("consent_not_given");
    expect(denied.leadId).toBe(LEAD_ID);
    expect(denied.workspaceId).toBe(WORKSPACE_ID);
    expect(denied.message).toMatch(/Consent required \(403\)/);
    expect(audit.events[0].actionType).toBe(AUDIT_ACTION_TYPES.CONSENT_REJECTED);
  });

  it("returns the decision for a consented lead", async () => {
    const decision = await assertConsentForSend(LEAD_ID, {
      ...baseOptions,
      store: makeStore(makeLead()),
      audit: makeAudit(),
    });

    expect(decision.allowed).toBe(true);
    expect(decision.reason).toBeNull();
    expect(decision.consentTimestamp).toBe("2026-01-01T00:00:00.000Z");
  });

  it("reports the audit failure on the denial without losing the denial", async () => {
    const error = await assertConsentForSend(LEAD_ID, {
      ...baseOptions,
      store: makeStore(makeLead({ consentGiven: false })),
      audit: {
        record: async () => {
          throw new Error("audit unavailable");
        },
      },
    }).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(ConsentDeniedError);
    expect((error as ConsentDeniedError).reason).toBe("consent_not_given");
    expect((error as ConsentDeniedError).auditError?.message).toBe("audit unavailable");
  });
});

describe("consent gate: sendWithConsentGate", () => {
  it("does not attempt the send when consent is missing", async () => {
    const send = vi.fn(async () => "sent");

    await expect(
      sendWithConsentGate(LEAD_ID, send, {
        ...baseOptions,
        store: makeStore(makeLead({ consentGiven: false })),
        audit: makeAudit(),
      }),
    ).rejects.toBeInstanceOf(ConsentDeniedError);

    expect(send).not.toHaveBeenCalled();
  });

  it("does not attempt the send when the lead does not exist", async () => {
    const send = vi.fn(async () => "sent");

    await expect(
      sendWithConsentGate(LEAD_ID, send, {
        ...baseOptions,
        store: makeStore(null),
        audit: makeAudit(),
      }),
    ).rejects.toBeInstanceOf(ConsentDeniedError);

    expect(send).not.toHaveBeenCalled();
  });

  it("performs the send when consent is present", async () => {
    const send = vi.fn(async () => "sent");

    const result = await sendWithConsentGate(LEAD_ID, send, {
      ...baseOptions,
      store: makeStore(makeLead()),
      audit: makeAudit(),
    });

    expect(result).toBe("sent");
    expect(send).toHaveBeenCalledTimes(1);
  });
});

describe("consent gate: evaluateLeadConsent", () => {
  it("stamps the check time and reports the consent timestamp", async () => {
    const decision = await evaluateLeadConsent(LEAD_ID, {
      workspaceId: WORKSPACE_ID,
      store: makeStore(makeLead()),
      now: () => new Date("2026-05-01T12:00:00.000Z"),
    });

    expect(decision.checkedAt).toBe("2026-05-01T12:00:00.000Z");
    expect(decision.consentTimestamp).toBe("2026-01-01T00:00:00.000Z");
    expect(decision.leadId).toBe(LEAD_ID);
  });
});
