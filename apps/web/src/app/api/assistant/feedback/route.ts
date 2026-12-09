// POST /api/assistant/feedback — the rating of an answer (Req 6.1, 6.3).
//
// Feedback is stored separately from execution signals. Only identifiers and
// the rating travel; the answer itself is never stored in this table.
import { NextRequest, NextResponse } from "next/server";

import { resolveEffectiveWorkspaceId } from "@/lib/agent-workspace";
import { createServerSupabaseClient, createServiceRoleClient } from "@/lib/supabase/server";
import { assistantFeedbackSchema } from "@/lib/validation";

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

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    body = null;
  }
  const parsed = assistantFeedbackSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid feedback payload", code: "INVALID_FEEDBACK" },
      { status: 400 }
    );
  }
  const { sessionId, messageId, rating } = parsed.data;

  // The rating must belong to the caller. The conversation is read with the
  // user-scoped client, so row level security hides someone else's session.
  const { data: conversation } = await supabase
    .from("assistant_conversations")
    .select("id,workspace_id")
    .eq("id", sessionId)
    .maybeSingle();
  const ownedConversation = conversation as {
    id: string;
    workspace_id: string | null;
  } | null;
  if (!ownedConversation) {
    return NextResponse.json(
      { error: "Unknown session", code: "UNKNOWN_SESSION" },
      { status: 404 }
    );
  }

  // Ratings must target an assistant answer owned by the caller. Do not let a
  // client classify its own/user/tool messages as agent outcomes.
  const { data: message } = await supabase
    .from("assistant_messages")
    .select("id,role")
    .eq("id", messageId)
    .eq("conversation_id", sessionId)
    .maybeSingle();
  if (!message || (message as { role?: string }).role !== "assistant") {
    return NextResponse.json(
      { error: "Unknown assistant answer", code: "UNKNOWN_MESSAGE" },
      { status: 404 }
    );
  }

  if (!ownedConversation.workspace_id) {
    return NextResponse.json(
      { error: "Conversation has no workspace", code: "NO_WORKSPACE" },
      { status: 409 }
    );
  }
  const workspaceId = await resolveEffectiveWorkspaceId(
    supabase,
    user.id,
    ownedConversation.workspace_id
  ).catch(() => null);
  if (!workspaceId || workspaceId !== ownedConversation.workspace_id) {
    return NextResponse.json(
      { error: "Conversation workspace is unavailable", code: "WORKSPACE_UNAVAILABLE" },
      { status: 404 }
    );
  }

  try {
    const service = createServiceRoleClient();
    const { error } = await service.from("assistant_feedback").upsert(
      {
        message_id: messageId,
        conversation_id: sessionId,
        workspace_id: workspaceId,
        user_id: user.id,
        rating,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "message_id" }
    );
    if (error) throw error;
  } catch {
    return NextResponse.json(
      { error: "Could not record the feedback", code: "FEEDBACK_UNAVAILABLE" },
      { status: 503 }
    );
  }

  return NextResponse.json({ ok: true, recorded: rating });
}
