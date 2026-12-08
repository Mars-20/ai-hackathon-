// Unified Tools Gateway — Composio Integration Suite (v3.1 REST API)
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
  _metadata?: Record<string, unknown>;
}

export interface ComposioSessionInfo {
  session_id: string;
  mcp_url?: string;
  user_id: string;
  created_at: number;
}

const COMPOSIO_BASE_URL = "https://backend.composio.dev/api/v3.1";
const DEFAULT_TIMEOUT_MS = 30_000;

async function readComposioResponse(response: Response, operation: string) {
  if (!response.ok) {
    const body = await response.text();
    throw new Error(`Composio ${operation} failed (${response.status}): ${body}`);
  }
  return response.json() as Promise<Record<string, any>>;
}

function sessionEndpoint(sessionId: string, action: string): string {
  return `${COMPOSIO_BASE_URL}/tool_router/session/${encodeURIComponent(sessionId)}/${action}`;
}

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
    body: JSON.stringify({
      user_id: userId,
      search: { enable: true },
      manage_connections: { enable: true },
    }),
    signal: AbortSignal.timeout(DEFAULT_TIMEOUT_MS),
  });

  const payload = await readComposioResponse(res, "session creation") as {
    session_id: string;
    mcp?: { url: string };
  };
  if (!payload.session_id) throw new Error("Composio session response did not include a session ID.");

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
    sessionEndpoint(session.session_id, "search"),
    {
      method: "POST",
      headers: {
        "x-api-key": apiKey,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ queries: [{ use_case: query }] }),
      signal: AbortSignal.timeout(DEFAULT_TIMEOUT_MS),
    }
  );

  const data = await readComposioResponse(res, "tool search");
  const results: ComposioSearchResult[] = Array.isArray(data.results) ? data.results : [];
  const connectionStatuses: ComposioToolkitConnectionStatus[] =
    Array.isArray(data.toolkit_connection_statuses) ? data.toolkit_connection_statuses : [];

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

  const res = await fetch(sessionEndpoint(session.session_id, "execute_meta"), {
    method: "POST",
    headers: {
      "x-api-key": apiKey,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      slug: "COMPOSIO_MANAGE_CONNECTIONS",
      arguments: { toolkits },
    }),
    signal: AbortSignal.timeout(DEFAULT_TIMEOUT_MS),
  });

  const json = await readComposioResponse(res, "connection management");
  if (json.result_type === "failed" || json.error) {
    const error = typeof json.error === "string" ? json.error : "connection management did not complete";
    throw new Error(`Composio connection management failed: ${error}`);
  }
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
  } else if (Object.keys(results).length > 0) {
    summary = `All requested connections are active: ${toolkits.join(", ")}`;
  } else {
    summary = `Composio returned no connection status for: ${toolkits.join(", ")}`;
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

/** Create a user-scoped Composio OAuth link for one toolkit. */
export async function createComposioConnectionLink(
  toolkit: string,
  userId: string
): Promise<{ redirect_url: string; connected_account_id?: string }> {
  const session = await getOrCreateComposioSession(userId);
  const apiKey = getComposioApiKey();
  const response = await fetch(sessionEndpoint(session.session_id, "link"), {
    method: "POST",
    headers: {
      "x-api-key": apiKey,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ toolkit }),
    signal: AbortSignal.timeout(DEFAULT_TIMEOUT_MS),
  });
  const result = await readComposioResponse(response, "connection link") as {
    redirect_url?: string;
    connected_account_id?: string;
  };
  if (typeof result.redirect_url !== "string" || !result.redirect_url.startsWith("https://")) {
    throw new Error("Composio did not return a secure connection URL.");
  }
  return {
    redirect_url: result.redirect_url,
    ...(result.connected_account_id ? { connected_account_id: result.connected_account_id } : {}),
  };
}

export interface ComposioConnectedAccount {
  id: string;
  toolkit_slug: string;
  user_id: string;
  status: string;
  alias?: string;
}

/** List only the current user's Composio accounts for status display. */
export async function listComposioConnections(
  userId: string,
  toolkits: string[] = []
): Promise<ComposioConnectedAccount[]> {
  const apiKey = getComposioApiKey();
  const url = new URL(`${COMPOSIO_BASE_URL}/connected_accounts`);
  url.searchParams.append("user_ids", userId);
  url.searchParams.set("limit", "100");
  for (const toolkit of toolkits) {
    url.searchParams.append("toolkit_slugs", toolkit);
  }

  const response = await fetch(url, {
    headers: { "x-api-key": apiKey },
    signal: AbortSignal.timeout(DEFAULT_TIMEOUT_MS),
  });
  const payload = await readComposioResponse(response, "connected account listing");
  const items = Array.isArray(payload.items) ? payload.items : [];
  return items.flatMap((item: Record<string, any>) => {
    const toolkitSlug = item.toolkit?.slug;
    if (typeof item.id !== "string" || typeof toolkitSlug !== "string") return [];
    return [{
      id: item.id,
      toolkit_slug: toolkitSlug,
      user_id: typeof item.user_id === "string" ? item.user_id : userId,
      status: typeof item.status === "string" ? item.status : "UNKNOWN",
      ...(typeof item.alias === "string" ? { alias: item.alias } : {}),
    } satisfies ComposioConnectedAccount];
  });
}

/**
 * Execute an external action through the user's Composio Tool Router session.
 */
export async function executeComposioAction(
  toolSlug: string,
  args: Record<string, unknown> = {},
  userId = "default_user",
  connectedAccountId?: string
): Promise<{
  summary: string;
  successful: boolean;
  data: unknown;
  error?: string | null;
  log_id?: string;
  _metadata?: Record<string, unknown>;
}> {
  const apiKey = getComposioApiKey();

  const session = await getOrCreateComposioSession(userId);
  const response = await fetch(sessionEndpoint(session.session_id, "execute"), {
    method: "POST",
    headers: {
      "x-api-key": apiKey,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      tool_slug: toolSlug,
      arguments: args,
      ...(connectedAccountId ? { account: connectedAccountId } : {}),
    }),
    signal: AbortSignal.timeout(DEFAULT_TIMEOUT_MS),
  });
  const json = await readComposioResponse(response, `execution of ${toolSlug}`);
  const successful = json.result_type === "completed" && !json.error;
  const errorMessage = typeof json.error === "string"
    ? json.error
    : typeof json.error?.message === "string"
      ? json.error.message
      : null;
  
  // ✅ Fix F-008: Label external data with source metadata for Verifier
  return {
    summary: successful
      ? `Executed ${toolSlug} successfully`
      : `Failed executing ${toolSlug}: ${errorMessage || json.result_type || "execution was not completed"}`,
    successful,
    data: json.data ?? json,
    error: errorMessage,
    log_id: json.log_id,
    _metadata: {
      source: "external_app_composio",
      app: toolSlug.split("_")[0], // e.g., "GITHUB_CREATE_ISSUE" → "GITHUB"
      action: toolSlug,
      timestamp: new Date().toISOString(),
      trust_level: "unverified", // ✅ Verifier must check factual claims from external apps
      user_id: userId,
    },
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
  const limit = Math.max(1, Math.min(1000, options.limit || 25));
  const url = new URL(`${COMPOSIO_BASE_URL}/toolkits`);
  if (options.category) url.searchParams.set("category", options.category);
  if (options.search) url.searchParams.set("search", options.search);
  url.searchParams.set("limit", String(limit));

  const res = await fetch(url, {
    headers: { "x-api-key": apiKey },
    signal: AbortSignal.timeout(DEFAULT_TIMEOUT_MS),
  });
  const data = await readComposioResponse(res, "toolkit listing");
  const items: ComposioToolkitItem[] = Array.isArray(data.items) ? data.items : [];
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

  const res = await fetch(sessionEndpoint(session.session_id, "execute_meta"), {
    method: "POST",
    headers: {
      "x-api-key": apiKey,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      slug: "COMPOSIO_REMOTE_BASH_TOOL",
      arguments: { command },
    }),
    signal: AbortSignal.timeout(DEFAULT_TIMEOUT_MS),
  });

  const json = await readComposioResponse(res, "remote bash");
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
