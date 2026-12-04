import "server-only";

import { createDelegatedAgentHeaders } from "@/lib/agent/delegated-request";

export const PLATFORM_AGENT_IDS = [
  "decision_compass",
  "landing_page",
  "media_360",
  "real_estate",
  "social_media",
  "tax_relief",
  "hr",
  "workflow",
] as const;

export type PlatformAgentId = (typeof PLATFORM_AGENT_IDS)[number];

export interface PlatformAgentCall {
  agent_id: PlatformAgentId;
  action: string;
  payload: Record<string, unknown>;
}

export type PlatformAgentDelegate = (
  userId: string,
  workspaceId: string,
  startupId: string | null,
  call: PlatformAgentCall
) => Promise<{ summary: string; result: unknown }>;

export function getPlatformInternalBaseUrl(): string {
  const configured = process.env.NEXT_PUBLIC_APP_URL;
  if (configured) {
    const url = new URL(configured);
    if (process.env.NODE_ENV === "production" && url.protocol !== "https:") {
      throw new Error("Internal agent delegation requires HTTPS in production");
    }
    return url.origin;
  }
  if (process.env.VERCEL_URL) return `https://${process.env.VERCEL_URL}`;
  if (process.env.NODE_ENV !== "production") return "http://localhost:3000";
  throw new Error("Platform base URL is not configured for internal agent delegation");
}

const ROUTES: Record<PlatformAgentId, string> = {
  decision_compass: "/api/agent/decision-compass",
  landing_page: "/api/agent/landing-page",
  media_360: "/api/agent/media-360",
  real_estate: "/api/agent/real-estate",
  social_media: "/api/agent/social-media",
  tax_relief: "/api/agent/tax-relief",
  hr: "/api/agent/hr",
  workflow: "/api/agent/workflow",
};

async function readBoundedResponse(response: Response, maxBytes: number): Promise<string> {
  if (!response.body) return "";
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let bytes = 0;
  let text = "";
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > maxBytes) {
        await reader.cancel();
        throw new Error("Specialist agent response exceeded the size limit");
      }
      text += decoder.decode(value, { stream: true });
    }
    return text + decoder.decode();
  } finally {
    reader.releaseLock();
  }
}

function buildBody(call: PlatformAgentCall, workspaceId: string, startupId: string | null): Record<string, unknown> {
  if (call.agent_id === "workflow") {
    if (call.action !== "run_full_launch_workflow") throw new Error("Unknown workflow action");
    if (!startupId) throw new Error("Select a company before running a workflow");
    const timeout = call.payload.timeout_ms;
    return {
      workspace_id: workspaceId,
      startup_id: startupId,
      workflow_name: "full-launch-workflow",
      ...(typeof timeout === "number" ? { timeout_ms: Math.max(1000, Math.min(120000, Math.trunc(timeout))) } : {}),
    };
  }
  const payload = { ...call.payload };
  if (startupId && typeof payload.startup_id === "string" && payload.startup_id !== startupId) {
    throw new Error("The requested company does not match the selected company");
  }
  // UI-style specialists resolve workspace context from top-level fields;
  // other APIs ignore these keys after their action schema validation.
  return {
    action: call.action,
    payload,
    workspace_id: workspaceId,
    ...(startupId ? { startup_id: startupId } : {}),
    ...(call.agent_id === "decision_compass" || call.agent_id === "tax_relief" ? { lang: "ar" } : {}),
  };
}

export function createPlatformAgentDelegate(options: {
  baseUrl?: string;
}): PlatformAgentDelegate {
  return async (userId, workspaceId, startupId, call) => {
    const path = ROUTES[call.agent_id];
    if (!path) throw new Error("This specialist agent is not registered");
    const baseUrl = options.baseUrl ?? getPlatformInternalBaseUrl();
    const body = buildBody(call, workspaceId, startupId);
    const bodyText = JSON.stringify(body);
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      ...createDelegatedAgentHeaders({ path, userId, workspaceId, body: bodyText }),
    };

    const response = await fetch(new URL(path, baseUrl), {
      method: "POST",
      headers,
      body: bodyText,
      cache: "no-store",
      signal: AbortSignal.timeout(call.agent_id === "workflow" ? 125_000 : 30_000),
    });
    const text = await readBoundedResponse(response, 200_000);
    let result: unknown;
    try { result = JSON.parse(text); } catch { result = text.slice(0, 3000); }
    if (!response.ok) {
      const details = result && typeof result === "object" ? result as Record<string, unknown> : {};
      const message = typeof details.message === "string" ? details.message : typeof details.error === "string" ? details.error : `Agent request failed (${response.status})`;
      throw new Error(message.slice(0, 500));
    }
    return { summary: `${call.agent_id}.${call.action} completed`, result };
  };
}
