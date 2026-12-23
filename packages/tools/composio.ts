// Unified Tools Gateway — Composio Integration Suite (v3 REST API)
// Provides AI-OS agents, assistants, and founders with access to 1,000+ app toolkits
// (GitHub, Slack, Gmail, Notion, Jira, Linear, HubSpot, Google Calendar, etc.)
// Zero @/ imports: packages/tools layer convention.

export interface ComposioToolkitItem {
  name: string;
  slug: string;
  type?: string;
  enabled?: boolean;
  categories?: string[];
  description?: string;
  composio_managed_auth_schemes?: string[];
}

export interface ComposioSearchResult {
  index: number;
  use_case: string;
  execution_guidance?: string;
  primary_tool_slugs: string[];
  related_tool_slugs: string[];
  toolkits: string[];
}

export interface ComposioToolkitConnectionStatus {
  toolkit: string;
  has_active_connection: boolean;
  description?: string;
  connection_details?: Record<string, unknown>;
}

export interface ComposioManageConnectionsResult {
  message?: string;
  results: Record<
    string,
    {
      toolkit: string;
      status: "active" | "initiated" | "failed" | string;
      redirect_url?: string;
      instruction?: string;
      was_reinitiated?: boolean;
    }
  >;
}

export interface ComposioExecutionResult {
  result_type?: "completed" | "failed" | string;
  successful?: boolean;
  data: Record<string, unknown> | unknown;
  error?: string | null;
  log_id?: string;
  _metadata?: {
    source: string;
    app: string;
    action: string;
    timestamp: string;
    trust_level: string;
    user_id: string;
  };
}

export interface ComposioSessionInfo {
  session_id: string;
  mcp_url?: string;
  user_id: string;
  created_at: number;
}

const COMPOSIO_BASE_URL = "https://backend.composio.dev/api/v3";
const DEFAULT_TIMEOUT_MS = 30_000;

/** Retrieve Composio API key from environment with fallback */
export function getComposioApiKey(): string {
  const key = process.env.COMPOSIO_API_KEY || "";
  if (!key) {
    throw new Error(
      "COMPOSIO_API_KEY environment variable is not configured. Please set COMPOSIO_API_KEY in .env.local."
    );
  }
  return key.trim();
}

/** Session cache by user_id to reduce session creation roundtrips */
const sessionCache = new Map<string, ComposioSessionInfo>();

/**
 * Get or create an active Tool Router session for a user.
 * Sessions allow executing meta-tools (COMPOSIO_SEARCH_TOOLS, COMPOSIO_MANAGE_CONNECTIONS,
 * COMPOSIO_REMOTE_BASH_TOOL) and individual app actions.
 */
export async function getOrCreateComposioSession(
  userId = "default_user",
  forceNew = false
): Promise<ComposioSessionInfo> {
  const cached = sessionCache.get(userId);
  const now = Date.now();
  // Reuse session if created within last 25 minutes
  if (!forceNew && cached && now - cached.created_at < 25 * 60 * 1000) {
    return cached;
  }

  const apiKey = getComposioApiKey();
  const res = await fetch(`${COMPOSIO_BASE_URL}/tool_router/session`, {
    method: "POST",
    headers: {
      "x-api-key": apiKey,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ user_id: userId }),
    signal: AbortSignal.timeout(DEFAULT_TIMEOUT_MS),
  });

  if (!res.ok) {
    const errorText = await res.text();
    throw new Error(`Composio session creation failed (${res.status}): ${errorText}`);
  }

  const payload = (await res.json()) as {
    session_id: string;
    mcp?: { url: string };
  };

  const sessionInfo: ComposioSessionInfo = {
    session_id: payload.session_id,
    mcp_url: payload.mcp?.url,
    user_id: userId,
    created_at: now,
  };

  sessionCache.set(userId, sessionInfo);
  return sessionInfo;
}

/**
 * Search Composio's 1,000+ app tools for a specific intent or workflow.
 * Uses COMPOSIO_SEARCH_TOOLS via the tool-router session.
 */
export async function searchComposioTools(
  query: string,
  userId = "default_user"
): Promise<{
  results: ComposioSearchResult[];
  connection_statuses: ComposioToolkitConnectionStatus[];
  summary: string;
  table: { columns: string[]; rows: string[][] };
}> {
  const session = await getOrCreateComposioSession(userId);
  const apiKey = getComposioApiKey();

  const res = await fetch(
    `${COMPOSIO_BASE_URL}/tool_router/session/${session.session_id}/execute`,
    {
      method: "POST",
      headers: {
        "x-api-key": apiKey,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        tool_slug: "COMPOSIO_SEARCH_TOOLS",
        arguments: { query },
      }),
      signal: AbortSignal.timeout(DEFAULT_TIMEOUT_MS),
    }
  );

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Composio search failed (${res.status}): ${errText}`);
  }

  const json = await res.json();
  const data = json.data || {};
  const results: ComposioSearchResult[] = data.results || [];
  const connectionStatuses: ComposioToolkitConnectionStatus[] =
    data.toolkit_connection_statuses || [];

  const rows: string[][] = [];
  for (const item of results) {
    for (const slug of item.primary_tool_slugs) {
      const toolkit = item.toolkits.join(", ");
      const conn = connectionStatuses.find((c) =>
        item.toolkits.includes(c.toolkit)
      );
      const status = conn?.has_active_connection ? "Connected" : "Auth Needed";
      rows.push([slug, toolkit, status, item.execution_guidance || item.use_case]);
    }
  }

  const primarySlugs = results.flatMap((r) => r.primary_tool_slugs);
  const summary =
    primarySlugs.length > 0
      ? `Found ${primarySlugs.length} Composio tool(s) for "${query}": ${primarySlugs.slice(0, 3).join(", ")}`
      : `No matching Composio tools found for "${query}".`;

  return {
    results,
    connection_statuses: connectionStatuses,
    summary,
    table: {
      columns: ["Tool Slug", "Toolkit", "Connection Status", "Guidance"],
      rows,
    },
  };
}

/**
 * Manage connections / authentication for external toolkits (e.g. ['github', 'slack', 'gmail']).
 * Returns active status if connected, or branded authorization link (redirect_url) if authorization is required.
 */
export async function manageComposioConnections(
  toolkits: string[],
  userId = "default_user"
): Promise<{
  summary: string;
  results: ComposioManageConnectionsResult["results"];
  redirect_url?: string;
  table: { columns: string[]; rows: string[][] };
}> {
  const session = await getOrCreateComposioSession(userId);
  const apiKey = getComposioApiKey();

  const res = await fetch(
    `${COMPOSIO_BASE_URL}/tool_router/session/${session.session_id}/execute`,
    {
      method: "POST",
      headers: {
        "x-api-key": apiKey,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        tool_slug: "COMPOSIO_MANAGE_CONNECTIONS",
        arguments: { toolkits },
      }),
      signal: AbortSignal.timeout(DEFAULT_TIMEOUT_MS),
    }
  );

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Composio manage connections failed (${res.status}): ${errText}`);
  }

  const json = await res.json();
  const data = (json.data || {}) as ComposioManageConnectionsResult;
  const results = data.results || {};

  const rows: string[][] = [];
  let primaryRedirectUrl: string | undefined;

  for (const [tk, item] of Object.entries(results)) {
    rows.push([
      item.toolkit || tk,
      item.status,
      item.redirect_url ? "OAuth Link Ready" : "Active / Verified",
    ]);
    if (item.redirect_url && !primaryRedirectUrl) {
      primaryRedirectUrl = item.redirect_url;
    }
  }

  const needsAuth = Object.values(results).filter((r) => r.redirect_url);
  let summary = "";
  if (needsAuth.length > 0) {
    const authList = needsAuth.map((r) => r.toolkit).join(", ");
    summary = `Authentication required for ${authList}. Please use the authorization link to connect.`;
  } else {
    summary = `All requested connections are active: ${toolkits.join(", ")}`;
  }

  return {
    summary,
    results,
    redirect_url: primaryRedirectUrl,
    table: {
      columns: ["Toolkit", "Status", "Auth State"],
      rows,
    },
  };
}

/**
 * Execute an external action via Composio Tool Router or direct execution.
 */
export async function executeComposioAction(
  toolSlug: string,
  args: Record<string, unknown> = {},
  userId = "default_user",
  connectedAccountId?: string
): Promise<ComposioExecutionResult & { summary: string }> {
  const apiKey = getComposioApiKey();

  // Session creation has no user action side effect, so a failure here can
  // still use the direct endpoint. Once `/execute` is attempted, however, a
  // timeout, malformed response, or non-OK status has an ambiguous outcome:
  // the remote action may already have completed. Never retry it through a
  // second endpoint, which could send an email/create a ticket twice.
  let session: { session_id: string } | null = null;
  try {
    session = await getOrCreateComposioSession(userId);
  } catch {
    // No user action was attempted. Preserve the direct endpoint fallback for
    // deployments where a Tool Router session cannot be created.
  }

  if (session) {
    try {
      const res = await fetch(
        `${COMPOSIO_BASE_URL}/tool_router/session/${session.session_id}/execute`,
        {
          method: "POST",
          headers: {
            "x-api-key": apiKey,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            tool_slug: toolSlug,
            arguments: args,
          }),
          signal: AbortSignal.timeout(DEFAULT_TIMEOUT_MS),
        }
      );
      let json: Record<string, unknown>;
      try {
        json = (await res.json()) as Record<string, unknown>;
      } catch {
        return {
          summary: `The execution outcome for ${toolSlug} is unknown. Verify the destination before attempting it again.`,
          successful: false,
          data: null,
          error: "Tool Router returned an unreadable execution response",
        };
      }
      const isOk = res.ok && (json.result_type === "completed" || json.successful === true);
      return {
        summary: isOk
          ? `Executed ${toolSlug} successfully`
          : `The execution outcome for ${toolSlug} is unknown. Verify the destination before attempting it again.`,
        successful: isOk,
        data: json.data,
        error: isOk ? null : String(json.error ?? `Tool Router returned HTTP ${res.status}`),
        log_id: typeof json.log_id === "string" ? json.log_id : undefined,
      };
    } catch (error) {
      return {
        summary: `The execution outcome for ${toolSlug} is unknown. Verify the destination before attempting it again.`,
        successful: false,
        data: null,
        error: error instanceof Error ? error.message : "Tool Router execution failed",
      };
    }
  }

  const directPayload: Record<string, unknown> = {
    user_id: userId,
    arguments: args,
  };
  if (connectedAccountId) {
    directPayload.connected_account_id = connectedAccountId;
  }

  const directRes = await fetch(
    `${COMPOSIO_BASE_URL}/tools/execute/${encodeURIComponent(toolSlug)}`,
    {
      method: "POST",
      headers: {
        "x-api-key": apiKey,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(directPayload),
      signal: AbortSignal.timeout(DEFAULT_TIMEOUT_MS),
    }
  );

  const json = await directRes.json();
  const successful = directRes.ok && (json.successful !== false);
  
  // ✅ Fix F-008: Label external data with source metadata for Verifier
  return {
    summary: successful
      ? `Executed ${toolSlug} successfully`
      : `Failed executing ${toolSlug}: ${json.error?.message || json.error || directRes.statusText}`,
    successful,
    data: json.data || json,
    error: json.error?.message || (typeof json.error === "string" ? json.error : null),
    log_id: json.log_id,
    _metadata: {
      source: "external_app_composio",
      app: toolSlug.split("_")[0], // e.g., "GITHUB_CREATE_ISSUE" → "GITHUB"
      action: toolSlug,
      timestamp: new Date().toISOString(),
      trust_level: "unverified", // ✅ Verifier must check factual claims from external apps
      user_id: userId,
    }
  };
}

/**
 * List available toolkits from the Composio catalog (1,000+ available apps).
 */
export async function listComposioToolkits(
  options: {
    category?: string;
    search?: string;
    limit?: number;
  } = {}
): Promise<{
  toolkits: ComposioToolkitItem[];
  total: number;
  summary: string;
  table: { columns: string[]; rows: string[][] };
}> {
  const apiKey = getComposioApiKey();
  const limit = options.limit || 25;
  const url = new URL(`${COMPOSIO_BASE_URL}/toolkits`);
  if (options.category) url.searchParams.set("category", options.category);
  if (options.search) url.searchParams.set("search", options.search);

  const res = await fetch(url.toString(), {
    headers: { "x-api-key": apiKey },
    signal: AbortSignal.timeout(DEFAULT_TIMEOUT_MS),
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Failed to list toolkits (${res.status}): ${errText}`);
  }

  const data = await res.json();
  const items: ComposioToolkitItem[] = data.items || [];
  const filtered = options.search
    ? items.filter(
        (t) =>
          t.name.toLowerCase().includes(options.search!.toLowerCase()) ||
          t.slug.toLowerCase().includes(options.search!.toLowerCase())
      )
    : items;

  const sliced = filtered.slice(0, limit);
  const rows = sliced.map((t) => [
    t.slug,
    t.name,
    (t.composio_managed_auth_schemes || []).join(", ") || "Custom/Key",
    t.enabled ? "Enabled" : "Disabled",
  ]);

  return {
    toolkits: sliced,
    total: filtered.length,
    summary: `Found ${filtered.length} Composio toolkits (showing top ${sliced.length}).`,
    table: {
      columns: ["Slug", "Toolkit Name", "Auth Schemes", "Status"],
      rows,
    },
  };
}

/**
 * Execute command in Composio remote sandbox (COMPOSIO_REMOTE_BASH_TOOL).
 */
export async function executeComposioRemoteBash(
  command: string,
  userId = "default_user"
): Promise<{
  summary: string;
  stdout: string;
  stderr: string;
  successful: boolean;
}> {
  const session = await getOrCreateComposioSession(userId);
  const apiKey = getComposioApiKey();

  const res = await fetch(
    `${COMPOSIO_BASE_URL}/tool_router/session/${session.session_id}/execute`,
    {
      method: "POST",
      headers: {
        "x-api-key": apiKey,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        tool_slug: "COMPOSIO_REMOTE_BASH_TOOL",
        arguments: { command },
      }),
      signal: AbortSignal.timeout(DEFAULT_TIMEOUT_MS),
    }
  );

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Remote bash failed (${res.status}): ${errText}`);
  }

  const json = await res.json();
  const data = json.data || {};
  const stdout = typeof data.stdout === "string" ? data.stdout : "";
  const stderr = typeof data.stderr === "string" ? data.stderr : "";
  const successful = json.result_type === "completed" && !json.error;

  return {
    summary: successful
      ? `Executed bash command successfully (${data.stdoutLines || 1} lines)`
      : `Bash execution finished with notice: ${json.error || stderr}`,
    stdout,
    stderr,
    successful,
  };
}
