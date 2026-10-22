// ─────────────────────────────────────────────────────────────────────────────
// HERMAS — Approval Gate: Property-Based Tests
// Spec: Professional AI Harness  |  Requirements: 2.5, 2.6, 2.9, 10.3
//
// Property 3:  L3 approval gate is strict — no L3 action executes without an
//              explicit approval recorded in audit_trail.
// Property 4:  Verifier rejection is final — HERMAS cannot override or bypass it.
// Property 25: Message prioritization follows L3 > L2 > L1 > L0.
// ─────────────────────────────────────────────────────────────────────────────

import * as fc from "fast-check";
import { describe, expect, test } from "vitest";

import {
  APPROVAL_AUDIT_TYPES,
  ApprovalGate,
  guardVerifierDecision,
  isRejectionFinal,
  prioritizeMessages,
  type AuditEntry,
  type AuditRecord,
  type AuditRecorder,
} from "@/lib/hermas/approval-gate";
import {
  AUTONOMY_RANK,
  type AutonomyLevel,
  type L3Action,
  type PendingMessage,
  type VerifierDecision,
} from "@/lib/hermas/types";

// ── Fake audit trail ─────────────────────────────────────────────────────────

/**
 * An in-memory `audit_trail`.
 *
 * The gate treats the trail as the authority for approvals, so the fake has to
 * behave like the real thing: writes are ordered, and `find` only returns rows
 * that were actually written. `hiddenActionTypes` simulates a row that the
 * platform can no longer see — the case where a grant exists in memory but
 * never reached the trail.
 */
class FakeAuditRecorder implements AuditRecorder {
  readonly entries: Array<AuditEntry & { id: string }> = [];

  /** Action types `find()` pretends not to exist. */
  readonly hiddenActionTypes = new Set<string>();

  async record(entry: AuditEntry): Promise<{ id: string }> {
    const id = `audit-${this.entries.length + 1}`;
    this.entries.push({ ...entry, id });
    return { id };
  }

  async find(actionType: string, entityId: string): Promise<AuditRecord[]> {
    if (this.hiddenActionTypes.has(actionType)) return [];
    return this.entries
      .filter((e) => e.actionType === actionType && e.entityId === entityId)
      .map((e) => ({
        id: e.id,
        actionType: e.actionType,
        entityId: e.entityId ?? null,
        packId: e.packId ?? null,
        payload: e.payload ?? {},
      }));
  }

  /** Every row written for one action id, in write order. */
  forAction(actionId: string): Array<AuditEntry & { id: string }> {
    return this.entries.filter((e) => e.entityId === actionId);
  }
}

// ── Arbitraries ──────────────────────────────────────────────────────────────

/** Kebab-case Pack IDs, matching the registry's ID contract. */
const packIdArb = fc
  .stringMatching(/^[a-z][a-z0-9]*(-[a-z0-9]+)*$/)
  .filter((s) => s.length <= 30);

const l3ActionArb: fc.Arbitrary<L3Action> = fc.record({
  id: fc.stringMatching(/^[a-z0-9]{8,24}$/),
  packId: packIdArb,
  packName: fc.string({ minLength: 1, maxLength: 40 }),
  description: fc.string({ minLength: 1, maxLength: 200 }),
  autonomyLevel: fc.constant("L3" as const),
  payload: fc.dictionary(
    fc.string({ minLength: 1, maxLength: 12 }),
    fc.string({ maxLength: 40 }),
    { maxKeys: 4 }
  ),
  workspaceId: fc.uuid(),
  requestedBy: fc.uuid(),
});

const pendingMessageArb: fc.Arbitrary<PendingMessage> = fc.record({
  id: fc.stringMatching(/^[a-z0-9]{6,20}$/),
  content: fc.string({ minLength: 1, maxLength: 120 }),
  autonomyLevel: fc.constantFrom<AutonomyLevel>("L0", "L1", "L2", "L3"),
  packId: packIdArb,
  createdAt: fc.stringMatching(/^\d{4}-\d{2}-\d{2}T/),
});

const FIXED_NOW = new Date("2026-10-20T00:00:00.000Z");

describe("HERMAS approval gate — Property 3 (L3 gate is strict)", () => {
  // Feature: professional-ai-harness, Property 3: L3 approval gate is strict
  test("an L3 action never executes without an explicit, audited approval", async () => {
    await fc.assert(
      fc.asyncProperty(l3ActionArb, async (action) => {
        const audit = new FakeAuditRecorder();
        const gate = new ApprovalGate({ audit, now: () => FIXED_NOW });

        let executions = 0;
        const executor = () => {
          executions += 1;
          return "sent";
        };

        const approval = await gate.requestL3Approval(action);

        // The request is pending, and nothing has run.
        expect(approval.status).toBe("pending");
        expect(executions).toBe(0);

        // The request reached the trail before it was shown to the user, and
        // it carries everything Req 2.5 demands: the action description, the
        // generating Pack's name, and the autonomy level.
        const trail = audit.forAction(action.id);
        expect(trail).toHaveLength(1);
        expect(trail[0].actionType).toBe(APPROVAL_AUDIT_TYPES.L3_REQUESTED);
        expect(trail[0].packId).toBe(action.packId);
        expect(trail[0].workspaceId).toBe(action.workspaceId);
        expect(trail[0].actorId).toBe(action.requestedBy);
        expect(trail[0].payload?.description).toBe(action.description);
        expect(trail[0].payload?.packName).toBe(action.packName);
        expect(trail[0].payload?.autonomyLevel).toBe("L3");

        expect(approval.request.description).toBe(action.description);
        expect(approval.request.packName).toBe(action.packName);
        expect(approval.request.autonomyLevel).toBe("L3");
        expect(approval.request.packId).toBe(action.packId);

        // Without an explicit grant, execution is refused.
        const refused = await gate.executeApprovedL3Action(action, executor);
        expect(refused.executed).toBe(false);
        expect(refused.code).toBe("NOT_APPROVED");
        expect(executions).toBe(0);

        // After an explicit grant, the action runs — and the trail shows the
        // request strictly before the grant.
        await gate.grantApproval(action.id, {
          actorId: action.requestedBy,
          workspaceId: action.workspaceId,
        });

        const executed = await gate.executeApprovedL3Action(action, executor);
        expect(executed.executed).toBe(true);
        expect(executed.result).toBe("sent");
        expect(executions).toBe(1);

        expect(audit.forAction(action.id).map((e) => e.actionType)).toEqual([
          APPROVAL_AUDIT_TYPES.L3_REQUESTED,
          APPROVAL_AUDIT_TYPES.L3_GRANTED,
        ]);
      }),
      { numRuns: 300, seed: 20261020 }
    );
  });

  // Feature: professional-ai-harness, Property 3: L3 approval gate is strict
  test("a grant that never reached audit_trail does not authorise execution", async () => {
    await fc.assert(
      fc.asyncProperty(l3ActionArb, async (action) => {
        const audit = new FakeAuditRecorder();
        const gate = new ApprovalGate({ audit, now: () => FIXED_NOW });

        await gate.requestL3Approval(action);
        await gate.grantApproval(action.id, {
          actorId: action.requestedBy,
          workspaceId: action.workspaceId,
        });

        // The in-memory cache says "granted", but the trail lost the row.
        audit.hiddenActionTypes.add(APPROVAL_AUDIT_TYPES.L3_GRANTED);

        let executions = 0;
        const outcome = await gate.executeApprovedL3Action(action, () => {
          executions += 1;
          return "sent";
        });

        expect(outcome.executed).toBe(false);
        expect(outcome.code).toBe("APPROVAL_NOT_AUDITED");
        expect(executions).toBe(0);
      }),
      { numRuns: 300, seed: 20261021 }
    );
  });

  // Feature: professional-ai-harness, Property 3: L3 approval gate is strict
  test("a denied approval refuses execution", async () => {
    await fc.assert(
      fc.asyncProperty(l3ActionArb, async (action) => {
        const audit = new FakeAuditRecorder();
        const gate = new ApprovalGate({ audit, now: () => FIXED_NOW });

        await gate.requestL3Approval(action);
        await gate.denyApproval(action.id, {
          actorId: action.requestedBy,
          workspaceId: action.workspaceId,
          reason: "not now",
        });

        let executions = 0;
        const outcome = await gate.executeApprovedL3Action(action, () => {
          executions += 1;
          return "sent";
        });

        expect(outcome.executed).toBe(false);
        expect(outcome.code).toBe("DENIED");
        expect(executions).toBe(0);

        expect(audit.forAction(action.id).map((e) => e.actionType)).toEqual([
          APPROVAL_AUDIT_TYPES.L3_REQUESTED,
          APPROVAL_AUDIT_TYPES.L3_DENIED,
        ]);
      }),
      { numRuns: 300, seed: 20261022 }
    );
  });
});

describe("HERMAS approval gate — Property 4 (verifier rejection is final)", () => {
  // Feature: professional-ai-harness, Property 4: Verifier rejection is final
  test("a verifier rejection can never be upgraded", () => {
    fc.assert(
      fc.property(
        fc.constantFrom<VerifierDecision>("approved", "revised", "rejected"),
        fc.constantFrom<VerifierDecision>("approved", "revised", "rejected"),
        (current, proposed) => {
          const result = guardVerifierDecision(current, proposed);

          if (current === "rejected") {
            expect(result.decision).toBe("rejected");
            expect(result.overridden).toBe(proposed !== "rejected");
          } else {
            expect(result.decision).toBe(proposed);
            expect(result.overridden).toBe(false);
          }

          expect(isRejectionFinal(result.decision)).toBe(
            current === "rejected" || proposed === "rejected"
          );
        }
      ),
      { numRuns: 300, seed: 20261023 }
    );
  });

  // Feature: professional-ai-harness, Property 4: Verifier rejection is final
  test("no sequence of proposals can upgrade a rejection", () => {
    fc.assert(
      fc.property(
        fc.array(
          fc.constantFrom<VerifierDecision>("approved", "revised", "rejected"),
          { maxLength: 8 }
        ),
        (proposals) => {
          let decision: VerifierDecision = "rejected";
          for (const proposed of proposals) {
            decision = guardVerifierDecision(decision, proposed).decision;
            expect(decision).toBe("rejected");
          }
          expect(isRejectionFinal(decision)).toBe(true);
        }
      ),
      { numRuns: 300, seed: 20261024 }
    );
  });
});

describe("HERMAS approval gate — Property 25 (message prioritization)", () => {
  // Feature: professional-ai-harness, Property 25: Message prioritization follows L3 > L2 > L1 > L0
  test("pending messages are ordered by descending autonomy level", () => {
    fc.assert(
      fc.property(fc.array(pendingMessageArb, { maxLength: 20 }), (messages) => {
        const before = messages.map((m) => m.id);
        const ordered = prioritizeMessages(messages);

        expect(ordered).toHaveLength(messages.length);

        // Descending autonomy — L3 first, L0 last, never the other way round.
        for (let i = 1; i < ordered.length; i += 1) {
          expect(
            AUTONOMY_RANK[ordered[i - 1].autonomyLevel]
          ).toBeGreaterThanOrEqual(AUTONOMY_RANK[ordered[i].autonomyLevel]);
        }

        // Prioritization reorders, it never drops or duplicates a message.
        expect([...ordered].map((m) => m.id).sort()).toEqual([...before].sort());

        // The caller's array is not mutated.
        expect(messages.map((m) => m.id)).toEqual(before);

        // Messages of the same level keep their relative order.
        for (const level of ["L3", "L2", "L1", "L0"] as AutonomyLevel[]) {
          const inOrder = ordered
            .filter((m) => m.autonomyLevel === level)
            .map((m) => m.id);
          const original = messages
            .filter((m) => m.autonomyLevel === level)
            .map((m) => m.id);
          expect(inOrder).toEqual(original);
        }
      }),
      { numRuns: 200, seed: 20261025 }
    );
  });
});
