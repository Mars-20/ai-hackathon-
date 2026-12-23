import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";

vi.mock("server-only", () => ({}));

beforeAll(() => vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "assistant-test-signing-key"));
afterAll(() => vi.unstubAllEnvs());

import {
  defaultTools,
  handleToolAction,
  markServiceRoleClient,
} from "@/lib/assistant/http";
import type { AssistantHttpContext } from "@/lib/assistant/http";
import { ExperimentError } from "@/lib/experiments";
import { resetRateLimitForTests } from "@/lib/rate-limit";
import { createSignedProposalContent } from "@/lib/assistant/proposal-integrity";
import {
  runValidation as gatewayRunValidation,
  PlansToolError,
} from "../../../../../../packages/tools/plans.ts";
import type {
  GuardDb,
  GuardQuery,
} from "../../../../../../packages/tools/tool-guard.ts";

// Task 6b — update_experiment scoping + assumption_id chain. update_experiment
// is L2 destructive (proposal → confirm ONLY): a cross-user experiment_id
// must surface as 403, never as an executed write or a silent failed card.

const UID = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";
const CONV = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const EXP_ID = "dead10cc-5bee-4a11-9c22-feedface1234";
const FOREIGN_EXP = "12121212-1212-4121-8121-121212121212";
const STARTUP_ID = "55555555-5555-4355-8555-555555555555";
const FOREIGN_STARTUP = "66666666-6666-4666-8666-666666666666";
const ASSUMP_ID = "33333333-3333-4333-8333-333333333333";
const M_PROP_1 = "99999999-9999-4999-8999-999999999999";
const M_PROP_2 = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbc";
const M_PROP_3 = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";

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
  async maybeSingle(): Promise<{ data: Row | null; error: null }> {
    const rows = this.rows();
    return { data: rows[0] ?? null, error: null };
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
  then(resolve: (v: { data: Row[] | null; error: null }) => unknown): unknown {
    if (this.insertRows) {
      for (const r of this.insertRows) this.src().push({ ...r });
      return resolve({ data: this.insertRows, error: null });
    }
    if (this.updatePatch) {
      const rows = this.rows();
      for (const r of rows) Object.assign(r, this.updatePatch);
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
    return resolve({ data: this.rows(), error: null });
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
          if (!row) return { data: false, error: null };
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

function proposalRow(id: string, experimentId: string, patch: Row): Row {
  const toolArgs = { experiment_id: experimentId, patch };
  return {
    id,
    conversation_id: CONV,
    role: "tool",
    content: createSignedProposalContent({
      id,
      conversationId: CONV,
      toolName: "update_experiment",
      toolArgs,
      summary: `Update experiment to ${String(patch.status ?? "the requested values")}`,
    }),
    tool_name: "update_experiment",
    tool_args: toolArgs,
  };
}

async function body(res: Response): Promise<{ status: number; json: Row }> {
  return { status: res.status, json: (await res.json()) as Row };
}

describe("update_experiment scoping (Task 6b)", () => {
  it("confirm maps an executor NOT_OWNED to 403 FORBIDDEN (exactly 1 consume)", async () => {
    resetRateLimitForTests();
    let calls = 0;
    const today = new Date().toISOString().slice(0, 10);
    const { ctx, full } = makeCtx(
      {
        conversations: [ownedConv()],
        messages: [proposalRow(M_PROP_1, FOREIGN_EXP, { status: "running" })],
      },
      {
        updateExperiment: async () => {
          calls++;
          throw new ExperimentError("NOT_OWNED");
        },
      } as unknown as NonNullable<AssistantHttpContext["tools"]>
    );
    const res = await handleToolAction(ctx, { action: "confirm", message_id: M_PROP_1 });
    const { status, json } = await body(res);
    expect(status).toBe(403);
    expect(json.code).toBe("FORBIDDEN");
    expect(calls).toBe(1);
    // Consume-on-attempt (6a semantics): the denied confirm still consumed
    // exactly 1 plans_write unit — no double-charge, no free execution.
    const row = full.quotas.find(
      (q) => q.user_id === UID && q.family === "plans_write" && q.day === today
    );
    expect(row).toBeDefined();
    expect(row!.used_count).toBe(1);
  });

  it("confirm via defaultTools on a foreign-owned experiment returns 403 and writes nothing", async () => {
    resetRateLimitForTests();
    const { ctx, full } = makeCtx({
      conversations: [ownedConv()],
      messages: [proposalRow(M_PROP_2, FOREIGN_EXP, { status: "running" })],
      startups: [{ id: FOREIGN_STARTUP, owner_id: OTHER, workspace_id: null }],
      experiments: [{ id: FOREIGN_EXP, startup_id: FOREIGN_STARTUP, status: "draft" }],
    });
    ctx.tools = defaultTools(ctx.db, ctx.admin);
    const res = await handleToolAction(ctx, { action: "confirm", message_id: M_PROP_2 });
    const { status, json } = await body(res);
    expect(status).toBe(403);
    expect(json.code).toBe("FORBIDDEN");
    expect(full.experiments).toHaveLength(1);
    expect(full.experiments[0].status).toBe("draft");
  });

  it("confirm via defaultTools forwards assumption_id on an owned experiment (chain end-to-end)", async () => {
    resetRateLimitForTests();
    const { ctx, full } = makeCtx({
      conversations: [ownedConv()],
      messages: [
        proposalRow(M_PROP_3, EXP_ID, { status: "running", assumption_id: ASSUMP_ID }),
      ],
      startups: [{ id: STARTUP_ID, owner_id: UID, workspace_id: null }],
      experiments: [{ id: EXP_ID, startup_id: STARTUP_ID, status: "draft", assumption_id: null }],
    });
    ctx.tools = defaultTools(ctx.db, ctx.admin);
    const res = await handleToolAction(ctx, { action: "confirm", message_id: M_PROP_3 });
    const { status, json } = await body(res);
    expect(status).toBe(200);
    expect((json.card as Row).result_summary).toBe(`Experiment updated (${EXP_ID})`);
    expect(full.experiments).toHaveLength(1);
    expect(full.experiments[0].status).toBe("running");
    expect(full.experiments[0].assumption_id).toBe(ASSUMP_ID);
  });
});

describe("I5 runValidation uploaded_data fail-closed (Task B RED-first)", () => {
  // GW2: uploaded_data has no carrier column — the gateway must reject
  // non-null values with an explicit error, never silently drop them.
  function makeGatewayDb(): GuardDb {
    const qFor = (table: string): GuardQuery => {
      const q: GuardQuery = {
        select: () => q,
        eq: () => q,
        in: () => q,
        order: () => q,
        limit: () => q,
        maybeSingle: () => Promise.resolve({ data: null, error: null }),
        single: () => {
          if (table === "startups") {
            return Promise.resolve({ data: { id: "s-new" }, error: null });
          }
          return Promise.resolve({ data: null, error: null });
        },
        all: () => {
          if (table === "workspace_members") {
            return Promise.resolve({ data: [{ workspace_id: "w-1" }], error: null });
          }
          return Promise.resolve({ data: [], error: null });
        },
        insert: () => q,
      };
      return q;
    };
    return {
      rpc: () => Promise.resolve({ data: null, error: null }),
      from: qFor,
    };
  }

  it("non-null uploaded_data rejects with an explicit error", async () => {
    await expect(
      gatewayRunValidation(makeGatewayDb(), "u-1", {
        idea: "test idea",
        uploaded_data: "csv,pasted-rows",
      })
    ).rejects.toThrow(PlansToolError);
    await expect(
      gatewayRunValidation(makeGatewayDb(), "u-1", {
        idea: "test idea",
        uploaded_data: { rows: [1] },
      })
    ).rejects.toThrow(/uploaded_data/);
  });

  it("absent/null uploaded_data still validates", async () => {
    await expect(
      gatewayRunValidation(makeGatewayDb(), "u-1", { idea: "test idea" })
    ).resolves.toEqual({ startup_id: "s-new" });
    await expect(
      gatewayRunValidation(makeGatewayDb(), "u-1", { idea: "test idea", uploaded_data: null })
    ).resolves.toEqual({ startup_id: "s-new" });
  });

  it("F1: http defaultTools.runValidation rejects non-null uploaded_data (fail-closed, GW2)", async () => {
    // Task B fixed packages/tools/plans.ts; the http.ts defaultTools twin
    // silently DROPPED the field instead of forwarding — same GW2 doctrine:
    // reject loudly, never silent-drop.
    const tools = defaultTools(
      {} as unknown as SupabaseClient,
      {} as unknown as SupabaseClient
    );
    await expect(
      tools.runValidation("u-1", { idea: "test idea", uploaded_data: "csv,pasted-rows" })
    ).rejects.toThrow(/uploaded_data/);
    await expect(
      tools.runValidation("u-1", { idea: "test idea", uploaded_data: { rows: [1] } })
    ).rejects.toThrow(/uploaded_data/);
  });
});
