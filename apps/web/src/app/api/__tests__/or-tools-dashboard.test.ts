import { describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { getOrFeatureFlags, isOrFamilyEnabled } from "@/lib/or/feature-flags";
import {
  handleOrToolRequest,
  parseAndAuthorizeToolCommand,
  pickNextClarificationQuestion,
} from "@/lib/or/tools/protocol";
import { createWorkspaceHandler } from "@/lib/or/application/http";
import { OrError } from "@/lib/or/application/protocol";
import type { Scope, Solver, Store } from "@/lib/or/application/service";

const OWNER: Scope = {
  workspace: "11111111-1111-4111-8111-111111111111",
  actor: "22222222-2222-4222-8222-222222222222",
  role: "owner",
};

const store: Store = {
  call: vi.fn(async () => ({ status: "ok" })),
};
const solver: Solver = {
  solve: vi.fn(),
};

describe("Task 7 OR feature flags, tools, and i18n", () => {
  it("keeps all OR model family feature flags disabled by default", () => {
    const flags = getOrFeatureFlags({});
    expect(flags).toEqual({
      allocation_lp: false,
      portfolio_mip: false,
      mcda_wsm: false,
    });
    expect(isOrFamilyEnabled("allocation_lp", {})).toBe(false);
    expect(isOrFamilyEnabled("portfolio_mip", { OR_LP_ENABLED: "true" })).toBe(false);
    expect(isOrFamilyEnabled("mcda_wsm", { OR_LP_ENABLED: "true" })).toBe(false);
  });

  it("rejects tool execution when family gate is closed and never invokes HERMAS", async () => {
    const caps = (await handleOrToolRequest(
      OWNER,
      { tool: "list_capabilities" },
      store,
      solver,
      {},
    )) as { hermas_dependency: boolean; flags: Record<string, boolean> };
    expect(caps.hermas_dependency).toBe(false);
    expect(caps.flags.allocation_lp).toBe(false);

    await expect(
      handleOrToolRequest(
        OWNER,
        { tool: "next_question", family: "allocation_lp", draft: {} },
        store,
        solver,
        {},
      ),
    ).rejects.toMatchObject({ status: 403, code: "FEATURE_DISABLED" } satisfies Partial<OrError>);
  });

  it("asks one clarification question at a time when LP gate is enabled", async () => {
    const q1 = (await handleOrToolRequest(
      OWNER,
      { tool: "next_question", family: "allocation_lp", draft: {} },
      store,
      solver,
      { OR_LP_ENABLED: "true" },
    )) as { question: { field: string } | null; complete: boolean };
    expect(q1.complete).toBe(false);
    expect(q1.question?.field).toBe("problem_id");

    const q2 = pickNextClarificationQuestion("allocation_lp", {
      problem_id: "p1",
      model: { variables: [{ id: "x" }], objective: { terms: [{ variable_id: "x" }] } },
      assumptions: [{ id: "a1" }],
    });
    expect(q2).toBeNull();
  });

  it("has matching ar.json and en.json keys for the or namespace", () => {
    const ar = JSON.parse(
      fs.readFileSync(path.resolve(process.cwd(), "messages/ar.json"), "utf8"),
    ) as { or?: Record<string, unknown> };
    const en = JSON.parse(
      fs.readFileSync(path.resolve(process.cwd(), "messages/en.json"), "utf8"),
    ) as { or?: Record<string, unknown> };
    expect(ar.or).toBeDefined();
    expect(en.or).toBeDefined();
    expect(Object.keys(ar.or!).sort()).toEqual(Object.keys(en.or!).sort());
  });

  it("handles tool commands over HTTP handler without rejecting tool schema", async () => {
    const handler = createWorkspaceHandler(
      async () => ({ actor: OWNER.actor, role: "owner" }),
      parseAndAuthorizeToolCommand,
      (scope, command) => handleOrToolRequest(scope, command, store, solver, {}),
    );
    const res = await handler(
      new Request("https://app.invalid/api/workspace/" + OWNER.workspace + "/or/tools", {
        method: "POST",
        body: JSON.stringify({ tool: "list_capabilities" }),
      }),
      OWNER.workspace,
    );
    expect(res.status).toBe(200);
    const json = (await res.json()) as { schema_version: string; hermas_dependency: boolean };
    expect(json.schema_version).toBe("or.tools.capabilities.v1");
    expect(json.hermas_dependency).toBe(false);

    const mismatchRes = await handler(
      new Request("https://app.invalid/api/workspace/" + OWNER.workspace + "/or/tools", {
        method: "POST",
        body: JSON.stringify({
          tool: "execute_command",
          family: "allocation_lp",
          command: {
            action: "select",
            draft_id: OWNER.workspace,
            version: 1,
            model_key: "portfolio_mip_default",
          },
        }),
      }),
      OWNER.workspace,
    );
    expect(mismatchRes.status).toBe(400);
  });
});
