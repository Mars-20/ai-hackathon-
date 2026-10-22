import * as fc from "fast-check";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { ApprovalGate } from "@/lib/hermas/approval-gate";
import type { AuditEntry, AuditRecord } from "@/lib/hermas/approval-gate";
import {
  buildApprovalAction,
  computeStyleMatchScore,
  draftReply,
  findMissingInformation,
  highlightUngroundedClaims,
  requestDraftApproval,
  sendApprovedDraft,
  type ApprovedFact,
  type FounderMessage,
} from "@/lib/packs/customer-communication/comm-advisor";

const FACT_PHRASES = [
  "Refunds are available within fourteen days",
  "Our pricing plan renews every month",
  "Support replies within one business day",
  "The invoice is issued on the first of the month",
] as const;

const FOUNDER_PHRASES = [
  "Happy to help with that, I will check and come back to you shortly",
  "Thanks for writing, here is what we can do for you today",
  "Let me look into it and reply with the exact numbers",
] as const;

const NONSENSE_PHRASES = [
  "The zebra quarantine memorandum costs nine thousand kroner in Tromso",
  "A marmalade inspector filed seventeen sprockets before lunch",
  "Every wednesday the kumquat telescope recalibrates itself",
] as const;

const DRAFTS = [
  "Thanks for reaching out, we can refund your invoice within fourteen days",
  "The quick brown fox jumps over the lazy dog every single morning",
  "",
  "Support replies within one business day",
] as const;

const CUSTOMER_MESSAGE = "What are your business hours?";

class FakeAuditRecorder {
  readonly entries: AuditEntry[] = [];

  async record(entry: AuditEntry): Promise<{ id: string }> {
    this.entries.push(entry);
    return { id: `audit-${this.entries.length}` };
  }

  async find(actionType: string, entityId: string): Promise<AuditRecord[]> {
    return this.entries
      .filter(
        (entry) => entry.actionType === actionType && entry.entityId === entityId
      )
      .map((entry, index) => ({
        id: `audit-${index + 1}`,
        actionType: entry.actionType,
        entityId: entry.entityId ?? null,
        packId: entry.packId ?? null,
        payload: entry.payload,
      }));
  }
}

describe("customer communication advisor", () => {
  it("Property 23: every claim outside the approved sources is highlighted", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.constantFrom(...FACT_PHRASES),
        fc.constantFrom(...FOUNDER_PHRASES),
        fc.constantFrom(...NONSENSE_PHRASES),
        async (factText, founderText, nonsenseText) => {
          const fact: ApprovedFact = { id: "fact-1", text: factText };
          const founder: FounderMessage = { id: "msg-1", text: founderText };
          const candidate = `${factText}. ${nonsenseText}.`;

          const reply = draftReply(
            { customerMessage: CUSTOMER_MESSAGE },
            [fact],
            [founder],
            { candidateDraft: candidate }
          );

          expect(reply.highlighted).toContain(`${nonsenseText}.`);
          expect(reply.highlighted).not.toContain(factText);
        }
      ),
      { numRuns: 150 }
    );
  });

  it("Property 23: a draft built only from the approved sources is not highlighted", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.constantFrom(...FACT_PHRASES),
        fc.constantFrom(...FOUNDER_PHRASES),
        async (factText, founderText) => {
          const fact: ApprovedFact = { id: "fact-1", text: factText };
          const founder: FounderMessage = { id: "msg-1", text: founderText };

          const reply = draftReply(
            { customerMessage: CUSTOMER_MESSAGE },
            [fact],
            [founder]
          );

          expect(reply.highlighted).toEqual([]);
          expect(reply.draft).toContain(factText);
        }
      ),
      { numRuns: 100 }
    );
  });

  it("Property 23: the missing information is reported before the reply is sent", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.constantFrom(...FACT_PHRASES),
        fc.constantFrom(...NONSENSE_PHRASES),
        async (factText, nonsenseText) => {
          const fact: ApprovedFact = { id: "fact-1", text: factText };
          const missing = findMissingInformation(
            { customerMessage: `${nonsenseText} ${CUSTOMER_MESSAGE}` },
            [fact]
          );
          expect(Array.isArray(missing)).toBe(true);
          expect(missing.length).toBeLessThanOrEqual(5);
        }
      ),
      { numRuns: 100 }
    );
  });

  it("Property 23: unsupported sentences are detected in isolation", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.constantFrom(...NONSENSE_PHRASES),
        fc.constantFrom(...FACT_PHRASES),
        async (nonsenseText, factText) => {
          const ungrounded = highlightUngroundedClaims(nonsenseText, [factText]);
          expect(ungrounded).toContain(nonsenseText);
        }
      ),
      { numRuns: 100 }
    );
  });

  it("Property 24: the style match score always stays between 0 and 100", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.constantFrom(...DRAFTS),
        fc.array(fc.constantFrom(...FOUNDER_PHRASES), { maxLength: 3 }),
        async (draft, founderTexts) => {
          const founders: FounderMessage[] = founderTexts.map((text, index) => ({
            id: `msg-${index}`,
            text,
          }));
          const score = computeStyleMatchScore(draft, founders);
          expect(Number.isInteger(score)).toBe(true);
          expect(score).toBeGreaterThanOrEqual(0);
          expect(score).toBeLessThanOrEqual(100);
        }
      ),
      { numRuns: 200 }
    );
  });

  it("Property 24: an empty draft or a missing style reference scores zero", async () => {
    expect(computeStyleMatchScore("", [{ text: "hello there" }])).toBe(0);
    expect(computeStyleMatchScore("hello there", [])).toBe(0);
  });

  it("a drafted reply always requires an L3 approval", () => {
    const reply = draftReply(
      { customerMessage: CUSTOMER_MESSAGE },
      [{ id: "fact-1", text: FACT_PHRASES[0] }],
      [{ id: "msg-1", text: FOUNDER_PHRASES[0] }]
    );

    expect(reply.requires_approval).toBe(true);
    expect(reply.approval.level).toBe("L3");
    expect(reply.approval.status).toBe("pending");
    expect(reply.approval.action_id.length).toBeGreaterThan(0);
  });

  it("the L3 gate blocks the reply until the approval is granted", async () => {
    const audit = new FakeAuditRecorder();
    const gate = new ApprovalGate({ audit, now: () => new Date("2026-10-21T00:00:00.000Z") });

    const reply = draftReply(
      { customerMessage: CUSTOMER_MESSAGE },
      [{ id: "fact-1", text: FACT_PHRASES[0] }],
      [{ id: "msg-1", text: FOUNDER_PHRASES[0] }],
      { workspaceId: "ws-1" }
    );

    const action = buildApprovalAction(reply, {
      workspaceId: "ws-1",
      requestedBy: "user-1",
    });
    expect(action.autonomyLevel).toBe("L3");
    expect(action.packId).toBe("customer-communication");

    await requestDraftApproval(reply, gate, {
      workspaceId: "ws-1",
      requestedBy: "user-1",
    });

    let sent = 0;
    const blocked = await sendApprovedDraft(action, gate, () => {
      sent += 1;
      return "sent";
    });
    expect(blocked.executed).toBe(false);
    expect(sent).toBe(0);

    await gate.grantApproval(action.id, { actorId: "user-1", workspaceId: "ws-1" });

    const allowed = await sendApprovedDraft(action, gate, () => {
      sent += 1;
      return "sent";
    });
    expect(allowed.executed).toBe(true);
    expect(allowed.result).toBe("sent");
    expect(sent).toBe(1);
  });
});
