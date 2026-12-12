import { describe, expect, it, vi } from "vitest";
// server-only resolves to empty.js under the react-server export condition;
// unit tests run under plain node, so stub it (same convention as the
// assistant api tests) — the parity-lock test imports http.ts, which pulls
// @/lib/companion/dal → server-only.
vi.mock("server-only", () => ({}));
import {
  adaptCitedRows,
  buildAssistantSystemInstruction,
  criticScan,
  parseAssistantToolCall,
  TOOL_NAMES,
  TOOL_SCHEMAS,
} from "@/lib/assistant/model";

describe("assistant-model", () => {
  it("critic-blocks-uncited-draft", () => {
    const r = criticScan("The market is worth $50 billion annually.", []);
    expect(r.blocked).toBe(true);
    expect(r.unsupported.length).toBeGreaterThan(0);
  });

  it("critic passes a cited draft", () => {
    const adapted = adaptCitedRows([
      { claim: "CAC is below LTV", source_url: "https://example.com/e/1" },
    ]);
    const r = criticScan("CAC is below LTV according to the study.", adapted);
    expect(r).toEqual({ blocked: false, unsupported: [] });
  });

  it("rejects unknown tool names", () => {
    expect(() => parseAssistantToolCall("drop_tables", {})).toThrow();
    expect(TOOL_NAMES).toEqual([
      "run_validation",
      "save_memory",
      "create_experiment",
      "update_experiment",
      "navigate",
      "get_report_link",
      "export_startup_csv",
      "get_portfolio_summary",
      "export_portfolio_csv",
      "get_portfolio_status",
      "compare_projects",
      "stress_test_thesis",
      "audit_landing_page",
      "simulate_customer_panel",
      "plan_task",
      "update_task_step",
      "composio_search_tools",
      "composio_manage_connection",
      "composio_execute_action",
      "composio_list_toolkits",
      "composio_remote_bash",
      "delegate_platform_agent",
    ]);
  });

  it("tool-schema-rejections: save-memory value over 500 chars fails", () => {
    expect(() =>
      parseAssistantToolCall("save_memory", {
        kind: "fact",
        value: "x".repeat(501),
      })
    ).toThrow();
  });

  it("tool-schema-rejections: malformed uuid fails", () => {
    expect(() =>
      parseAssistantToolCall("navigate", { startup_id: "not-a-uuid" })
    ).toThrow();
  });

  it("TOOL_SCHEMAS holds exactly the gateway tools (R12)", () => {
    expect(Object.keys(TOOL_SCHEMAS).sort()).toEqual(
      [
        "audit_landing_page",
        "compare_projects",
        "composio_execute_action",
        "composio_list_toolkits",
        "composio_manage_connection",
        "composio_remote_bash",
        "composio_search_tools",
        "delegate_platform_agent",
        "create_experiment",
        "export_portfolio_csv",
        "export_startup_csv",
        "get_portfolio_status",
        "get_portfolio_summary",
        "get_report_link",
        "navigate",
        "plan_task",
        "run_validation",
        "save_memory",
        "simulate_customer_panel",
        "stress_test_thesis",
        "update_experiment",
        "update_task_step",
      ].sort()
    );
  });

  it("update_experiment patch is strict (unknown keys throw, I6)", () => {
    // I6 supersedes the old passthrough: Task 6b's 3-edit chain moved
    // assumption_id INTO the strict shape, and any other unknown key is a
    // typo that must fail closed instead of reaching the DAL/DB.
    const experiment_id = "123e4567-e89b-12d3-a456-426614174000";
    expect(() =>
      parseAssistantToolCall("update_experiment", {
        experiment_id,
        patch: { status: "running", extra: "x" },
      })
    ).toThrow();
  });

  it("update_experiment patch carries assumption_id end-to-end (Task 6b chain link 1)", () => {
    // Assumption-scoped updates must parse AND survive into args (the
    // defaultTools branch forwards them; the DAL spread persists them).
    const experiment_id = "123e4567-e89b-12d3-a456-426614174000";
    const assumption_id = "223e4567-e89b-12d3-a456-426614174000";
    const call = parseAssistantToolCall("update_experiment", {
      experiment_id,
      patch: { status: "running", assumption_id },
    });
    expect(call).toEqual({
      name: "update_experiment",
      args: {
        experiment_id,
        patch: { status: "running", assumption_id },
      },
    });
  });

  it("parseAssistantToolCall dispatches on all 11 gateway tools", () => {
    const startup_id = "123e4567-e89b-12d3-a456-426614174000";
    expect(
      parseAssistantToolCall("get_report_link", { startup_id }).name
    ).toBe("get_report_link");
    expect(
      parseAssistantToolCall("export_startup_csv", { startup_id }).name
    ).toBe("export_startup_csv");
    expect(parseAssistantToolCall("get_portfolio_summary", {}).name).toBe(
      "get_portfolio_summary"
    );
    expect(parseAssistantToolCall("export_portfolio_csv", {}).name).toBe(
      "export_portfolio_csv"
    );
    expect(parseAssistantToolCall("get_portfolio_status", {}).name).toBe(
      "get_portfolio_status"
    );
    expect(
      parseAssistantToolCall("compare_projects", {
        startup_ids: [startup_id, startup_id],
      }).name
    ).toBe("compare_projects");
  });

  it("parses a valid save-memory call", () => {
    const call = parseAssistantToolCall("save_memory", {
      kind: "preference",
      value: "يفضل الاجتماعات صباحا",
    });
    expect(call).toEqual({
      name: "save_memory",
      args: { kind: "preference", value: "يفضل الاجتماعات صباحا" },
    });
  });

  it("critic ignores citation markers (markers are provenance, not claims)", () => {
    // Live regression (2026-10-07): every cited reply was blocked because the
    // digit inside [S1]/[M1]/[E1] markers matched the factual-line detector,
    // and marker-only rows never carry source_url → refusalFor replaced the
    // correct answer. Markers must not count as factual content.
    expect(
      criticScan("اللون المقترح لشعار Flowboard هو الأزرق المخضر [M1]", [])
    ).toEqual({ blocked: false, unsupported: [] });
    expect(
      criticScan(
        "I am sorry, but there is no evidence or supporting data recorded in your context or memory for your Flowboard idea [S1], so I cannot name any supporting evidence",
        []
      )
    ).toEqual({ blocked: false, unsupported: [] });
    expect(
      criticScan("لقد قمت بحفظ أن اللون المقترح لشعار Flowboard [S1] هو الأزرق المخضر في ذاكرتك", [])
    ).toEqual({ blocked: false, unsupported: [] });
  });

  it("critic still blocks bare numbers behind a marker", () => {
    // Safety net intact: stripping markers must not launder real figures.
    const r = criticScan("The market is worth $50 billion annually [E1].", []);
    expect(r.blocked).toBe(true);
    expect(r.unsupported.length).toBeGreaterThan(0);
  });

  it("critic exempts [S#]-backed structural position statements", () => {
    // Progress answers are inherently numeric ("stage 2 of 5") — the same
    // bug class as the 2026-10-07 marker block. A position claim backed by
    // an [S#] marker is structural, not factual, and must pass.
    expect(
      criticScan("مشروعك في المرحلة 2 من 5 [S1]", [])
    ).toEqual({ blocked: false, unsupported: [] });
    expect(
      criticScan("Your project is at stage 2 of 5 [S1]", [])
    ).toEqual({ blocked: false, unsupported: [] });
  });

  it("critic still blocks position-shaped lines carrying real figures", () => {
    // The exemption covers ONLY the ordinal pattern: extra numbers, money,
    // or market-sizing words in the same line stay blocked.
    const r = criticScan("المرحلة 2 من 5 بميزانية $50B [S1]", []);
    expect(r.blocked).toBe(true);
    expect(r.unsupported.length).toBeGreaterThan(0);
  });

  it("critic still blocks unmarked position statements", () => {
    // No [S#] provenance → still a bare numeric claim.
    const r = criticScan("مشروعك في المرحلة 2 من 5", []);
    expect(r.blocked).toBe(true);
  });

  it("system instruction tells the model when to call save_memory", () => {
    // Live gap (2026-10-07): save_memory was proposed once in all of prod
    // history — the prompt never instructs the model to save on "remember
    // X" requests, and the no-rows rule suppresses tool proposals. The
    // instruction must name the trigger explicitly.
    // Live gap 2 (2026-10-09): the trigger is remember-request ONLY, so the
    // model never saves durable user facts proactively. The instruction must
    // also allow one proactive save per turn for stated facts/preferences.
    const s = buildAssistantSystemInstruction("base prompt", "");
    expect(s).toContain("save_memory");
    expect(s).toMatch(/remember|store/i);
    expect(s).toMatch(/proactive|without being asked/i);
  });

  it("catalog advertises exactly the wired set (Task 6a: advertised === wired)", () => {
    // Every tool WITH an executeAssistantToolCall branch is shown (destructive
    // update_experiment included — the server holds it for confirmation).
    // compare_projects parses but has NO executor, so it stays out: the
    // model is never shown it and direct proposals hit the trailing-else.
    const s = buildAssistantSystemInstruction("base prompt", "");
    for (const name of [
      "run_validation",
      "save_memory",
      "create_experiment",
      "update_experiment",
      "navigate",
      "get_report_link",
      "delegate_platform_agent",
      "export_startup_csv",
      "get_portfolio_summary",
      "export_portfolio_csv",
      "get_portfolio_status",
    ]) {
      expect(s).toContain(name);
    }
    expect(s).not.toContain("compare_projects");
  });

  it("catalog matches the ownership gate exactly (Task 6a parity lock)", async () => {
    // Reviewer assert advertised ⊆ executed, both directions: a drift in
    // EITHER file fails here instead of opening a wrong-card window (model
    // shown a tool the chat gate denies, or vice versa).
    const { advertisedToolNames } = await import("@/lib/assistant/http");
    const s = buildAssistantSystemInstruction("base prompt", "");
    const advertised = advertisedToolNames();
    expect([...advertised].sort()).toEqual([
      "audit_landing_page",
      "composio_execute_action",
      "composio_list_toolkits",
      "composio_manage_connection",
      "composio_remote_bash",
      "composio_search_tools",
      "create_experiment",
      "delegate_platform_agent",
      "export_portfolio_csv",
      "export_startup_csv",
      "get_portfolio_status",
      "get_portfolio_summary",
      "get_report_link",
      "navigate",
      "plan_task",
      "run_validation",
      "save_memory",
      "simulate_customer_panel",
      "stress_test_thesis",
      "update_experiment",
      "update_task_step",
    ]);
    for (const name of advertised) {
      expect(s).toContain(`"${name}"`);
    }
    expect(s).not.toContain("compare_projects");
  });

  it("adaptCitedRows maps startup+evidence rows", () => {
    const out = adaptCitedRows([
      { claim: "CAC < LTV", source_url: "https://x/1" },
      { title: "Stealth fintech", source_url: "https://x/2" },
      { value: "ميزانية المشروع 5000 ريال" },
    ]);
    expect(out).toEqual([
      { claim: "CAC < LTV", source_url: "https://x/1", grounding_status: null },
      { claim: "Stealth fintech", source_url: "https://x/2", grounding_status: null },
      { claim: "ميزانية المشروع 5000 ريال", source_url: undefined, grounding_status: null },
    ]);
  });

  it("6c-ownedpath: unverified owned row cannot back a verbatim claim", () => {
    // F6 hole: criticScan built ownedRows as {claim} only, so an unverified
    // evidence claim matching verbatim passed via the status-blind owned path
    // although the URL path rejects it. The row below carries no URL (owned
    // pool shape) with the same tokens + number, so only the owned path
    // could back it — and it must not.
    const adapted = adaptCitedRows([
      { claim: "Acme budget is 5000 riyals", grounding_status: "unverified" },
    ]);
    const r = criticScan("Acme budget is 5000 riyals.", adapted);
    expect(r.blocked).toBe(true);
    expect(r.unsupported.length).toBeGreaterThan(0);
  });

  it("6c-ownedpath: grounded + legacy owned rows still back synthesis", () => {
    // Anti-regression for the 2026-10-09 live gap the owned path exists to
    // prevent (valid synthesis critic-blocked): URL-less startup/memory rows
    // arrive with grounding_status null (legacy grounded), and grounded
    // evidence rows carry "grounded" — both must keep passing.
    const grounded = adaptCitedRows([
      { claim: "Acme budget is 5000 riyals", grounding_status: "grounded" },
    ]);
    expect(
      criticScan("Acme budget is 5000 riyals.", grounded)
    ).toEqual({ blocked: false, unsupported: [] });
    const legacy = adaptCitedRows([
      { claim: "Acme budget is 5000 riyals" },
    ]);
    expect(
      criticScan("Acme budget is 5000 riyals.", legacy)
    ).toEqual({ blocked: false, unsupported: [] });
  });

  it("I6 update_experiment patch rejects typos fail-closed (Task B RED-first)", () => {
    // Status/design typos previously passed z.record straight to the DAL/DB.
    // The strict patch shape must throw on invalid enum values and on
    // unknown keys (misspelled field names), never forward them.
    const experiment_id = "123e4567-e89b-12d3-a456-426614174000";
    expect(() =>
      parseAssistantToolCall("update_experiment", {
        experiment_id,
        patch: { status: "runing" },
      })
    ).toThrow();
    expect(() =>
      parseAssistantToolCall("update_experiment", {
        experiment_id,
        patch: { statuss: "running" },
      })
    ).toThrow();
  });

  it("I6 update_experiment patch still accepts the advertised contract", () => {
    // Strict shape mirrors the gateway update_experiment contract
    // (schemas.ts: status enum + design unknown) plus assumption_id (Task 6b
    // chain — the DAL ExperimentPatch persists it).
    const experiment_id = "123e4567-e89b-12d3-a456-426614174000";
    const assumption_id = "223e4567-e89b-12d3-a456-426614174000";
    expect(
      parseAssistantToolCall("update_experiment", {
        experiment_id,
        patch: { status: "running" },
      })
    ).toEqual({ name: "update_experiment", args: { experiment_id, patch: { status: "running" } } });
    expect(
      parseAssistantToolCall("update_experiment", {
        experiment_id,
        patch: { design: { title: "t" } },
      })
    ).toEqual({
      name: "update_experiment",
      args: { experiment_id, patch: { design: { title: "t" } } },
    });
    expect(
      parseAssistantToolCall("update_experiment", {
        experiment_id,
        patch: { assumption_id },
      })
    ).toEqual({
      name: "update_experiment",
      args: { experiment_id, patch: { assumption_id } },
    });
  });
});
