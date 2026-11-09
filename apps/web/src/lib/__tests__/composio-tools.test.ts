import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";

vi.mock("server-only", () => ({}));

import {
  getComposioApiKey,
  listComposioToolkits,
  manageComposioConnections,
  searchComposioTools,
  executeComposioRemoteBash,
} from "../../../../../packages/tools/composio";
import { parseAssistantToolCall } from "@/lib/assistant/model";

describe("Composio Integration Suite", () => {
  const originalFetch = global.fetch;
  const originalApiKey = process.env.COMPOSIO_API_KEY;

  beforeEach(() => {
    process.env.COMPOSIO_API_KEY = originalApiKey || "ak_mock_test_key_for_unit_tests";
  });

  afterEach(() => {
    global.fetch = originalFetch;
    if (originalApiKey !== undefined) {
      process.env.COMPOSIO_API_KEY = originalApiKey;
    } else {
      delete process.env.COMPOSIO_API_KEY;
    }
  });

  it("retrieves the active Composio API key", () => {
    const key = getComposioApiKey();
    expect(key).toBeDefined();
    expect(key).toContain("ak_");
  });

  it("parses valid assistant tool calls for all Composio tools", () => {
    const searchCall = parseAssistantToolCall("composio_search_tools", {
      query: "send email via gmail",
    });
    expect(searchCall.name).toBe("composio_search_tools");
    expect(searchCall.args).toEqual({ query: "send email via gmail" });

    const manageCall = parseAssistantToolCall("composio_manage_connection", {
      toolkits: ["github", "slack"],
    });
    expect(manageCall.name).toBe("composio_manage_connection");
    expect(manageCall.args).toEqual({ toolkits: ["github", "slack"] });

    const executeCall = parseAssistantToolCall("composio_execute_action", {
      tool_slug: "GITHUB_CREATE_AN_ISSUE",
      arguments: { title: "Test issue" },
    });
    expect(executeCall.name).toBe("composio_execute_action");
    expect((executeCall.args as Record<string, unknown>).tool_slug).toBe("GITHUB_CREATE_AN_ISSUE");

    const listCall = parseAssistantToolCall("composio_list_toolkits", {
      search: "notion",
      limit: 10,
    });
    expect(listCall.name).toBe("composio_list_toolkits");

    const bashCall = parseAssistantToolCall("composio_remote_bash", {
      command: "echo hello",
    });
    expect(bashCall.name).toBe("composio_remote_bash");
    expect((bashCall.args as Record<string, unknown>).command).toBe("echo hello");
  });

  it("rejects invalid arguments for Composio tools fail-closed", () => {
    expect(() => parseAssistantToolCall("composio_search_tools", {})).toThrow();
    expect(() =>
      parseAssistantToolCall("composio_manage_connection", { toolkits: [] })
    ).toThrow();
    expect(() => parseAssistantToolCall("composio_execute_action", {})).toThrow();
    expect(() => parseAssistantToolCall("composio_remote_bash", {})).toThrow();
  });

  it("searchComposioTools queries tool router and structures results", async () => {
    global.fetch = vi.fn().mockImplementation(async (url: string) => {
      if (url.includes("/tool_router/session") && !url.includes("/execute")) {
        return new Response(JSON.stringify({ session_id: "trs_mock_123" }), {
          status: 201,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (url.includes("/execute")) {
        return new Response(
          JSON.stringify({
            data: {
              results: [
                {
                  index: 1,
                  use_case: "send email",
                  execution_guidance: "Use GMAIL_SEND_EMAIL",
                  primary_tool_slugs: ["GMAIL_SEND_EMAIL"],
                  related_tool_slugs: [],
                  toolkits: ["gmail"],
                },
              ],
              toolkit_connection_statuses: [
                { toolkit: "gmail", has_active_connection: true },
              ],
            },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      return new Response("Not found", { status: 404 });
    });

    const res = await searchComposioTools("send email", "user_1");
    expect(res.results.length).toBe(1);
    expect(res.summary).toContain("GMAIL_SEND_EMAIL");
    expect(res.table.rows.length).toBe(1);
    expect(res.table.rows[0][0]).toBe("GMAIL_SEND_EMAIL");
    expect(res.table.rows[0][2]).toBe("Connected");
  });

  it("manageComposioConnections returns OAuth redirect url when auth needed", async () => {
    global.fetch = vi.fn().mockImplementation(async (url: string) => {
      if (url.includes("/tool_router/session") && !url.includes("/execute")) {
        return new Response(JSON.stringify({ session_id: "trs_mock_123" }), {
          status: 201,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (url.includes("/execute")) {
        return new Response(
          JSON.stringify({
            data: {
              message: "Initiated",
              results: {
                github: {
                  toolkit: "github",
                  status: "initiated",
                  redirect_url: "https://connect.composio.dev/link/mock_link",
                },
              },
            },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      return new Response("Not found", { status: 404 });
    });

    const res = await manageComposioConnections(["github"], "user_1");
    expect(res.redirect_url).toBe("https://connect.composio.dev/link/mock_link");
    expect(res.summary).toContain("Authentication required for github");
    expect(res.table.rows[0][0]).toBe("github");
  });

  it("listComposioToolkits filters toolkits by search term", async () => {
    global.fetch = vi.fn().mockImplementation(async () => {
      return new Response(
        JSON.stringify({
          items: [
            { slug: "github", name: "GitHub", enabled: true },
            { slug: "slack", name: "Slack", enabled: true },
            { slug: "gmail", name: "Gmail", enabled: true },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    });

    const res = await listComposioToolkits({ search: "slack" });
    expect(res.toolkits.length).toBe(1);
    expect(res.toolkits[0].slug).toBe("slack");
    expect(res.table.rows[0][0]).toBe("slack");
  });

  it("executeComposioRemoteBash captures stdout and status", async () => {
    global.fetch = vi.fn().mockImplementation(async (url: string) => {
      if (url.includes("/tool_router/session") && !url.includes("/execute")) {
        return new Response(JSON.stringify({ session_id: "trs_mock_123" }), {
          status: 201,
          headers: { "Content-Type": "application/json" },
        });
      }
      return new Response(
        JSON.stringify({
          result_type: "completed",
          data: {
            stdout: "42\n",
            stderr: "",
            stdoutLines: 1,
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    });

    const res = await executeComposioRemoteBash("echo 42", "user_1");
    expect(res.successful).toBe(true);
    expect(res.stdout).toBe("42\n");
    expect(res.summary).toContain("Executed bash command successfully");
  });
});
