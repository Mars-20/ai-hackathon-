// ─────────────────────────────────────────────────────────────────────────────
// HERMAS — Phase 3 checkpoint (task 3.10)
//
// The four checkpoint claims from tasks.md:
//   1. a single-Pack dispatch completes in <= 2 s
//   2. a multi-Pack dispatch completes in <= 10 s
//   3. an L3 action never executes without an explicit approval
//   4. a Verifier rejection is never cancelled
// ─────────────────────────────────────────────────────────────────────────────

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The orchestrator imports the skill-pack registry at module scope, and the
// registry imports the server-only Supabase client. Under vitest the
// `server-only` package throws, so the client module is replaced.
vi.mock("@/lib/supabase/server", () => ({
  createServerSupabaseClient: () => ({}),
  createServiceRoleClient: () => ({}),
}));

import {
  HermasOrchestrator,
  partialResultWarning,
  verifierRejectionMessage,
  type HermasTraceEvent,
} from "@/lib/hermas/orchestrator";
import {
  guardVerifierDecision,
  type AuditEntry,
  type AuditRecord,
  type AuditRecorder,
} from "@/lib/hermas/approval-gate";
import {
  HERMAS_HARD_LIMITS,
  type L3Action,
  type PackResult,
  type UserRequest,
} from "@/lib/hermas/types";
import { type PackSummary } from "@/lib/registry/types";
import * as HermasTypes from "@/lib/hermas/types";

// ── Fixtures ─────────────────────────────────────────────────────────────────

class FakeAuditRecorder implements AuditRecorder {
  readonly entries: AuditEntry[] = [];

  async record(entry: AuditEntry): Promise<{ id: string }> {
    this.entries.push(entry);
    return { id: `audit-${this.entries.length}` };
  }

  async find(actionType: string, entityId: string): Promise<AuditRecord[]> {
    return this.entries
      .filter(
        (entry) =>
          entry.actionType === actionType && entry.entityId === entityId
      )
      .map((entry, index) => ({
        id: `audit-${index + 1}`,
        actionType: entry.actionType,
        entityId: entry.entityId,
        packId: entry.packId,
        payload: entry.payload,
      }));
  }

  types(): string[] {
    return this.entries.map((entry) => entry.actionType);
  }
}

const PACK_ONE: PackSummary = {
  id: "validation-copilot",
  name: "Validation Copilot",
  version: "1.0.0",
  status: "active",
  capabilities: ["market_research"],
  autonomyLevel: "L2",
  enabled: true,
};

const PACK_TWO: PackSummary = {
  id: "business-health",
  name: "Business Health",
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

function l3Action(packId: string): L3Action {
  return {
    id: `l3-${packId}`,
    packId,
    packName: packId,
    description: `Send the outreach email produced by ${packId}`,
    autonomyLevel: "L3",
    workspaceId: REQUEST.workspaceId,
    requestedBy: REQUEST.userId,
  };
}

/**
 * Lets every pending microtask run.
 *
 * `vi.advanceTimersByTimeAsync(0)` is not guaranteed to drain the whole
 * promise chain, and the delegation deadline only starts ticking once the
 * classification and selection phase has settled — so the chain is flushed
 * explicitly before any clock is advanced.
 */
async function flushMicrotasks(): Promise<void> {
  for (let i = 0; i < 50; i += 1) {
    await Promise.resolve();
  }
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

// ── Checkpoint 1 — single-Pack dispatch completes in <= 2 s ──────────────────

describe("HERMAS checkpoint — single-Pack dispatch deadline", () => {
  it("settles within the 2 second delegation limit and never leaves the user with an empty reply", async () => {
    const audit = new FakeAuditRecorder();
    const orchestrator = new HermasOrchestrator({
      classifyIntent: async () => ({ intent: "market_research" }),
      listWorkspacePacks: async () => [PACK_ONE],
      listInstalledPacks: async () => [],
      // The Pack never answers.
      runPack: () => new Promise<PackResult>(() => undefined),
      recordTrace: async () => "trace-1",
      notify: () => undefined,
      audit,
    });

    let settled = false;
    const promise = orchestrator
      .dispatch(REQUEST)
      .then((response) => {
        settled = true;
        return response;
      });

    await vi.advanceTimersByTimeAsync(0);
    await flushMicrotasks();

    await vi.advanceTimersByTimeAsync(
      HERMAS_HARD_LIMITS.DELEGATION_TIMEOUT_MS - 1
    );
    expect(settled).toBe(false);

    await vi.advanceTimersByTimeAsync(2);
    const response = await promise;

    expect(settled).toBe(true);
    expect(response.dispatchFailed).toBe(true);
    // The Pack never produced anything, so it is not listed as used.
    expect(response.packUsed).toEqual([]);
    // The user is told what happened rather than receiving an empty reply.
    expect(response.content.length).toBeGreaterThan(0);
  });
});

// ── Checkpoint 2 — multi-Pack dispatch completes in <= 10 s ──────────────────

describe("HERMAS checkpoint — multi-Pack dispatch deadline", () => {
  it("settles within the 10 second multi-Pack limit and returns the partial result with a warning", async () => {
    const audit = new FakeAuditRecorder();
    const orchestrator = new HermasOrchestrator({
      classifyIntent: async () => ({ intent: "market_research" }),
      listWorkspacePacks: async () => [PACK_ONE, PACK_TWO],
      listInstalledPacks: async () => [],
      // The per-Pack deadline is relaxed so the 10 second multi-Pack deadline
      // is what actually stops the run.
      limits: { DELEGATION_TIMEOUT_MS: 30_000 },
      runPack: async (packId) => {
        if (packId === PACK_ONE.id) {
          await new Promise((resolve) => setTimeout(resolve, 1000));
          return {
            packId,
            success: true,
            content: "PACK-ONE-OUTPUT",
            autonomyLevel: "L2" as const,
            latencyMs: 1000,
          };
        }
        return new Promise<PackResult>(() => undefined);
      },
      recordTrace: async () => "trace-1",
      notify: () => undefined,
      audit,
    });

    let settled = false;
    const promise = orchestrator
      .dispatch(REQUEST)
      .then((response) => {
        settled = true;
        return response;
      });

    await vi.advanceTimersByTimeAsync(0);
    await flushMicrotasks();

    await vi.advanceTimersByTimeAsync(
      HERMAS_HARD_LIMITS.MULTI_PACK_TIMEOUT_MS - 1
    );
    expect(settled).toBe(false);

    await vi.advanceTimersByTimeAsync(2);
    const response = await promise;

    expect(settled).toBe(true);
    // The Pack that did answer is reported.
    expect(response.content).toContain("PACK-ONE-OUTPUT");
    expect(response.packUsed).toContain(PACK_ONE.id);
    // The user is told the answer is only partial (design case 2).
    expect(response.content).toContain(partialResultWarning("en"));
  });
});

// ── Checkpoint 3 — L3 actions never execute without approval ────────────────

describe("HERMAS checkpoint — L3 approval gate", () => {
  it("records the approval request in the audit trail and grants nothing by itself", async () => {
    const audit = new FakeAuditRecorder();
    const action = l3Action(PACK_ONE.id);
    const orchestrator = new HermasOrchestrator({
      classifyIntent: async () => ({ intent: "market_research" }),
      listWorkspacePacks: async () => [PACK_ONE],
      listInstalledPacks: async () => [],
      runPack: async (packId) => ({
        packId,
        success: true,
        content: "PACK-OUTPUT",
        autonomyLevel: "L2" as const,
        latencyMs: 1,
        l3Actions: [l3Action(packId)],
      }),
      recordTrace: async () => "trace-1",
      notify: () => undefined,
      audit,
    });

    const response = await orchestrator.dispatch(REQUEST);

    // The request is in the trail before the user ever sees it. The trail also
    // carries the delegation and the decision that the wiring added (tasks.md
    // 11.1), so the L3 request is looked up by its own action type.
    const l3Entry = audit.entries.find(
      (entry) =>
        entry.actionType === HermasTypes.HERMAS_AUDIT_ACTION_TYPES.L3_REQUESTED,
    );
    expect(l3Entry).toBeDefined();
    expect(l3Entry?.entityId).toBe(action.id);
    expect(l3Entry?.packId).toBe(PACK_ONE.id);
    expect(l3Entry?.payload).toMatchObject({
      description: action.description,
      packName: action.packName,
      autonomyLevel: "L3",
    });

    // Nothing was granted, so nothing may run.
    expect(audit.types()).not.toContain(HermasTypes.HERMAS_AUDIT_ACTION_TYPES.L3_GRANTED);
    expect(audit.types()).not.toContain(HermasTypes.HERMAS_AUDIT_ACTION_TYPES.L3_DENIED);

    // The request carries the action description, the Pack name and the
    // autonomy level (Req 2.5).
    expect(response.pendingApprovals).toHaveLength(1);
    expect(response.pendingApprovals?.[0]).toMatchObject({
      packId: PACK_ONE.id,
      packName: action.packName,
      description: action.description,
      autonomyLevel: "L3",
    });
  });
});

// ── Checkpoint 4 — a Verifier rejection is never cancelled ──────────────────

describe("HERMAS checkpoint — Verifier rejection is final", () => {
  it("keeps the rejected output away from the user and never raises its L3 actions", async () => {
    const audit = new FakeAuditRecorder();
    const orchestrator = new HermasOrchestrator({
      classifyIntent: async () => ({ intent: "market_research" }),
      listWorkspacePacks: async () => [PACK_ONE],
      listInstalledPacks: async () => [],
      runPack: async (packId) => ({
        packId,
        success: true,
        content: "REJECTED-OUTPUT",
        autonomyLevel: "L2" as const,
        latencyMs: 1,
        verifierDecision: "rejected" as const,
        l3Actions: [l3Action(packId)],
      }),
      recordTrace: async () => "trace-1",
      notify: () => undefined,
      audit,
    });

    const response = await orchestrator.dispatch(REQUEST);

    // The rejected output never reaches the user.
    expect(response.content).not.toContain("REJECTED-OUTPUT");
    expect(response.content).toBe(verifierRejectionMessage("en"));
    expect(response.packUsed).toEqual([]);

    // A rejected result may not trigger an external action either.
    expect(response.pendingApprovals).toBeUndefined();
    // The delegation itself is still recorded, but a rejected result must
    // never reach the L3 approval trail.
    expect(audit.types()).not.toContain(
      HermasTypes.HERMAS_AUDIT_ACTION_TYPES.L3_REQUESTED,
    );
    expect(audit.types()).not.toContain(
      HermasTypes.HERMAS_AUDIT_ACTION_TYPES.L3_GRANTED,
    );
    expect(audit.types()).not.toContain(
      HermasTypes.HERMAS_AUDIT_ACTION_TYPES.L3_DENIED,
    );

    // And no proposal can upgrade the rejection (Req 2.9).
    expect(guardVerifierDecision("rejected", "approved").decision).toBe(
      "rejected"
    );
    expect(guardVerifierDecision("rejected", "approved").overridden).toBe(true);
  });
});

// ── Dispatch failure deadline (Req 2.10) ─────────────────────────────────────

describe("HERMAS checkpoint — dispatch failure deadline", () => {
  it("tells the user and records the failure when no Pack can be reached within 5 seconds", async () => {
    const traces: HermasTraceEvent[] = [];
    const orchestrator = new HermasOrchestrator({
      // The classifier never answers, so HERMAS cannot even select a Pack.
      classifyIntent: () => new Promise(() => undefined),
      listWorkspacePacks: async () => [PACK_ONE],
      listInstalledPacks: async () => [],
      runPack: async () => {
        throw new Error("the Pack must never run");
      },
      recordTrace: async (event) => {
        traces.push(event);
        return "trace-1";
      },
      notify: () => undefined,
      audit: new FakeAuditRecorder(),
    });

    let settled = false;
    const promise = orchestrator
      .dispatch(REQUEST)
      .then((response) => {
        settled = true;
        return response;
      });

    await vi.advanceTimersByTimeAsync(0);
    await flushMicrotasks();

    await vi.advanceTimersByTimeAsync(
      HERMAS_HARD_LIMITS.DISPATCH_FAILURE_TIMEOUT_MS - 1
    );
    expect(settled).toBe(false);

    await vi.advanceTimersByTimeAsync(2);
    const response = await promise;

    expect(settled).toBe(true);
    expect(response.timedOut).toBe(true);
    expect(response.content.length).toBeGreaterThan(0);
    expect(
      traces.some(
        (event) => event.eventType === HermasTypes.HERMAS_TRACE_EVENT_TYPES.DISPATCH_TIMEOUT
      )
    ).toBe(true);
  });
});
