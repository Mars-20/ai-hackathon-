import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";

vi.mock("server-only", () => ({}));

import { defaultTools, handleToolAction, markServiceRoleClient } from "@/lib/assistant/http";
import type { AssistantHttpContext } from "@/lib/assistant/http";
import { resetRateLimitForTests } from "@/lib/rate-limit";
import {
  deterministicOfPersistedArgs,
  packToolArgsForPersist,
  shapePersistedToolCard,
  shapeToolCard,
  unpackPersistedToolArgs,
  type DeterministicPayload,
} from "@/lib/assistant/cards";
import { createSignedProposalContent } from "@/lib/assistant/proposal-integrity";

beforeAll(() => vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "assistant-test-signing-key"));
afterAll(() => vi.unstubAllEnvs());

// Project C — interactive action cards: retry failed tools, confirm
// destructive tools before execution, undo additive tools.

const UID = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";
const CONV = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const MEMO_ID = "69fa5f74-1a2b-4c3d-8e4f-69fa5f741a2b";
const EXP_ID = "dead10cc-5bee-4a11-9c22-feedface1234";
const STARTUP_ID = "55555555-5555-4355-8555-555555555555";
const M_FAIL_1 = "66666666-6666-4666-8666-666666666666";
const M_OK_1 = "77777777-7777-4777-8777-777777777777";
const M_FAIL_2 = "88888888-8888-4888-8888-888888888888";
const M_PROP_1 = "99999999-9999-4999-8999-999999999999";
const M_PROP_2 = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbc";
const M_OK_2 = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const M_OK_3 = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const M_OK_4 = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
const M_OK_5 = "ffffffff-ffff-4fff-8fff-ffffffffffff";
const M_FAIL_3 = "12345678-1234-4234-8234-1234567890ab";

interface Row {
  [k: string]: unknown;
}

interface FakeDb {
  conversations: Row[];
  messages: Row[];
  memories: Row[];
  experiments: Row[];
  startups: Row[];
  trace: Row[];
  /** Per-family daily usage rows (assistant_tool_quota shape). */
  quotas: Row[];
  failAssistantMessageUpdates?: boolean;
}

class FQ {
  private filters: Array<{ col: string; val: unknown }> = [];
  private updatePatch: Row | null = null;
  private insertRows: Row[] | null = null;
  private isDelete = false;
  constructor(
    private db: FakeDb,
    private table: string
  ) {}
  private src(): Row[] {
    switch (this.table) {
      case "assistant_conversations":
        return this.db.conversations;
      case "assistant_messages":
        return this.db.messages;
      case "companion_memory":
        return this.db.memories;
      case "experiments":
        return this.db.experiments;
      case "startups":
        return this.db.startups;
      case "assistant_tool_quota":
        return this.db.quotas;
      default:
        return this.db.trace;
    }
  }
  select(): this {
    return this;
  }
  eq(col: string, val: unknown): this {
    this.filters.push({ col, val });
    return this;
  }
  order(): this {
    return this;
  }
  limit(): this {
    return this;
  }
  private rows(): Row[] {
    return this.src().filter((r) => this.filters.every((f) => r[f.col] === f.val));
  }
  private applyUpdate(): Row[] {
    const rows = this.rows();
    for (const r of rows) Object.assign(r, this.updatePatch);
    return rows;
  }
  async maybeSingle(): Promise<{ data: Row | null; error: null }> {
    const rows = this.updatePatch ? this.applyUpdate() : this.rows();
    // PostgREST responses are serialized snapshots, not shared references to
    // the in-memory DB row. Return a copy so concurrent request mocks cannot
    // observe another query's atomic update by object aliasing.
    return { data: rows[0] ? { ...rows[0] } : null, error: null };
  }
  insert(rows: Row | Row[]): this {
    this.insertRows = Array.isArray(rows) ? rows : [rows];
    return this;
  }
  update(patch: Row): this {
    this.updatePatch = patch;
    return this;
  }
  delete(): this {
    this.isDelete = true;
    return this;
  }
  then(resolve: (v: { data: Row[] | null; error: { message: string } | null }) => unknown): unknown {
    if (this.insertRows) {
      for (const r of this.insertRows) this.src().push({ ...r });
      return resolve({ data: this.insertRows, error: null });
    }
    if (this.updatePatch) {
      if (this.table === "assistant_messages" && this.db.failAssistantMessageUpdates) {
        return resolve({ data: null, error: { message: "simulated result persistence failure" } });
      }
      const rows = this.applyUpdate();
      return resolve({ data: rows, error: null });
    }
    if (this.isDelete) {
      const src = this.src();
      for (const r of this.rows()) {
        const ix = src.indexOf(r);
        if (ix >= 0) src.splice(ix, 1);
      }
      return resolve({ data: [], error: null });
    }
    return resolve({ data: this.rows().map((row) => ({ ...row })), error: null });
  }
}

function makeCtx(
  db: Partial<FakeDb>,
  tools?: AssistantHttpContext["tools"]
): { ctx: AssistantHttpContext; full: FakeDb } {
  const full: FakeDb = {
    conversations: [],
    messages: [],
    memories: [],
    experiments: [],
    startups: [],
    trace: [],
    quotas: [],
    ...db,
  };
  // db/admin are DISTINCT objects over the same FakeDb (prod: user-scoped vs
  // service-role). Only admin is registered: any traceTool(ctx.db) misuse
  // throws at runtime instead of RLS-silencing the write.
  const makeClient = () =>
    ({
      from: (table: string) => new FQ(full, table),
      rpc: async (name: string, params: Row) => {
        if (name === "claim_assistant_action") {
          const row = full.messages.find((message) =>
            message.id === params.p_message_id &&
            message.role === "tool" &&
            message.content === params.p_expected_content &&
            JSON.stringify(message.tool_args ?? null) === JSON.stringify(params.p_expected_tool_args ?? null)
          );
          if (!row || !String(params.p_expected_content).startsWith("PROPOSED_ACTION: ") ||
              !String(params.p_claim_content).startsWith("ACTION_CONFIRMING:")) {
            return { data: false, error: null };
          }
          row.content = params.p_claim_content;
          return { data: true, error: null };
        }
        if (name === "consume_tool_family") {
          const family = String(params.p_family);
          const max = Number(params.p_max);
          const today = new Date().toISOString().slice(0, 10);
          let row = full.quotas.find(
            (q) => q.user_id === params.p_user && q.family === family && q.day === today
          );
          if (!row) {
            row = { user_id: params.p_user, family, day: today, used_count: 0 };
            full.quotas.push(row);
          }
          const used = Number(row.used_count);
          if (used >= max) return { data: [{ allowed: false, used }], error: null };
          row.used_count = used + 1;
          return { data: [{ allowed: true, used: used + 1 }], error: null };
        }
        return { data: null, error: new Error(`unknown rpc ${name}`) };
      },
    }) as unknown as SupabaseClient;
  const client = makeClient();
  const admin = markServiceRoleClient(makeClient());
  const ctx: AssistantHttpContext = {
    userId: UID,
    db: client,
    admin,
    entitlement: "subscribed",
    quotaMax: 50,
    tools:
      tools ??
      ({} as unknown as NonNullable<AssistantHttpContext["tools"]>),
  };
  return { ctx, full };
}

function ownedConv(userId: string = UID): Row {
  return { id: CONV, user_id: userId, title: "t" };
}

async function body(res: Response): Promise<{ status: number; json: Row }> {
  return { status: res.status, json: (await res.json()) as Row };
}

describe("retry failed tool rows", () => {
  const failedSaveRow = (): Row => ({
    id: M_FAIL_1,
    conversation_id: CONV,
    role: "tool",
    content: "Action failed: boom — you can retry this action.",
    tool_name: "save_memory",
    tool_args: { kind: "fact", value: "HQ in Riyadh" },
  });

  it("re-executes a failed save_memory and persists a new success row (no quota)", async () => {
    const { ctx, full } = makeCtx(
      { conversations: [ownedConv()], messages: [failedSaveRow()] },
      {
        saveMemory: async () => ({ id: MEMO_ID }),
      } as unknown as NonNullable<AssistantHttpContext["tools"]>
    );
    const res = await handleToolAction(ctx, { action: "retry", message_id: M_FAIL_1 });
    const { status, json } = await body(res);
    expect(status).toBe(200);
    expect((json.card as Row).result_summary).toBe(`Saved to memory (${MEMO_ID})`);
    // New row appended; the failed row stays as audit history.
    expect(full.messages).toHaveLength(2);
    expect(full.trace.filter((t) => t.event_type === "tool_result")).toHaveLength(1);
  });

  it("rejects retry of a non-failed row with 409", async () => {
    const { ctx } = makeCtx({
      conversations: [ownedConv()],
      messages: [
        {
          id: M_OK_1,
          conversation_id: CONV,
          role: "tool",
          content: `Saved to memory (${MEMO_ID})`,
          tool_name: "save_memory",
          tool_args: { kind: "fact", value: "x" },
        },
      ],
    });
    const res = await handleToolAction(ctx, { action: "retry", message_id: M_OK_1 });
    expect(res.status).toBe(409);
  });

  it("rejects another user's row with 403", async () => {
    const { ctx } = makeCtx({
      conversations: [ownedConv(OTHER)],
      messages: [{ ...failedSaveRow(), conversation_id: CONV }],
    });
    const res = await handleToolAction(ctx, { action: "retry", message_id: M_FAIL_1 });
    expect(res.status).toBe(403);
  });

  it("returns 404 for an unknown message id", async () => {
    const { ctx } = makeCtx({ conversations: [ownedConv()] });
    const res = await handleToolAction(ctx, { action: "retry", message_id: MEMO_ID });
    expect(res.status).toBe(404);
  });

  it("retry refuses a failed update_experiment with 422 NOT_DESTRUCTIVE (executor never runs)", async () => {
    // Task 6b: destructive tools execute ONLY via the confirm path — the
    // retry path refusing them is the symmetric half (spec §5 L2 closure).
    // Replaces the pre-6b test that asserted direct re-execution.
    resetRateLimitForTests();
    let calls = 0;
    const { ctx } = makeCtx(
      {
        conversations: [ownedConv()],
        messages: [
          {
            id: M_FAIL_2,
            conversation_id: CONV,
            role: "tool",
            content: "Action failed: RPC down — you can retry this action.",
            tool_name: "update_experiment",
            tool_args: { experiment_id: EXP_ID, patch: { status: "running" } },
          },
        ],
      },
      {
        updateExperiment: async () => {
          calls++;
          return { id: EXP_ID };
        },
      } as unknown as NonNullable<AssistantHttpContext["tools"]>
    );
    const res = await handleToolAction(ctx, { action: "retry", message_id: M_FAIL_2 });
    const { status, json } = await body(res);
    expect(status).toBe(422);
    expect(json.code).toBe("NOT_DESTRUCTIVE");
    expect(calls).toBe(0);
  });

  it("retry refuses a PROPOSED (non-failed) update_experiment with 422 NOT_DESTRUCTIVE", async () => {
    // Refusal sits BEFORE the FAILED_PREFIX check, so even a proposal row
    // names the destructive reason (NOT_DESTRUCTIVE), not NOT_FAILED.
    resetRateLimitForTests();
    let calls = 0;
    const { ctx } = makeCtx(
      {
        conversations: [ownedConv()],
        messages: [
          {
            id: M_PROP_1,
            conversation_id: CONV,
            role: "tool",
            content: "PROPOSED_ACTION: Update experiment to running",
            tool_name: "update_experiment",
            tool_args: { experiment_id: EXP_ID, patch: { status: "running" } },
          },
        ],
      },
      {
        updateExperiment: async () => {
          calls++;
          return { id: EXP_ID };
        },
      } as unknown as NonNullable<AssistantHttpContext["tools"]>
    );
    const res = await handleToolAction(ctx, { action: "retry", message_id: M_PROP_1 });
    const { status, json } = await body(res);
    expect(status).toBe(422);
    expect(json.code).toBe("NOT_DESTRUCTIVE");
    expect(calls).toBe(0);
  });
});

describe("confirm destructive proposals", () => {
  const proposalRow = (): Row => ({
    id: M_PROP_1,
    conversation_id: CONV,
    role: "tool",
    content: createSignedProposalContent({
      id: M_PROP_1,
      conversationId: CONV,
      toolName: "update_experiment",
      toolArgs: { experiment_id: EXP_ID, patch: { status: "running" } },
      summary: "Update experiment to running",
    }),
    tool_name: "update_experiment",
    tool_args: { experiment_id: EXP_ID, patch: { status: "running" } },
  });

  it("executes a proposed update_experiment and resolves the proposal row in place", async () => {
    const { ctx, full } = makeCtx(
      { conversations: [ownedConv()], messages: [proposalRow()] },
      {
        updateExperiment: async () => ({ id: EXP_ID }),
      } as unknown as NonNullable<AssistantHttpContext["tools"]>
    );
    const res = await handleToolAction(ctx, { action: "confirm", message_id: M_PROP_1 });
    const { status, json } = await body(res);
    expect(status).toBe(200);
    expect((json.card as Row).result_summary).toBe(`Experiment updated (${EXP_ID})`);
    // Resolved in place: still exactly one row, prefix gone (idempotent by shape).
    expect(full.messages).toHaveLength(1);
    expect(String(full.messages[0].content).startsWith("PROPOSED_ACTION:")).toBe(false);
  });

  it("rejects confirm of a non-destructive tool with 422", async () => {
    const { ctx } = makeCtx({
      conversations: [ownedConv()],
      messages: [
        {
          id: M_PROP_2,
          conversation_id: CONV,
          role: "tool",
          content: "PROPOSED_ACTION: Save memory",
          tool_name: "save_memory",
          tool_args: { kind: "fact", value: "x" },
        },
      ],
    });
    const res = await handleToolAction(ctx, { action: "confirm", message_id: M_PROP_2 });
    expect(res.status).toBe(422);
  });

  it("second confirm of a resolved row is 409 (no double execution)", async () => {
    let calls = 0;
    const { ctx } = makeCtx(
      {
        conversations: [ownedConv()],
        messages: [{ ...proposalRow(), content: `Experiment updated (${EXP_ID})` }],
      },
      {
        updateExperiment: async () => {
          calls++;
          return { id: EXP_ID };
        },
      } as unknown as NonNullable<AssistantHttpContext["tools"]>
    );
    const res = await handleToolAction(ctx, { action: "confirm", message_id: M_PROP_1 });
    expect(res.status).toBe(409);
    expect(calls).toBe(0);
  });

  it("claims a proposal atomically so concurrent confirms execute only once", async () => {
    let calls = 0;
    let releaseExecution!: () => void;
    const executionGate = new Promise<void>((resolve) => {
      releaseExecution = resolve;
    });
    const { ctx, full } = makeCtx(
      { conversations: [ownedConv()], messages: [proposalRow()] },
      {
        updateExperiment: async () => {
          calls++;
          await executionGate;
          return { id: EXP_ID };
        },
      } as unknown as NonNullable<AssistantHttpContext["tools"]>
    );

    const first = handleToolAction(ctx, { action: "confirm", message_id: M_PROP_1 });
    const second = handleToolAction(ctx, { action: "confirm", message_id: M_PROP_1 });
    // Let both handlers attempt their atomic compare-and-set before allowing
    // the single winning executor to complete.
    await Promise.resolve();
    await Promise.resolve();
    releaseExecution();
    const results = await Promise.all([first, second]);

    expect(calls).toBe(1);
    expect(results.map((result) => result.status).sort()).toEqual([200, 409]);
    expect(full.messages[0].content).toBe(`Experiment updated (${EXP_ID})`);
  });

  it("reports outcome unknown and keeps the action claimed if result persistence fails", async () => {
    let calls = 0;
    const { ctx, full } = makeCtx(
      {
        conversations: [ownedConv()],
        messages: [proposalRow()],
        failAssistantMessageUpdates: true,
      },
      {
        updateExperiment: async () => {
          calls++;
          return { id: EXP_ID };
        },
      } as unknown as NonNullable<AssistantHttpContext["tools"]>
    );

    const res = await handleToolAction(ctx, { action: "confirm", message_id: M_PROP_1 });
    const result = (await res.json()) as Row;

    expect(res.status).toBe(502);
    expect(result.code).toBe("ACTION_OUTCOME_UNKNOWN");
    expect(calls).toBe(1);
    expect(String(full.messages[0].content)).toMatch(/^ACTION_CONFIRMING:/);
  });

  it("rejects stored args tampered after the signed proposal was displayed", async () => {
    const { ctx } = makeCtx({
      conversations: [ownedConv()],
      messages: [
        {
          ...proposalRow(),
          tool_args: { experiment_id: "not-a-uuid", patch: { status: "running" } },
        },
      ],
    });
    const res = await handleToolAction(ctx, { action: "confirm", message_id: M_PROP_1 });
    expect(res.status).toBe(409);
    expect((await res.json()).code).toBe("PROPOSAL_INTEGRITY_INVALID");
  });

  it("does not execute a payload changed after the proposal was displayed", async () => {
    let calls = 0;
    const changedProposal = {
      ...proposalRow(),
      tool_args: { experiment_id: EXP_ID, patch: { status: "completed" } },
    };
    const { ctx } = makeCtx(
      { conversations: [ownedConv()], messages: [changedProposal] },
      {
        updateExperiment: async () => {
          calls++;
          return { id: EXP_ID };
        },
      } as unknown as NonNullable<AssistantHttpContext["tools"]>
    );

    const res = await handleToolAction(ctx, { action: "confirm", message_id: M_PROP_1 });

    expect(res.status).toBe(409);
    expect(calls).toBe(0);
  });

  it("does not execute when the stored JSON payload changes during claim", async () => {
    let calls = 0;
    const { ctx, full } = makeCtx(
      { conversations: [ownedConv()], messages: [proposalRow()] },
      {
        updateExperiment: async () => {
          calls++;
          return { id: EXP_ID };
        },
      } as unknown as NonNullable<AssistantHttpContext["tools"]>
    );
    const admin = ctx.admin as unknown as {
      rpc: (name: string, params: Row) => Promise<{ data: unknown; error: unknown }>;
    };
    const originalRpc = admin.rpc.bind(ctx.admin);
    admin.rpc = async (name, params) => {
      if (name === "claim_assistant_action") {
        full.messages[0].tool_args = {
          experiment_id: EXP_ID,
          patch: { status: "completed" },
        };
      }
      return originalRpc(name, params) as Promise<{ data: unknown; error: unknown }>;
    };

    const res = await handleToolAction(ctx, { action: "confirm", message_id: M_PROP_1 });

    expect(res.status).toBe(409);
    expect(calls).toBe(0);
    expect(full.messages[0].content).toBe(proposalRow().content);
  });
});

describe("undo additive tools", () => {
  it("undo save_memory deletes the memory row and marks the card undone", async () => {
    const { ctx, full } = makeCtx({
      conversations: [ownedConv()],
      messages: [
        {
          id: M_OK_2,
          conversation_id: CONV,
          role: "tool",
          content: `Saved to memory (${MEMO_ID})`,
          tool_name: "save_memory",
          tool_args: { kind: "fact", value: "HQ in Riyadh" },
        },
      ],
      memories: [{ id: MEMO_ID, user_id: UID, value: "HQ in Riyadh", status: "approved" }],
    });
    const res = await handleToolAction(ctx, { action: "undo", message_id: M_OK_2 });
    const { status, json } = await body(res);
    expect(status).toBe(200);
    expect(json.undone).toBe(true);
    expect(full.memories).toHaveLength(0);
    expect(String(full.messages[0].content).endsWith(" (undone)")).toBe(true);
  });

  it("undo save_memory never touches another user's memory", async () => {
    const { ctx, full } = makeCtx({
      conversations: [ownedConv()],
      messages: [
        {
          id: M_OK_3,
          conversation_id: CONV,
          role: "tool",
          content: `Saved to memory (${MEMO_ID})`,
          tool_name: "save_memory",
          tool_args: { kind: "fact", value: "x" },
        },
      ],
      memories: [{ id: MEMO_ID, user_id: OTHER, value: "x", status: "approved" }],
    });
    const res = await handleToolAction(ctx, { action: "undo", message_id: M_OK_3 });
    expect(res.status).toBe(404);
    expect(full.memories).toHaveLength(1);
  });

  it("undo create_experiment deletes a still-draft owned experiment", async () => {
    const { ctx, full } = makeCtx({
      conversations: [ownedConv()],
      messages: [
        {
          id: M_OK_4,
          conversation_id: CONV,
          role: "tool",
          content: `Experiment created (${EXP_ID})`,
          tool_name: "create_experiment",
          tool_args: { startup_id: STARTUP_ID, type: "interview", design: {} },
        },
      ],
      startups: [{ id: STARTUP_ID, owner_id: UID, workspace_id: null }],
      experiments: [{ id: EXP_ID, startup_id: STARTUP_ID, status: "draft" }],
    });
    const res = await handleToolAction(ctx, { action: "undo", message_id: M_OK_4 });
    const { status, json } = await body(res);
    expect(status).toBe(200);
    expect(json.undone).toBe(true);
    expect(full.experiments).toHaveLength(0);
  });

  it("undo create_experiment refuses a non-draft experiment with 409", async () => {
    const { ctx, full } = makeCtx({
      conversations: [ownedConv()],
      messages: [
        {
          id: M_OK_5,
          conversation_id: CONV,
          role: "tool",
          content: `Experiment created (${EXP_ID})`,
          tool_name: "create_experiment",
          tool_args: { startup_id: STARTUP_ID, type: "interview", design: {} },
        },
      ],
      startups: [{ id: STARTUP_ID, owner_id: UID, workspace_id: null }],
      experiments: [{ id: EXP_ID, startup_id: STARTUP_ID, status: "running" }],
    });
    const res = await handleToolAction(ctx, { action: "undo", message_id: M_OK_5 });
    expect(res.status).toBe(409);
    expect(full.experiments).toHaveLength(1);
  });

  it("undo of a failed row is 409 (nothing to revert)", async () => {
    const { ctx } = makeCtx({
      conversations: [ownedConv()],
      messages: [
        {
          id: M_FAIL_3,
          conversation_id: CONV,
          role: "tool",
          content: "Action failed: boom — you can retry this action.",
          tool_name: "save_memory",
          tool_args: { kind: "fact", value: "x" },
        },
      ],
    });
    const res = await handleToolAction(ctx, { action: "undo", message_id: M_FAIL_3 });
    expect(res.status).toBe(409);
  });

  it("undo of a PROPOSED update_experiment row stays 422 NOT_UNDOABLE (no contract change)", async () => {
    // Task 6b lock-in: proposal rows never produce NOTHING_TO_REVERT —
    // undo on update_experiment (incl. proposals) is always NOT_UNDOABLE.
    const { ctx } = makeCtx({
      conversations: [ownedConv()],
      messages: [
        {
          id: M_PROP_1,
          conversation_id: CONV,
          role: "tool",
          content: "PROPOSED_ACTION: Update experiment to running",
          tool_name: "update_experiment",
          tool_args: { experiment_id: EXP_ID, patch: { status: "running" } },
        },
      ],
    });
    const res = await handleToolAction(ctx, { action: "undo", message_id: M_PROP_1 });
    const { status, json } = await body(res);
    expect(status).toBe(422);
    expect(json.code).toBe("NOT_UNDOABLE");
  });
});

describe("proposal/undone card shaping (client)", () => {
  it("shapeToolCard strips the proposal prefix and flags needsConfirm", () => {
    const card = shapeToolCard("update_experiment", "PROPOSED_ACTION: Update experiment to running");
    expect(card.result_summary).toBe("Update experiment to running");
    expect(card.needsConfirm).toBe(true);
  });

  it("shapeToolCard flags the undone suffix", () => {
    const card = shapeToolCard("save_memory", `Saved to memory (${MEMO_ID}) (undone)`);
    expect(card.undone).toBe(true);
  });

  it("plain success rows carry no flags", () => {
    const card = shapeToolCard("save_memory", `Saved to memory (${MEMO_ID})`);
    expect(card.needsConfirm).toBeUndefined();
    expect(card.undone).toBeUndefined();
  });
});

describe("gateway order limbs (Task 6a)", () => {
  // 11 sequential tool calls share the assistant-tools:<user> 10/min bucket:
  // the 11th is denied pre-execution with the pinned denial JSON shape.
  const rateRow = (id: string): Row => ({
    id,
    conversation_id: CONV,
    role: "tool",
    content: "Action failed: boom — you can retry this action.",
    tool_name: "save_memory",
    tool_args: { kind: "fact", value: "HQ in Riyadh" },
  });

  it("11th retry in the window is rate-limited with denial JSON", async () => {
    resetRateLimitForTests();
    for (let i = 0; i < 10; i++) {
      const mid = `aaaaaaaa-bbbb-4ccc-8ddd-0000000000${String(i).padStart(2, "0")}`;
      const { ctx } = makeCtx(
        { conversations: [ownedConv()], messages: [rateRow(mid)] },
        {
          saveMemory: async () => ({ id: MEMO_ID }),
        } as unknown as NonNullable<AssistantHttpContext["tools"]>
      );
      const res = await handleToolAction(ctx, { action: "retry", message_id: mid });
      expect(res.status).toBe(200);
    }
    const last = "aaaaaaaa-bbbb-4ccc-8ddd-000000000010";
    const { ctx } = makeCtx(
      { conversations: [ownedConv()], messages: [rateRow(last)] },
      {
        saveMemory: async () => ({ id: MEMO_ID }),
      } as unknown as NonNullable<AssistantHttpContext["tools"]>
    );
    const res = await handleToolAction(ctx, { action: "retry", message_id: last });
    expect(res.status).toBe(429);
    expect(res.headers.get("Retry-After")).not.toBeNull();
    const denial = (await res.json()) as Row;
    expect(denial.code).toBe("RATE_LIMITED");
    expect(denial.retryAfter).toBeGreaterThan(0);
    expect(denial.plans_url).toBe("/plans?reason=assistant_quota");
    expect(res.headers.get("Retry-After")).toBe(String(denial.retryAfter));
  });

  it("retry with secret-bearing args is denied pre-execution (executor never runs)", async () => {
    resetRateLimitForTests();
    let calls = 0;
    const tainted = "aaaaaaaa-bbbb-4ccc-8ddd-ffffffffffff";
    const { ctx } = makeCtx(
      {
        conversations: [ownedConv()],
        messages: [
          {
            ...rateRow(tainted),
            tool_args: { kind: "fact", value: "deploy key sk-live-ABCDEF1234567890" },
          },
        ],
      },
      {
        saveMemory: async () => {
          calls++;
          return { id: MEMO_ID };
        },
      } as unknown as NonNullable<AssistantHttpContext["tools"]>
    );
    const res = await handleToolAction(ctx, { action: "retry", message_id: tainted });
    expect(res.status).toBe(422);
    expect(((await res.json()) as Row).code).toBe("SECRET_IN_ARGS");
    expect(calls).toBe(0);
  });
});

describe("gateway advisory + ownership limbs (Task 6a)", () => {
  const failedRow = (id: string, tool: string, args: Row): Row => ({
    id,
    conversation_id: CONV,
    role: "tool",
    content: "Action failed: boom — you can retry this action.",
    tool_name: tool,
    tool_args: args,
  });

  it("retry at exhausted family denies with FAMILY_QUOTA and consumes nothing", async () => {
    resetRateLimitForTests();
    let calls = 0;
    const today = new Date().toISOString().slice(0, 10);
    const mid = "aaaaaaaa-bbbb-4ccc-8ddd-aaaaaaaaaaaa";
    const { ctx, full } = makeCtx(
      {
        conversations: [ownedConv()],
        messages: [failedRow(mid, "save_memory", { kind: "fact", value: "HQ in Riyadh" })],
        // general family max is 10: used=10 → advisory denies.
        quotas: [{ user_id: UID, family: "general", day: today, used_count: 10 }],
      },
      {
        saveMemory: async () => {
          calls++;
          return { id: MEMO_ID };
        },
      } as unknown as NonNullable<AssistantHttpContext["tools"]>
    );
    const res = await handleToolAction(ctx, { action: "retry", message_id: mid });
    expect(res.status).toBe(429);
    const denial = (await res.json()) as Row;
    expect(denial.code).toBe("FAMILY_QUOTA");
    expect(denial.plans_url).toBe("/plans?reason=assistant_quota");
    expect(calls).toBe(0);
    // Advisory is read-only: the ledger row is untouched.
    expect(full.quotas).toHaveLength(1);
    expect(full.quotas[0].used_count).toBe(10);
  });

  it("retry of an unadvertised tool denies with UNADVERTISED (executor never runs)", async () => {    resetRateLimitForTests();
    let calls = 0;
    const mid = "aaaaaaaa-bbbb-4ccc-8ddd-bbbbbbbbbbbb";
    const { ctx } = makeCtx(
      {
        conversations: [ownedConv()],
        messages: [
          failedRow(mid, "compare_projects", {
            startup_ids: [STARTUP_ID, MEMO_ID],
          }),
        ],
      },
      {
        saveMemory: async () => {
          calls++;
          return { id: MEMO_ID };
        },
      } as unknown as NonNullable<AssistantHttpContext["tools"]>
    );
    const res = await handleToolAction(ctx, { action: "retry", message_id: mid });
    expect(res.status).toBe(422);
    const denial = (await res.json()) as Row;
    expect(denial.code).toBe("UNADVERTISED");
    expect(denial.owner).toBe("task-7/8");
    expect(calls).toBe(0);
  });

  it("M2: retry of an unknown tool traces the denial with NO family key (Task C RED-first)", async () => {
    // familyOfTool(unknown) is undefined — spreading it would record
    // family:undefined in the trace detail. Deny-first with the field
    // omitted (mirrors the chat-loop unadvertised denial, which has no
    // family limb at all).
    resetRateLimitForTests();
    const mid = "aaaaaaaa-bbbb-4ccc-8ddd-dddddddddddd";
    const { ctx, full } = makeCtx(
      {
        conversations: [ownedConv()],
        messages: [
          failedRow(mid, "frobnicate", { some: "args" }),
        ],
      },
      {} as unknown as NonNullable<AssistantHttpContext["tools"]>
    );
    const res = await handleToolAction(ctx, { action: "retry", message_id: mid });
    expect(res.status).toBe(422);
    const denial = (await res.json()) as Row;
    expect(denial.code).toBe("UNADVERTISED");
    const traced = full.trace.filter(
      (t) => ((t.payload ?? {}) as Row).error === "unadvertised"
    );
    expect(traced).toHaveLength(1);
    expect("family" in ((traced[0].payload ?? {}) as Row)).toBe(false);
  });

  it("confirm consumes exactly one family unit (first execution)", async () => {
    resetRateLimitForTests();
    const today = new Date().toISOString().slice(0, 10);
    const { ctx, full } = makeCtx(
      {
        conversations: [ownedConv()],
        messages: [
          {
            id: M_PROP_1,
            conversation_id: CONV,
            role: "tool",
            content: createSignedProposalContent({
              id: M_PROP_1,
              conversationId: CONV,
              toolName: "update_experiment",
              toolArgs: { experiment_id: EXP_ID, patch: { status: "running" } },
              summary: "Update experiment to running",
            }),
            tool_name: "update_experiment",
            tool_args: { experiment_id: EXP_ID, patch: { status: "running" } },
          },
        ],
      },
      {
        updateExperiment: async () => ({ id: EXP_ID }),
      } as unknown as NonNullable<AssistantHttpContext["tools"]>
    );
    const res = await handleToolAction(ctx, { action: "confirm", message_id: M_PROP_1 });
    expect(res.status).toBe(200);
    const row = full.quotas.find(
      (q) => q.user_id === UID && q.family === "plans_write" && q.day === today
    );
    expect(row).toBeDefined();
    expect(row!.used_count).toBe(1);
  });

  it("retry of a packed row unpacks the I1 carrier (executor gets clean args)", async () => {
    resetRateLimitForTests();
    let seen: unknown = null;
    const mid = "aaaaaaaa-bbbb-4ccc-8ddd-cccccccccccc";
    const { ctx, full } = makeCtx(
      {
        conversations: [ownedConv()],
        messages: [
          failedRow(mid, "save_memory", {
            kind: "fact",
            value: "HQ in Riyadh",
            __deterministic: { kind: "table", table: { columns: ["a"], rows: [["b"]] } },
          }),
        ],
      },
      {
        saveMemory: async (_userId: string, args: { kind: string; value: string }) => {
          seen = args;
          return { id: MEMO_ID };
        },
      } as unknown as NonNullable<AssistantHttpContext["tools"]>
    );
    const res = await handleToolAction(ctx, { action: "retry", message_id: mid });
    expect(res.status).toBe(200);
    // Reserved carrier key never reaches the executor…
    expect(seen).toEqual({ kind: "fact", value: "HQ in Riyadh" });
    // …and the fresh row persists clean args (executor returned no payload).
    const fresh = full.messages.find((m) => m.id !== mid);
    expect(fresh).toBeDefined();
    expect(fresh!.tool_args).toEqual({ kind: "fact", value: "HQ in Riyadh" });
  });

  it("retry traces carry the widened family detail (trace-widening)", async () => {
    resetRateLimitForTests();
    const mid = "aaaaaaaa-bbbb-4ccc-8ddd-dddddddddddd";
    const { ctx, full } = makeCtx(
      {
        conversations: [ownedConv()],
        messages: [failedRow(mid, "save_memory", { kind: "fact", value: "HQ in Riyadh" })],
      },
      {
        saveMemory: async () => ({ id: MEMO_ID }),
      } as unknown as NonNullable<AssistantHttpContext["tools"]>
    );
    const res = await handleToolAction(ctx, { action: "retry", message_id: mid });
    expect(res.status).toBe(200);
    const calls = full.trace.filter((t) => t.event_type === "tool_call");
    expect(calls).toHaveLength(1);
    expect((calls[0].payload as Row).family).toBe("general");
    const results = full.trace.filter((t) => t.event_type === "tool_result");
    expect(results).toHaveLength(1);
    const payload = results[0].payload as Row;
    expect(payload.family).toBe("general");
    expect(payload.guard_decision).toBe(true);
  });
});

describe("I1 deterministic carrier (Task 6a)", () => {
  const det: DeterministicPayload = {
    kind: "table",
    table: { columns: ["a"], rows: [["b"]] },
  };

  it("pack/unpack round-trips args, deterministic payload, and safe result URL", () => {
    const stored = packToolArgsForPersist(
      { kind: "fact", value: "x" },
      det,
      "/reports/startup-1"
    );
    expect(stored.__deterministic).toEqual(det);
    const { args, deterministic, resultUrl } = unpackPersistedToolArgs(stored);
    expect(args).toEqual({ kind: "fact", value: "x" });
    expect(deterministic).toEqual(det);
    expect(resultUrl).toBe("/reports/startup-1");
  });

  it("does not persist unsafe result URLs", () => {
    const stored = packToolArgsForPersist({ kind: "fact" }, undefined, "javascript:alert(1)");
    expect(stored.__result_url).toBeUndefined();
  });

  it("legacy rows (no reserved key) unpack to plain args", () => {
    const { args, deterministic } = unpackPersistedToolArgs({ kind: "fact", value: "x" });
    expect(args).toEqual({ kind: "fact", value: "x" });
    expect(deterministic).toBeUndefined();
  });

  it("non-record cells unpack to empty args (never throw)", () => {
    expect(unpackPersistedToolArgs(null)).toEqual({ args: {} });
    expect(unpackPersistedToolArgs("nope")).toEqual({ args: {} });
    expect(unpackPersistedToolArgs([{ kind: "fact" }])).toEqual({ args: {} });
  });

  it("pack without a payload adds no reserved key", () => {
    const stored = packToolArgsForPersist({ kind: "fact", value: "x" });
    expect(stored).toEqual({ kind: "fact", value: "x" });
    expect("__deterministic" in stored).toBe(false);
  });
});

describe("defaultTools delegates (Task 6a)", () => {
  // Mini GuardDb-shaped fake: canned workspace membership + startup row.
  const miniAdmin = () => {
    const chain = (rows: Row[]) => {
      const self = {
        select: () => self,
        eq: () => self,
        in: () => self,
        order: () => self,
        limit: () => self,
        maybeSingle: async () => ({ data: rows[0] ?? null, error: null }),
        single: async () => ({ data: rows[0] ?? null, error: null }),
        all: async () => ({ data: rows, error: null }),
        insert: () => self,
        // Thenable like a real postgrest builder (the GuardDb adapter
        // awaits the built chain via .then in its all() terminator).
        then: (
          resolve: (v: { data: Row[]; error: null }) => unknown
        ): unknown => resolve({ data: rows, error: null }),
      };
      return self;
    };
    return {
      rpc: async () => ({ data: null, error: null }),
      from: (table: string) =>
        table === "workspace_members"
          ? chain([{ workspace_id: "ws-1" }])
          : table === "startups"
            ? chain([
                {
                  id: STARTUP_ID,
                  workspace_id: "ws-1",
                  name: "Acme",
                  stage: "idea",
                  updated_at: "2026-10-10T00:00:00.000Z",
                },
              ])
            : chain([]),
    } as unknown as SupabaseClient;
  };

  it("delegates stay thin over the packages/tools executors", async () => {
    const admin = miniAdmin();
    const tools = defaultTools(admin, admin);
    const link = await tools.getReportLink(UID, { startup_id: STARTUP_ID });
    expect(link).toEqual({ url: `/reports/${STARTUP_ID}` });
    const csv = await tools.exportStartupCsv(UID, { startup_id: STARTUP_ID });
    expect(csv.url).toBe(`/api/reports/${STARTUP_ID}/export?format=csv`);
    expect(csv.deterministic).toEqual({ downloadUrl: csv.url });
    const summary = await tools.getPortfolioSummary(UID);
    expect(typeof summary.summary).toBe("string");
    expect(summary.summary).toContain("Acme");
    expect(summary.deterministic?.kind).toBe("table");
    const portfolioCsv = await tools.exportPortfolioCsv(UID);
    expect(portfolioCsv.url).toBe("/api/reports/portfolio/export?scope=all&format=csv");
    const status = await tools.getPortfolioStatus(UID);
    expect(typeof status.summary).toBe("string");
    expect(status.summary).toContain("Acme");
  });
});

describe("service-role trace assertion (Task 6a)", () => {
  // trace_events has zero public RLS policies: a user-scoped write is
  // silently dropped. traceTool throws on any unregistered client
  // (fail-loud). Black-box proof: the SAME retry that succeeds with the
  // marked admin throws with the plain user-scoped client — before any
  // executor runs and before any quota consumes.
  const failedSaveRow = (id: string): Row => ({
    id,
    conversation_id: CONV,
    role: "tool",
    content: "Action failed: boom — you can retry this action.",
    tool_name: "save_memory",
    tool_args: { kind: "fact", value: "HQ in Riyadh" },
  });

  it("retry with an unregistered admin client throws (executor never runs)", async () => {
    resetRateLimitForTests();
    let calls = 0;
    const mid = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
    const { ctx } = makeCtx(
      { conversations: [ownedConv()], messages: [failedSaveRow(mid)] },
      {
        saveMemory: async () => {
          calls++;
          return { id: MEMO_ID };
        },
      } as unknown as NonNullable<AssistantHttpContext["tools"]>
    );
    // Swap the registered service-role client for the plain user-scoped one.
    ctx.admin = ctx.db;
    await expect(
      handleToolAction(ctx, { action: "retry", message_id: mid })
    ).rejects.toThrow(/service-role/);
    expect(calls).toBe(0);
  });
});

describe("I1 failure carrier + reload reader (Task 6a)", () => {
  const det: DeterministicPayload = {
    kind: "table",
    table: { columns: ["a"], rows: [["b"]] },
  };
  const failedSaveRow = (id: string): Row => ({
    id,
    conversation_id: CONV,
    role: "tool",
    content: "Action failed: boom — you can retry this action.",
    tool_name: "save_memory",
    tool_args: { kind: "fact", value: "HQ in Riyadh" },
  });

  it("retry failure packs the thrown payload into the fresh row (no migration)", async () => {
    resetRateLimitForTests();
    const mid = "aaaaaaaa-bbbb-4ccc-8ddd-fffffffffffe";
    const { ctx, full } = makeCtx(
      { conversations: [ownedConv()], messages: [failedSaveRow(mid)] },
      {
        saveMemory: async () => {
          const err = new Error("boom") as Error & {
            deterministic?: DeterministicPayload;
          };
          err.deterministic = det;
          throw err;
        },
      } as unknown as NonNullable<AssistantHttpContext["tools"]>
    );
    const res = await handleToolAction(ctx, { action: "retry", message_id: mid });
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      card: { deterministic?: DeterministicPayload };
    };
    expect(body.card.deterministic).toEqual(det);
    const fresh = full.messages.find((m) => m.id !== mid);
    expect(fresh).toBeDefined();
    expect(fresh!.tool_args).toEqual({
      kind: "fact",
      value: "HQ in Riyadh",
      __deterministic: det,
    });
  });

  it("deterministicOfPersistedArgs recovers the carrier; legacy rows yield undefined", () => {
    expect(
      deterministicOfPersistedArgs(packToolArgsForPersist({ kind: "fact" }, det))
    ).toEqual(det);
    expect(deterministicOfPersistedArgs({ kind: "fact", value: "x" })).toBeUndefined();
    expect(deterministicOfPersistedArgs(null)).toBeUndefined();
  });

  it("reload shaper surfaces the packed payload (toolCardFromRow delegate)", () => {
    // shapePersistedToolCard is the pure delegate behind toolCardFromRow
    // (the .tsx view is not importable under vitest's node env — JSX
    // preserve — so the merge is tested here, the delegation is 1 line).
    const stored = packToolArgsForPersist(
      { kind: "fact", value: "x" },
      det,
      "https://example.com/report"
    );
    const card = shapePersistedToolCard(
      "get_portfolio_summary",
      "Portfolio summary",
      "mid-1",
      stored
    );
    expect(card.deterministic).toEqual(det);
    expect(card.url).toBe("https://example.com/report");
    expect(card.messageId).toBe("mid-1");
    const legacy = shapePersistedToolCard("save_memory", "Saved to memory (id)", "mid-2", {
      kind: "fact",
    });
    expect(legacy.deterministic).toBeUndefined();
    const bare = shapePersistedToolCard("save_memory", "Saved to memory (id)", "mid-3");
    expect(bare.deterministic).toBeUndefined();
    // Proposal/undone markers still derive exactly as the live path.
    const proposal = shapePersistedToolCard(
      "update_experiment",
      "PROPOSED_ACTION: Update experiment to running",
      "mid-4",
      { experiment_id: EXP_ID }
    );
    expect(proposal.needsConfirm).toBe(true);
  });
});

describe("split-brain retry serialization (Task 6b)", () => {
  // Two concurrent retries on the SAME failed row share one execution:
  // the per-row mutex (Map<message_id, Promise>) makes the executor run
  // exactly once and both callers receive the same card. No timing
  // assertions — only the call count — so this stays deterministic across
  // runs (the reviewer runs it 10×). The 20ms executor delay widens the
  // overlap window so a missing mutex fails loudly every time.
  const SPLIT_MID = "aaaaaaaa-bbbb-4ccc-8ddd-6b6b6b6b6b6b";

  it("concurrent retries of the same failed row execute exactly once", async () => {
    resetRateLimitForTests();
    let calls = 0;
    const { ctx, full } = makeCtx(
      {
        conversations: [ownedConv()],
        messages: [
          {
            id: SPLIT_MID,
            conversation_id: CONV,
            role: "tool",
            content: "Action failed: boom — you can retry this action.",
            tool_name: "save_memory",
            tool_args: { kind: "fact", value: "HQ in Riyadh" },
          },
        ],
      },
      {
        saveMemory: async () => {
          calls++;
          await new Promise((r) => setTimeout(r, 20));
          return { id: MEMO_ID };
        },
      } as unknown as NonNullable<AssistantHttpContext["tools"]>
    );
    const [r1, r2] = await Promise.all([
      handleToolAction(ctx, { action: "retry", message_id: SPLIT_MID }),
      handleToolAction(ctx, { action: "retry", message_id: SPLIT_MID }),
    ]);
    expect(r1.status).toBe(200);
    expect(r2.status).toBe(200);
    expect(calls).toBe(1);
    // One fresh success row appended; the failed row stays as audit history.
    expect(full.messages).toHaveLength(2);
    const b1 = (await r1.json()) as { card: Row };
    const b2 = (await r2.json()) as { card: Row };
    expect((b1.card as Row).result_summary).toBe(`Saved to memory (${MEMO_ID})`);
    expect((b2.card as Row).result_summary).toBe(`Saved to memory (${MEMO_ID})`);
  });
});

describe("compare delegate emissions + alias cleanup (Task 6a follow-up)", () => {
  // GuardDb-shaped fake with trace capture. Canned workspace + two startups;
  // decisions optionally carry a 70k claim to force the 60k truncation path.
  const compareAdmin = (trace: Row[], hugeClaim: boolean) => {
    const chainFor = (table: string, rows: Row[]) => {
      const self = {
        select: () => self,
        eq: () => self,
        in: () => self,
        order: () => self,
        limit: () => self,
        maybeSingle: async () => ({ data: rows[0] ?? null, error: null }),
        single: async () => ({ data: rows[0] ?? null, error: null }),
        all: async () => ({ data: rows, error: null }),
        insert: (vals: unknown) => {
          if (table === "trace_events") {
            const arr = Array.isArray(vals) ? vals : [vals];
            for (const v of arr) trace.push(v as Row);
          }
          return self;
        },
        then: (resolve: (v: { data: Row[]; error: null }) => unknown): unknown =>
          resolve({ data: rows, error: null }),
      };
      return self;
    };
    const admin = {
      rpc: async () => ({ data: null, error: null }),
      from: (table: string) => {
        if (table === "workspace_members") return chainFor(table, [{ workspace_id: "ws-1" }]);
        if (table === "startups")
          return chainFor(table, [
            {
              id: STARTUP_ID,
              workspace_id: "ws-1",
              name: "Acme",
              stage: "idea",
              updated_at: "2026-10-10T00:00:00.000Z",
            },
            {
              id: MEMO_ID,
              workspace_id: "ws-1",
              name: "Beta",
              stage: "idea",
              updated_at: "2026-10-10T00:00:00.000Z",
            },
          ]);
        if (table === "decisions") {
          if (hugeClaim)
            return chainFor(table, [
              {
                id: "d-huge-1",
                startup_id: STARTUP_ID,
                rationale: "y".repeat(70000),
                created_at: "2026-10-10T00:00:00.000Z",
              },
            ]);
          return chainFor(table, []);
        }
        if (table === "trace_events") return chainFor(table, []);
        return chainFor(table, []);
      },
    } as unknown as SupabaseClient;
    return markServiceRoleClient(admin);
  };

  type CompareTools = {
    compareProjects: (
      userId: string,
      args: { startup_ids: string[]; depth?: "quick" | "deep" },
      rawMessage?: string
    ) => Promise<{ summary: string }>;
  };

  it("requested-deep without an explicit deep ask emits trace verification depth_clamped", async () => {
    const trace: Row[] = [];
    const admin = compareAdmin(trace, false);
    const tools = defaultTools(admin, admin) as unknown as CompareTools;
    const out = await tools.compareProjects(
      UID,
      { startup_ids: [STARTUP_ID, MEMO_ID], depth: "deep" },
      "compare them"
    );
    expect(typeof out.summary).toBe("string");
    const verifications = trace.filter((t) => t.event_type === "verification");
    const clamped = verifications.filter(
      (t) => ((t.payload ?? {}) as Row).depth_clamped === true
    );
    expect(clamped).toHaveLength(1);
  });

  it("I-deep: explicit deep ask resolves deep, plain ask stays quick (Task C RED-first)", async () => {
    // The delegate already takes rawMessage; this pins the quick-vs-deep
    // arms the chat threading (executeAssistantToolCall rawMessage) feeds.
    const trace: Row[] = [];
    const admin = compareAdmin(trace, false);
    const tools = defaultTools(admin, admin) as unknown as CompareTools;
    const deep = await tools.compareProjects(
      UID,
      { startup_ids: [STARTUP_ID, MEMO_ID], depth: "deep" },
      "compare deeply"
    );
    expect(deep.summary.startsWith("Compare (deep)")).toBe(true);
    const quick = await tools.compareProjects(
      UID,
      { startup_ids: [STARTUP_ID, MEMO_ID], depth: "deep" },
      "compare them"
    );
    expect(quick.summary.startsWith("Compare (quick)")).toBe(true);
  });

  it("I-deep: executeAssistantToolCall threads the prompt message to compareProjects (Task C RED-first)", async () => {
    // Pre-fix the executor dropped rawMessage (delegate default "") so
    // clampDepth could never see a deep ask — model-requested deep was
    // unreachable. Pin the forwarding incl. the "" default.
    const { executeAssistantToolCall } = await import("@/lib/assistant/http");
    let seen: unknown = "<unset>";
    const tools = {
      compareProjects: async (_u: string, _a: unknown, rm?: string) => {
        seen = rm ?? "<missing>";
        return { summary: "ok" };
      },
    } as unknown as NonNullable<AssistantHttpContext["tools"]>;
    await executeAssistantToolCall(
      tools,
      UID,
      { name: "compare_projects", args: { startup_ids: [STARTUP_ID, MEMO_ID], depth: "deep" } },
      "compare deeply"
    );
    expect(seen).toBe("compare deeply");
    await executeAssistantToolCall(
      tools,
      UID,
      { name: "compare_projects", args: { startup_ids: [STARTUP_ID, MEMO_ID] } }
    );
    expect(seen).toBe("");
  });

  it("over-60k compare summary emits trace verification context_truncated", async () => {    const trace: Row[] = [];
    const admin = compareAdmin(trace, true);
    const tools = defaultTools(admin, admin) as unknown as CompareTools;
    const out = await tools.compareProjects(UID, { startup_ids: [STARTUP_ID, MEMO_ID] }, "");
    expect(typeof out.summary).toBe("string");
    expect(out.summary.endsWith("[truncated]")).toBe(true);
    const verifications = trace.filter((t) => t.event_type === "verification");
    const truncated = verifications.filter(
      (t) => ((t.payload ?? {}) as Row).context_truncated === true
    );
    expect(truncated).toHaveLength(1);
  });

  it("portfolio export module exports GET only (locked alias is test-local)", async () => {
    const mod = await import("@/app/api/reports/portfolio/export/route");
    // Locked-name contract lives in tests, not in route exports (Next.js
    // route-type validation): alias locally and pin identity + no leakage.
    const GET_portfolioExport = mod.GET;
    expect("GET_singleExport" in mod).toBe(false);
    expect(GET_portfolioExport).toBe(mod.GET);
  });
});
