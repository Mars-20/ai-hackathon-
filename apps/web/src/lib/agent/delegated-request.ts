import "server-only";

import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import type { NextRequest } from "next/server";
import type { SupabaseClient, User } from "@supabase/supabase-js";
import { createServerSupabaseClient, createServiceRoleClient } from "@/lib/supabase/server";

const ACTOR_HEADER = "x-aios-agent-user";
const WORKSPACE_HEADER = "x-aios-agent-workspace";
const TIMESTAMP_HEADER = "x-aios-agent-timestamp";
const SIGNATURE_HEADER = "x-aios-agent-signature";
const MAX_CLOCK_SKEW_MS = 60_000;

export interface AgentRequestIdentity {
  supabase: SupabaseClient;
  user: Pick<User, "id">;
  workspaceId: string | null;
  delegated: boolean;
}

function signingKey(): string {
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!key) throw new Error("Agent delegation signing key is unavailable");
  return key;
}

function signatureFor(input: {
  method: string;
  path: string;
  timestamp: string;
  userId: string;
  workspaceId: string;
  body: string;
}): Buffer {
  const bodyHash = createHash("sha256").update(input.body).digest("hex");
  const canonical = [input.method.toUpperCase(), input.path, input.timestamp, input.userId, input.workspaceId, bodyHash].join("\n");
  return createHmac("sha256", signingKey()).update(canonical).digest();
}

export function createDelegatedAgentHeaders(input: {
  method?: string;
  path: string;
  userId: string;
  workspaceId: string;
  body: string;
}): Record<string, string> {
  const timestamp = String(Date.now());
  const signature = signatureFor({ ...input, method: input.method ?? "POST", timestamp });
  return {
    [ACTOR_HEADER]: input.userId,
    [WORKSPACE_HEADER]: input.workspaceId,
    [TIMESTAMP_HEADER]: timestamp,
    [SIGNATURE_HEADER]: signature.toString("base64url"),
  };
}

async function bodyIdsMatch(body: unknown, workspaceId: string, admin: SupabaseClient): Promise<boolean> {
  if (!body || typeof body !== "object" || Array.isArray(body)) return true;
  const root = body as Record<string, unknown>;
  if (typeof root.workspace_id === "string" && root.workspace_id !== workspaceId) return false;
  const payload = root.payload;
  let scoped: Record<string, unknown> | null = null;
  if (payload && typeof payload === "object" && !Array.isArray(payload)) {
    scoped = payload as Record<string, unknown>;
    if (typeof scoped.workspace_id === "string" && scoped.workspace_id !== workspaceId) return false;
  }
  const startupIds = [root.startup_id, root.startupId, scoped?.startup_id, scoped?.startupId]
    .filter((id): id is string => typeof id === "string");
  if (!startupIds.length) return true;
  const { data, error } = await admin.from("startups").select("id")
    .eq("workspace_id", workspaceId).in("id", [...new Set(startupIds)]);
  return !error && (data?.length ?? 0) === new Set(startupIds).size;
}

export async function resolveAgentRequestIdentity(req: NextRequest): Promise<AgentRequestIdentity | null> {
  const actorId = req.headers.get(ACTOR_HEADER);
  const workspaceId = req.headers.get(WORKSPACE_HEADER);
  const timestamp = req.headers.get(TIMESTAMP_HEADER);
  const suppliedSignature = req.headers.get(SIGNATURE_HEADER);
  const hasDelegationHeaders = !!(actorId || workspaceId || timestamp || suppliedSignature);

  if (hasDelegationHeaders) {
    if (!actorId || !workspaceId || !timestamp || !suppliedSignature || !/^[0-9a-f-]{36}$/i.test(actorId) || !/^[0-9a-f-]{36}$/i.test(workspaceId)) return null;
    const timestampMs = Number(timestamp);
    if (!Number.isSafeInteger(timestampMs) || Math.abs(Date.now() - timestampMs) > MAX_CLOCK_SKEW_MS) return null;
    const body = await req.clone().text();
    let parsed: unknown;
    try { parsed = JSON.parse(body); } catch { return null; }
    const expected = signatureFor({ method: req.method, path: req.nextUrl.pathname, timestamp, userId: actorId, workspaceId, body });
    const supplied = Buffer.from(suppliedSignature, "base64url");
    if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) return null;

    const supabase = createServiceRoleClient();
    const { data: membership, error } = await supabase.from("workspace_members")
      .select("workspace_id").eq("workspace_id", workspaceId).eq("user_id", actorId).maybeSingle();
    if (error || !membership || !(await bodyIdsMatch(parsed, workspaceId, supabase))) return null;
    return { supabase, user: { id: actorId }, workspaceId, delegated: true };
  }

  const supabase = await createServerSupabaseClient();
  const { data: { user } } = await supabase.auth.getUser();
  return user ? { supabase, user, workspaceId: null, delegated: false } : null;
}
