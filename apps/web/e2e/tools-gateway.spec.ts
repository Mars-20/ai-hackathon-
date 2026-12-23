import { test, expect, type Page } from "@playwright/test";
import * as fs from "node:fs";
import * as path from "node:path";
import { randomUUID } from "node:crypto";
import { createHmac } from "node:crypto";
import { PROPOSED_ACTION_PREFIX } from "../src/lib/assistant/cards";
import { getSupabaseE2ESkipReason } from "./supabase-e2e-safety";

// ─────────────────────────────────────────────────────────────────────────────
// Tools-gateway e2e smoke (plan Task 9 — 3 specs MAX, smoke not coverage).
// REAL backend, REAL data, no stubs. Auth family: trial-paywall.spec.ts /
// assistant-float.spec.ts — one fresh throwaway user via the Supabase Auth
// Admin API (service-role), real /login UI so `page` carries genuine
// @supabase/ssr session cookies; `page.request` shares those cookies.
//
// INLINE SEED (no e2e/fixtures dir exists — plan forbids inventing a shared
// seed framework, so everything below is file-local):
//   1. beforeAll creates ONE user (Admin API, email_confirm:true). The
//      handle_new_user trigger provisions profile + personal workspace +
//      workspace_members row + trial entitlement for real, so the portfolio
//      export workspace gate passes with zero startups.
//   2. Thread A ("table" thread): assistant_conversations row + 3
//      assistant_messages rows (user → assistant → tool). The tool row is a
//      persisted `compare_projects` call whose `tool_args` JSONB packs the
//      server-computed table under the reserved `__deterministic` key
//      (DETERMINISTIC_ARGS_KEY, cards.ts — the Task 6a I1 carrier, no
//      migration). /assistant history reload shapes it via shapeToolCard +
//      ActionCards — the deterministic card shape Task 4 owns.
//   3. Thread B ("quota" thread): user → assistant → PROPOSAL `tool` row for
//      `update_experiment` (plans_write family, valid args, PROPOSED_ACTION
//      prefix so the card renders Confirm) → assistant → FAILED `tool` row
//      for `get_portfolio_summary` (reports family, args `z.object({})` so
//      `{}` re-parses clean). Quota is seeded exhausted for BOTH families,
//      so Confirm denies pre-execution (no side effects, no LLM) and the
//      wire retry denies on the advisory check.
//   4. afterAll deletes convos (messages cascade), prefs, quota row, user.
// DELIBERATE NON-GOAL: live model dispatch ("send a chat message, watch the
// model call a tool") is model-nondeterministic and needs a server-side LLM
// key — wrong for smoke. These specs assert the deterministic card
// shape/behavior (table headers/cells; denial code + plans_url), not pixels.
//
// PRECONDITIONS (reviewer env must provide all three):
//   - Supabase env: NEXT_PUBLIC_SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY via
//     process env or apps/web/.env.local (same loader as sibling specs).
//   - A servable app: default `playwright.config.ts` webServer builds/starts
//     it, or set E2E_BASE_URL to a running server.
//   - Server env ASSISTANT_OPEN_CHAT=true (else /assistant APIs 404 while
//     closed per the spec §10/§11 gate).
// ─────────────────────────────────────────────────────────────────────────────

type ServiceEnv = { url: string; anon: string; service: string };

function loadServiceEnv(): ServiceEnv {
  if (process.env.NEXT_PUBLIC_SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY) {
    return {
      url: process.env.NEXT_PUBLIC_SUPABASE_URL,
      anon: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? "",
      service: process.env.SUPABASE_SERVICE_ROLE_KEY,
    };
  }
  const here =
    typeof __dirname !== "undefined" ? __dirname : path.join(process.cwd(), "e2e");
  for (const p of [path.join(process.cwd(), ".env.local"), path.join(here, "..", ".env.local")]) {
    try {
      const out: Record<string, string> = {};
      for (const line of fs.readFileSync(p, "utf8").split("\n")) {
        const t = line.trim();
        if (!t || t.startsWith("#")) continue;
        const i = t.indexOf("=");
        if (i > 0) out[t.slice(0, i).trim()] = t.slice(i + 1).trim();
      }
      if (out.NEXT_PUBLIC_SUPABASE_URL && out.SUPABASE_SERVICE_ROLE_KEY) {
        return {
          url: out.NEXT_PUBLIC_SUPABASE_URL,
          anon: out.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? "",
          service: out.SUPABASE_SERVICE_ROLE_KEY,
        };
      }
    } catch {
      /* try next candidate */
    }
  }
  return { url: "http://127.0.0.1:9", anon: "", service: "" };
}

const env = loadServiceEnv();
const svcHeaders = {
  apikey: env.service,
  Authorization: `Bearer ${env.service}`,
  "Content-Type": "application/json",
};

async function rest(
  method: string,
  restPath: string,
  body?: unknown,
  prefer?: string
): Promise<Response> {
  const headers: Record<string, string> = { ...svcHeaders };
  if (prefer) headers.Prefer = prefer;
  return fetch(`${env.url}/rest/v1/${restPath}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

async function mustRest(
  method: string,
  restPath: string,
  body?: unknown,
  prefer?: string
): Promise<void> {
  const res = await rest(method, restPath, body, prefer);
  if (!res.ok) {
    throw new Error(`seed ${method} ${restPath} failed: ${res.status}`);
  }
}

type GatewayUser = { id: string; email: string; password: string };

let gwUser: GatewayUser | null = null;
const nonce = Date.now().toString(36);
const tableThreadTitle = `E2E tools-gw table ${nonce}`;
const quotaThreadTitle = `E2E tools-gw quota ${nonce}`;
let tableConvoId = "";
let quotaConvoId = "";
let failedMessageId = "";
let confirmConvoId = "";
let confirmMessageId = "";
let confirmWorkspaceId = "";
let confirmStartupId = "";
let confirmExperimentId = "";

function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") {
    const json = JSON.stringify(value);
    if (json === undefined) throw new Error("proposal fixture is not JSON serializable");
    return json;
  }
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  const record = value as Record<string, unknown>;
  return `{${Object.keys(record).sort().map((key) =>
    `${JSON.stringify(key)}:${canonicalJson(record[key])}`
  ).join(",")}}`;
}

function signedProposalContent(fields: {
  id: string;
  conversationId: string;
  toolName: string;
  toolArgs: unknown;
  summary: string;
}): string {
  const signature = createHmac("sha256", env.service)
    .update(canonicalJson(fields))
    .digest("hex");
  return `${PROPOSED_ACTION_PREFIX}${fields.summary}\n[approval:v1:${signature}]`;
}

const TABLE_COLUMNS = ["Startup", "Score"];
const TABLE_ROWS = [
  ["Acme", "8/10"],
  ["Globex", "6/10"],
];

async function loginAs(page: Page, email: string, password: string): Promise<void> {
  await page.goto("/login");
  await page.locator("#auth-email-input").fill(email);
  await page.locator("#auth-password-input").fill(password);
  await page.locator("#auth-submit-btn").click();
  await expect(page).toHaveURL(/\/dashboard/, { timeout: 20_000 });
}

test.describe.serial("tools-gateway smoke (real backend)", () => {
  const skipReason = getSupabaseE2ESkipReason(env.url, env.service);
  test.skip(Boolean(skipReason), skipReason ?? "Supabase E2E writes are not allowed.");
  test.beforeAll(async () => {
    const email = `e2e-tools-gw-${nonce}@example.com`;
    const password = `E2e-${nonce}-${randomUUID().slice(0, 8)}`;
    const res = await fetch(`${env.url}/auth/v1/admin/users`, {
      method: "POST",
      headers: svcHeaders,
      body: JSON.stringify({
        email,
        password,
        email_confirm: true,
        user_metadata: { full_name: "E2E Tools Gateway" },
      }),
    });
    if (!res.ok) throw new Error(`admin user create failed: ${res.status}`);
    const created = (await res.json()) as { id?: string };
    if (!created.id) throw new Error("admin user create returned no id");
    const userId = created.id;
    gwUser = { id: userId, email, password };

    // Thread A: persisted tool call with a packed deterministic table.
    tableConvoId = randomUUID();
    await mustRest("POST", "assistant_conversations", {
      id: tableConvoId,
      user_id: userId,
      title: tableThreadTitle,
    });
    const tableRows = [
      {
        id: randomUUID(),
        conversation_id: tableConvoId,
        client_message_id: randomUUID(),
        role: "user",
        content: "Show me the seeded portfolio comparison table.",
      },
      {
        id: randomUUID(),
        conversation_id: tableConvoId,
        client_message_id: randomUUID(),
        role: "assistant",
        content: "Here is the seeded comparison.",
      },
      {
        id: randomUUID(),
        conversation_id: tableConvoId,
        client_message_id: randomUUID(),
        role: "tool",
        content: "Compared 2 startups (seeded).",
        tool_name: "compare_projects",
        tool_args: {
          startup_ids: [randomUUID(), randomUUID()],
          depth: "quick",
          __deterministic: { kind: "table", columns: TABLE_COLUMNS, rows: TABLE_ROWS },
        },
      },
    ];
    for (const row of tableRows) {
      await mustRest("POST", "assistant_messages", row);
    }

    // Thread B: failed retryable card (reports family, valid empty args).
    // NOTE: persisted FAILED rows never
    // render a Retry button — shapeToolCard sets error only via the live
    // opts.error flag, and the reload shaper passes none — so the UI half
    // drives a live denial through the proposal Confirm button instead
    // (deterministic, no LLM: quota denial fires pre-execution). Thread C
    // owns the valid signed proposal used for plans_write confirmation.
    quotaConvoId = randomUUID();
    await mustRest("POST", "assistant_conversations", {
      id: quotaConvoId,
      user_id: userId,
      title: quotaThreadTitle,
    });
    failedMessageId = randomUUID();
    const quotaRows = [
      {
        id: randomUUID(),
        conversation_id: quotaConvoId,
        client_message_id: randomUUID(),
        role: "user",
        content: "Summarise my portfolio.",
      },
      {
        id: randomUUID(),
        conversation_id: quotaConvoId,
        client_message_id: randomUUID(),
        role: "assistant",
        content: "Preparing the portfolio report.",
      },
      {
        id: randomUUID(),
        conversation_id: quotaConvoId,
        client_message_id: randomUUID(),
        role: "assistant",
        content: "Working on it.",
      },
      {
        id: failedMessageId,
        conversation_id: quotaConvoId,
        client_message_id: randomUUID(),
        role: "tool",
        content: "Action failed: database timed out — you can retry this action.",
        tool_name: "get_portfolio_summary",
        tool_args: {},
      },
    ];
    for (const row of quotaRows) {
      await mustRest("POST", "assistant_messages", row);
    }

    // Exhaust the reports family (retry advisory) AND the plans_write family
    // (confirm first-execution consume) for today (UTC day partition): both
    // denials fire before execution, so neither path has side effects.
    const todayUtc = new Date().toISOString().slice(0, 10);
    for (const seed of [
      { user_id: userId, family: "reports", day: todayUtc, used_count: 10 },
      { user_id: userId, family: "plans_write", day: todayUtc, used_count: 20 },
    ]) {
      await mustRest("POST", "assistant_tool_quota", seed, "resolution=merge-duplicates");
    }

    // Thread C: a valid, signed proposal backed by an owned experiment. The
    // browser-confirm path is exercised without calling a language model.
    const workspaceResponse = await rest("POST", "workspaces", {
      name: "E2E Assistant Proposal Workspace",
      slug: `e2e-assistant-proposal-${nonce}`,
      owner_id: userId,
    }, "return=representation");
    if (!workspaceResponse.ok) {
      throw new Error(`proposal workspace seed failed: ${workspaceResponse.status}`);
    }
    const workspaceRows = (await workspaceResponse.json()) as Array<{ id: string }>;
    confirmWorkspaceId = workspaceRows[0]?.id ?? "";
    if (!confirmWorkspaceId) throw new Error("proposal workspace seed returned no id");

    const membershipResponse = await rest("POST", "workspace_members", {
      workspace_id: confirmWorkspaceId,
      user_id: userId,
      role: "owner",
    });
    if (!membershipResponse.ok) {
      throw new Error(`proposal workspace membership seed failed: ${membershipResponse.status}`);
    }

    const startupResponse = await rest("POST", "startups", {
      owner_id: userId,
      workspace_id: confirmWorkspaceId,
      name: "E2E Assistant Proposal Startup",
      one_liner: "temporary approval fixture",
      domain: "general",
      stage: "idea",
    }, "return=representation");
    if (!startupResponse.ok) throw new Error(`proposal startup seed failed: ${startupResponse.status}`);
    const startupRows = (await startupResponse.json()) as Array<{ id: string }>;
    confirmStartupId = startupRows[0]?.id ?? "";
    if (!confirmStartupId) throw new Error("proposal startup seed returned no id");

    const experimentResponse = await rest("POST", "experiments", {
      startup_id: confirmStartupId,
      workspace_id: confirmWorkspaceId,
      type: "interview",
      design: { e2e_fixture: true },
      status: "draft",
    }, "return=representation");
    if (!experimentResponse.ok) {
      throw new Error(`proposal experiment seed failed: ${experimentResponse.status}`);
    }
    const experimentRows = (await experimentResponse.json()) as Array<{ id: string }>;
    confirmExperimentId = experimentRows[0]?.id ?? "";
    if (!confirmExperimentId) throw new Error("proposal experiment seed returned no id");

    confirmConvoId = randomUUID();
    confirmMessageId = randomUUID();
    const confirmTitle = `E2E tools-gw approve ${nonce}`;
    const confirmArgs = {
      experiment_id: confirmExperimentId,
      patch: { design: { e2e_fixture: true, approved_in_test: true } },
    };
    const confirmSummary = `Update experiment ${confirmExperimentId} (design)`;
    await mustRest("POST", "assistant_conversations", {
      id: confirmConvoId,
      user_id: userId,
      title: confirmTitle,
    });
    for (const row of [
      {
        id: randomUUID(),
        conversation_id: confirmConvoId,
        client_message_id: randomUUID(),
        role: "user",
        content: "Approve the proposed update to my interview experiment.",
      },
      {
        id: randomUUID(),
        conversation_id: confirmConvoId,
        client_message_id: randomUUID(),
        role: "assistant",
        content: "Here is the exact change for your approval.",
      },
      {
        id: confirmMessageId,
        conversation_id: confirmConvoId,
        client_message_id: randomUUID(),
        role: "tool",
        content: signedProposalContent({
          id: confirmMessageId,
          conversationId: confirmConvoId,
          toolName: "update_experiment",
          toolArgs: confirmArgs,
          summary: confirmSummary,
        }),
        tool_name: "update_experiment",
        tool_args: confirmArgs,
      },
    ]) {
      await mustRest("POST", "assistant_messages", row);
    }

    await mustRest(
      "POST",
      "assistant_prefs",
      { user_id: userId, float_enabled: false, active_conversation_id: null },
      "resolution=merge-duplicates"
    );
  });

  test.afterAll(async () => {
    if (!gwUser) return;
    const userId = gwUser.id;
    const cleanupFailures: string[] = [];
    for (const [method, target] of [
      ["DELETE", `assistant_tool_quota?user_id=eq.${userId}`],
      ["DELETE", `assistant_prefs?user_id=eq.${userId}`],
      ["DELETE", `assistant_conversations?user_id=eq.${userId}`],
      ...(confirmExperimentId ? [["DELETE", `experiments?id=eq.${confirmExperimentId}`] as const] : []),
      ...(confirmStartupId ? [["DELETE", `startups?id=eq.${confirmStartupId}`] as const] : []),
      ...(confirmWorkspaceId ? [["DELETE", `workspace_members?workspace_id=eq.${confirmWorkspaceId}`] as const] : []),
      ...(confirmWorkspaceId ? [["DELETE", `workspaces?id=eq.${confirmWorkspaceId}`] as const] : []),
    ] as const) {
      try {
        const response = await rest(method, target);
        if (!response.ok) cleanupFailures.push(`${method} ${target}: HTTP ${response.status}`);
      } catch (err) {
        cleanupFailures.push(`${method} ${target}: ${err instanceof Error ? err.message : "network error"}`);
      }
    }
    try {
      const response = await fetch(`${env.url}/auth/v1/admin/users/${userId}`, {
        method: "DELETE",
        headers: svcHeaders,
      });
      if (!response.ok) cleanupFailures.push(`DELETE auth user: HTTP ${response.status}`);
    } catch (err) {
      cleanupFailures.push(`DELETE auth user: ${err instanceof Error ? err.message : "network error"}`);
    }
    if (cleanupFailures.length) {
      throw new Error(`E2E cleanup incomplete: ${cleanupFailures.join("; ")}`);
    }
  });

  test("assistant tool call renders deterministic table card", async ({ page }) => {
    if (!gwUser) throw new Error("gateway user not created (beforeAll failed)");
    await loginAs(page, gwUser.email, gwUser.password);
    await page.goto("/assistant");
    await page.getByTitle(tableThreadTitle).click();
    const table = page.locator(".assistant-cards table");
    await expect(table, "seeded tool card renders its table").toHaveCount(1, {
      timeout: 15_000,
    });
    await expect(table.locator("th")).toHaveText(TABLE_COLUMNS);
    await expect(table.locator("tbody tr")).toHaveCount(TABLE_ROWS.length);
    await expect(
      table.locator("td", { hasText: "Acme" }),
      "first seeded row cell renders"
    ).toHaveCount(1);
  });

  test("portfolio CSV download returns 200 with attachment", async ({ page }) => {
    if (!gwUser) throw new Error("gateway user not created (beforeAll failed)");
    await loginAs(page, gwUser.email, gwUser.password);
    const r = await page.request.get(
      "/api/reports/portfolio/export?scope=all&format=csv"
    );
    expect(r.status()).toBe(200);
    const disposition = r.headers()["content-disposition"] ?? "";
    expect(disposition).toContain("attachment");
    expect(disposition).toContain("portfolio-all.csv");
    expect(r.headers()["content-type"] ?? "").toContain("text/csv");
    const text = await r.text();
    expect(text.charCodeAt(0)).toBe(0xfeff);
    expect(text.slice(1).split("\n")[0]).toBe("section,item,field,value");
  });

  test("quota-denied surfaces on exhausted budget (UI + denial JSON)", async ({
    page,
  }) => {
    if (!gwUser) throw new Error("gateway user not created (beforeAll failed)");
    await loginAs(page, gwUser.email, gwUser.password);
    await page.goto("/assistant");
    await page.getByTitle(`E2E tools-gw approve ${nonce}`).click();
    // This valid signed proposal passes integrity verification, then denies
    // before execution on the exhausted plans_write budget. The next test
    // resets this same test user's quota and approves the unchanged proposal.
    const card = page.locator(".assistant-cards > div", { hasText: confirmExperimentId });
    await expect(card, "signed proposal card renders").toHaveCount(1, {
      timeout: 15_000,
    });
    await card.getByRole("button").click();
    await expect(
      card.getByText("FAMILY_QUOTA"),
      "denial code surfaces on the card (Action failed (FAMILY_QUOTA))"
    ).toBeVisible({ timeout: 15_000 });

    // Wire mirror of the unit denial shape {code, retryAfter, plans_url}.
    const denied = await page.request.post("/api/assistant/tools", {
      data: { action: "retry", message_id: failedMessageId },
    });
    expect(denied.status()).toBe(429);
    const body = (await denied.json()) as {
      code?: string;
      retryAfter?: number;
      plans_url?: string;
    };
    expect(body.code).toBe("FAMILY_QUOTA");
    expect(typeof body.retryAfter).toBe("number");
    expect(body.retryAfter ?? 0).toBeGreaterThan(0);
    expect(body.plans_url).toBe("/plans?reason=assistant_quota");
  });

  test("signed destructive proposal executes only after owner confirmation and persists its result", async ({
    page,
  }) => {
    if (!gwUser) throw new Error("gateway user not created (beforeAll failed)");
    const todayUtc = new Date().toISOString().slice(0, 10);
    const quotaReset = await rest(
      "PATCH",
      `assistant_tool_quota?user_id=eq.${gwUser.id}&family=eq.plans_write&day=eq.${todayUtc}`,
      { used_count: 0 },
    );
    if (!quotaReset.ok) throw new Error(`proposal quota reset failed: ${quotaReset.status}`);

    await loginAs(page, gwUser.email, gwUser.password);
    await page.goto("/assistant");
    await page.getByTitle(`E2E tools-gw approve ${nonce}`).click();

    const card = page.locator(".assistant-cards > div", { hasText: confirmExperimentId });
    await expect(card, "signed proposal card renders for its owner").toHaveCount(1, {
      timeout: 15_000,
    });
    await card.getByRole("button").click();
    await expect(card).toContainText(`Experiment updated (${confirmExperimentId})`, {
      timeout: 15_000,
    });

    const persisted = await rest(
      "GET",
      `experiments?select=id,design&id=eq.${confirmExperimentId}`,
    );
    if (!persisted.ok) throw new Error(`confirmed experiment read failed: ${persisted.status}`);
    const rows = (await persisted.json()) as Array<{
      id: string;
      design: Record<string, unknown>;
    }>;
    expect(rows).toEqual([
      {
        id: confirmExperimentId,
        design: { e2e_fixture: true, approved_in_test: true },
      },
    ]);

    const resolvedProposal = await rest(
      "GET",
      `assistant_messages?select=content&id=eq.${confirmMessageId}`,
    );
    if (!resolvedProposal.ok) {
      throw new Error(`confirmed proposal read failed: ${resolvedProposal.status}`);
    }
    const messageRows = (await resolvedProposal.json()) as Array<{ content: string }>;
    expect(messageRows).toHaveLength(1);
    expect(messageRows[0].content).toBe(`Experiment updated (${confirmExperimentId})`);
  });
});
