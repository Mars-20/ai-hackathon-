// ─────────────────────────────────────────────────────────────────────────────
// HERMAS — Orchestrator: Property-Based Tests
// Spec: Professional AI Harness  |  Requirements: 2.7, 2.8, 2.9
//
// Property 4: Verifier rejection is final — HERMAS cannot override or bypass it.
// Property 7: Budget and usage threshold alerts fire at ≥80% of the limit.
// ─────────────────────────────────────────────────────────────────────────────

import * as fc from "fast-check";
import { describe, expect, test, vi } from "vitest";

// The orchestrator pulls the registry in, and the registry reaches for the
// server-only Supabase client at module load. Every port the orchestrator
// uses is injected below, so the client itself is never used.
vi.mock("@/lib/supabase/server", () => ({
  createServerSupabaseClient: () => ({}),
  createServiceRoleClient: () => ({}),
}));

import {
  APPROVAL_AUDIT_TYPES,
  type AuditEntry,
  type AuditRecord,
  type AuditRecorder,
} from "@/lib/hermas/approval-gate";
import {
  HermasOrchestrator,
  shouldFireBudgetAlert,
  type HermasNotification,
} from "@/lib/hermas/orchestrator";
import {
  HERMAS_HARD_LIMITS,
  type L3Action,
  type UserRequest,
} from "@/lib/hermas/types";
import type { PackSummary } from "@/lib/registry/types";

// ── Fake audit trail ─────────────────────────────────────────────────────────

class FakeAuditRecorder implements AuditRecorder {
  readonly entries: Array<AuditEntry & { id: string }> = [];

  async record(entry: AuditEntry): Promise<{ id: string }> {
    const id = `audit-${this.entries.length + 1}`;
    this.entries.push({ ...entry, id });
    return { id };
  }

  async find(actionType: string, entityId: string): Promise<AuditRecord[]> {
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
}

// ── Fixtures ─────────────────────────────────────────────────────────────────

const PACK: PackSummary = {
  id: "validation-copilot",
  name: "Validation Copilot",
  version: "1.0.0",
  status: "active",
  capabilities: ["market_research"],
  autonomyLevel: "L2",
  enabled: true,
};

const REQUEST: UserRequest = {
  workspaceId: "workspace-1",
  userId: "user-1",
  content: "Research the market for my idea",
  locale: "en",
  sessionId: "session-1",
};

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
  // The action always belongs to the requesting workspace and user: a pack may
  // propose an action, but it may not choose the tenant or the actor.
  workspaceId: fc.constant(REQUEST.workspaceId),
  requestedBy: fc.constant(REQUEST.userId),
});

describe("HERMAS orchestrator — Property 4 (verifier rejection is final)", () => {
  // Feature: professional-ai-harness, Property 4: Verifier rejection is final
  test("a rejected pack result never reaches the user nor triggers an L3 action", async () => {
    await fc.assert(
      fc.asyncProperty(l3ActionArb, async (action) => {
        const audit = new FakeAuditRecorder();
        const notifications: HermasNotification[] = [];

        const orchestrator = new HermasOrchestrator({
          classifyIntent: async () => ({ intent: "market_research" }),
          listWorkspacePacks: async () => [PACK],
          listInstalledPacks: async () => [],
          runPack: async () => ({
            packId: PACK.id,
            success: true,
            content: "REJECTED-PACK-OUTPUT",
            autonomyLevel: "L2",
            latencyMs: 1,
            verifierDecision: "rejected",
            l3Actions: [action],
          }),
          recordTrace: async () => "trace-1",
          notify: (n) => {
            notifications.push(n);
          },
          audit,
        });

        const response = await orchestrator.dispatch(REQUEST);

        // The rejected output never reaches the user.
        expect(response.content).not.toContain("REJECTED-PACK-OUTPUT");
        expect(response.packUsed).not.toContain(PACK.id);
        expect(response.dispatchFailed).toBeUndefined();

        // And its L3 action is never raised for approval — a rejected output
        // may not trigger an external action.
        expect(response.pendingApprovals ?? []).toHaveLength(0);
        // The delegation is still recorded, but a rejected result must never
        // reach the L3 approval trail.
        expect(audit.entries.map((entry) => entry.actionType)).not.toContain(
          APPROVAL_AUDIT_TYPES.L3_REQUESTED,
        );
      }),
      { numRuns: 300, seed: 20261026 }
    );
  });

  // Feature: professional-ai-harness, Property 4: Verifier rejection is final
  test("an accepted pack result does raise an audited approval request", async () => {
    await fc.assert(
      fc.asyncProperty(l3ActionArb, async (action) => {
        const audit = new FakeAuditRecorder();

        const orchestrator = new HermasOrchestrator({
          classifyIntent: async () => ({ intent: "market_research" }),
          listWorkspacePacks: async () => [PACK],
          listInstalledPacks: async () => [],
          runPack: async () => ({
            packId: PACK.id,
            success: true,
            content: "ACCEPTED-PACK-OUTPUT",
            autonomyLevel: "L2",
            latencyMs: 1,
            verifierDecision: "approved",
            l3Actions: [action],
          }),
          recordTrace: async () => "trace-1",
          notify: () => undefined,
          audit,
        });

        const response = await orchestrator.dispatch(REQUEST);

        // The accepted output does reach the user…
        expect(response.content).toContain("ACCEPTED-PACK-OUTPUT");
        expect(response.packUsed).toContain(PACK.id);

        // …and the L3 action is raised for approval, recorded in the trail
        // before the user ever sees it.
        expect(response.pendingApprovals).toHaveLength(1);
        expect(response.pendingApprovals?.[0].actionId).toBe(action.id);
        expect(response.pendingApprovals?.[0].description).toBe(action.description);
        expect(response.pendingApprovals?.[0].packName).toBe(action.packName);
        expect(response.pendingApprovals?.[0].autonomyLevel).toBe("L3");

        const l3Entry = audit.entries.find(
          (entry) => entry.actionType === APPROVAL_AUDIT_TYPES.L3_REQUESTED,
        );
        expect(l3Entry).toBeDefined();
        expect(l3Entry?.entityId).toBe(action.id);
      }),
      { numRuns: 300, seed: 20261027 }
    );
  });

  // Feature: professional-ai-harness, Property 4: an L3 action belongs to the
  // workspace that asked for it. A Pack may propose an action, but it may not
  // choose the tenant or the actor.
  test("an action proposed for another workspace never reaches the approval trail", async () => {
    const audit = new FakeAuditRecorder();
    const notifications: HermasNotification[] = [];

    const foreignAction: L3Action = {
      id: "foreign01",
      packId: PACK.id,
      packName: PACK.name,
      description: "Send a message on behalf of another tenant",
      autonomyLevel: "L3",
      payload: {},
      workspaceId: "another-workspace",
      requestedBy: "another-user",
    };

    const orchestrator = new HermasOrchestrator({
      classifyIntent: async () => ({ intent: "market_research" }),
      listWorkspacePacks: async () => [PACK],
      listInstalledPacks: async () => [],
      runPack: async () => ({
        packId: PACK.id,
        success: true,
        content: "ACCEPTED-PACK-OUTPUT",
        autonomyLevel: "L2",
        latencyMs: 1,
        verifierDecision: "approved",
        l3Actions: [foreignAction],
      }),
      recordTrace: async () => "trace-1",
      notify: (n) => {
        notifications.push(n);
      },
      audit,
    });

    const response = await orchestrator.dispatch(REQUEST);

    // The user is never asked to approve an action of another tenant…
    expect(response.pendingApprovals ?? []).toHaveLength(0);
    // …and the action never reaches the audit trail.
    expect(
      audit.entries.map((entry) => entry.actionType),
    ).not.toContain(APPROVAL_AUDIT_TYPES.L3_REQUESTED);
    // The owner of the request is told that the action was discarded.
    expect(
      notifications.some(
        (n) =>
          n.workspaceId === REQUEST.workspaceId &&
          n.payload?.error === "workspace_mismatch",
      ),
    ).toBe(true);
  });
});

describe("HERMAS orchestrator — dispatch result semantics", () => {
  const createOrchestrator = (runPack: () => Promise<{
    packId: string;
    success: boolean;
    content: string;
    autonomyLevel: "L2";
    latencyMs: number;
    verifierDecision?: "approved" | "rejected";
  }>) =>
    new HermasOrchestrator({
      classifyIntent: async () => ({ intent: "market_research" }),
      listWorkspacePacks: async () => [PACK],
      listInstalledPacks: async () => [],
      runPack,
      recordTrace: async () => "trace-1",
      audit: new FakeAuditRecorder(),
    });

  test.each(["", "   ", "\n\t", undefined])(
    "treats a successful Pack with unusable content %j as failed dispatch",
    async (content) => {
      const orchestrator = createOrchestrator(async () => ({
        packId: PACK.id,
        success: true,
        content: content as string,
        autonomyLevel: "L2",
        latencyMs: 1,
      }));

      const response = await orchestrator.dispatch(REQUEST);

      expect(response.content).toContain("could not be completed");
      expect(response.dispatchFailed).toBe(true);
      expect(response.packUsed).toEqual([PACK.id]);
    }
  );

  test("preserves a non-empty accepted answer as a usable result", async () => {
    const orchestrator = createOrchestrator(async () => ({
      packId: PACK.id,
      success: true,
      content: "Market evidence is mixed.",
      autonomyLevel: "L2",
      latencyMs: 1,
      verifierDecision: "approved",
    }));

    const response = await orchestrator.dispatch(REQUEST);

    expect(response.content).toBe("Market evidence is mixed.");
    expect(response.dispatchFailed).toBeUndefined();
    expect(response.packUsed).toEqual([PACK.id]);
  });

  test("keeps verifier rejection final instead of falling back", async () => {
    const orchestrator = createOrchestrator(async () => ({
      packId: PACK.id,
      success: true,
      content: "Rejected evidence must not be shown.",
      autonomyLevel: "L2",
      latencyMs: 1,
      verifierDecision: "rejected",
    }));

    const response = await orchestrator.dispatch(REQUEST);

    expect(response.content).toContain("did not pass verification");
    expect(response.content).not.toContain("Rejected evidence");
    expect(response.dispatchFailed).toBeUndefined();
  });
});

describe("HERMAS orchestrator — Property 7 (budget threshold alert)", () => {
  // Feature: professional-ai-harness, Property 7: Budget and usage threshold alerts fire at ≥80% of limit
  test("the budget alert fires exactly at 80% of the configured limit", () => {
    fc.assert(
      fc.property(
        fc.constantFrom(0.25, 0.5, 1, 2, 4, 8, 10, 16, 100),
        fc
          .double({ min: 0, max: 1.2, noNaN: true })
          .map((r) => Math.round(r * 10000) / 10000),
        (limit, ratio) => {
          const current = limit * ratio;
          const expected = ratio >= HERMAS_HARD_LIMITS.BUDGET_WARNING_THRESHOLD;
          expect(shouldFireBudgetAlert(current, limit)).toBe(expected);
        }
      ),
      { numRuns: 200, seed: 20261028 }
    );
  });

  // Feature: professional-ai-harness, Property 7: Budget and usage threshold alerts fire at ≥80% of limit
  test("a non-positive limit never fires the alert, however large the cost", () => {
    fc.assert(
      fc.property(
        fc.double({ min: -1000, max: 0, noNaN: true }),
        fc.double({ min: 0, max: 100000, noNaN: true }),
        (limit, current) => {
          expect(shouldFireBudgetAlert(current, limit)).toBe(false);
        }
      ),
      { numRuns: 200, seed: 20261029 }
    );
  });

  test("a non-finite cost or limit never fires the alert", () => {
    expect(shouldFireBudgetAlert(Number.NaN, 1)).toBe(false);
    expect(shouldFireBudgetAlert(1, Number.NaN)).toBe(false);
    expect(shouldFireBudgetAlert(Number.POSITIVE_INFINITY, 1)).toBe(false);
    expect(shouldFireBudgetAlert(1, Number.POSITIVE_INFINITY)).toBe(false);
  });
});
