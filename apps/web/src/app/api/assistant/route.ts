// POST /api/assistant — chat turn (SSE). Thin wrapper: auth + context,
// all logic lives in lib/assistant/http.ts.
import { NextRequest, NextResponse } from "next/server";
import { cookies } from "next/headers";
import { createServerSupabaseClient, createServiceRoleClient } from "@/lib/supabase/server";
import {
  handleAssistantPost,
  markServiceRoleClient,
  resolveEntitlementFor,
  type AssistantHttpContext,
} from "@/lib/assistant/http";
import { getDailyQuota } from "@/lib/assistant/quota";
import { assistantClosedResponse, isAssistantOpen } from "@/lib/assistant/gate";
import {
  getAssistantImprovementRecorder,
  getAssistantSessionContextLoader,
} from "@/lib/assistant/runtime";

export async function POST(req: NextRequest) {
  const supabase = await createServerSupabaseClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return NextResponse.json(
      { error: "Unauthorized", code: "UNAUTHENTICATED" },
      { status: 401 }
    );
  }
  // Closed rollout (spec §10/§11): auth first (401 above), gate second.
  if (!isAssistantOpen()) return assistantClosedResponse();
  const admin = markServiceRoleClient(createServiceRoleClient());
  let entitlement: AssistantHttpContext["entitlement"];
  try {
    entitlement = await resolveEntitlementFor(admin, user.id);
  } catch {
    return NextResponse.json(
      { error: "Entitlement check unavailable. Try again shortly.", retryAfter: 60 },
      { status: 429, headers: { "Retry-After": "60" } }
    );
  }
  const cookieStore = await cookies();
  const cookieLocale = cookieStore.get("NEXT_LOCALE")?.value;
  const ctx: AssistantHttpContext = {
    userId: user.id,
    db: supabase,
    admin,
    entitlement,
    quotaMax: getDailyQuota(),
    cookieLocale: cookieLocale ?? null,
    // Req 5.2 — the continuity context a new session resumes with.
    loadSessionContext: getAssistantSessionContextLoader(),
    // Req 6.1, 6.3 — the outcome of every turn in the improvement pipeline.
    improvement: getAssistantImprovementRecorder(),
  };
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    body = null;
  }
  return handleAssistantPost(ctx, body);
}
