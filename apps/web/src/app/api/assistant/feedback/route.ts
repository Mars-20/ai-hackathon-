// POST /api/assistant/feedback — the rating of an answer (Req 6.1, 6.3).
//
// A 👎 becomes a negative signal in the Self-Improvement Pipeline; a 👍
// becomes a positive one. Only the metadata travels: the answer itself is
// never part of the signal, so the route cannot become a side channel for
// the content of a chat.
import { NextRequest, NextResponse } from "next/server";

import { resolveEffectiveWorkspaceId } from "@/lib/agent-workspace";
import {
  createImprovementRecorder,
  createNegativeFeedbackRecorder,
  createServerSelfImprovementPipeline,
} from "@/lib/improvement/improvement-server";
import { createServerSupabaseClient, createServiceRoleClient } from "@/lib/supabase/server";
import { assistantFeedbackSchema } from "@/lib/validation";

const DEFAULT_PACK_ID = "validation-copilot";
const DEFAULT_TOOL_NAME = "assistant_chat";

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
  const { sessionId, messageId, rating, toolName, packId } = parsed.data;

  // The rating must belong to the caller. The conversation is read with the
  // user-scoped client, so row level security hides someone else's session.
  const { data: conversation } = await supabase
    .from("assistant_conversations")
    .select("id")
    .eq("id", sessionId)
    .maybeSingle();
  if (!conversation) {
    return NextResponse.json(
      { error: "Unknown session", code: "UNKNOWN_SESSION" },
      { status: 404 }
    );
  }

  // The rated answer has to belong to that conversation: a rating of someone
  // else's message would poison the improvement signal of this workspace.
  if (messageId) {
    const { data: message } = await supabase
      .from("assistant_messages")
      .select("id")
      .eq("id", messageId)
      .eq("conversation_id", sessionId)
      .maybeSingle();
    if (!message) {
      return NextResponse.json(
        { error: "Unknown message", code: "UNKNOWN_MESSAGE" },
        { status: 404 }
      );
    }
  }

  const workspaceId = await resolveEffectiveWorkspaceId(
    supabase,
    user.id,
    ""
  ).catch(() => null);
  if (!workspaceId) {
    return NextResponse.json(
      { error: "No workspace", code: "NO_WORKSPACE" },
      { status: 409 }
    );
  }

  try {
    const pipeline = createServerSelfImprovementPipeline(
      createServiceRoleClient()
    );
    const resolvedPackId = packId ?? DEFAULT_PACK_ID;
    const resolvedToolName = toolName ?? DEFAULT_TOOL_NAME;

    if (rating === "negative") {
      const record = createNegativeFeedbackRecorder(pipeline);
      await record(sessionId, {
        workspaceId,
        packId: resolvedPackId,
        toolName: resolvedToolName,
        messageId: messageId ?? null,
        verifierAccepted: false,
      });
    } else {
      const record = createImprovementRecorder(pipeline);
      await record({
        workspaceId,
        packId: resolvedPackId,
        toolName: resolvedToolName,
        sessionId,
        messageId,
        outcome: "success",
        userRating: "positive",
        verifierAccepted: true,
        latencyMs: 0,
        costUsd: 0,
        createdAt: new Date(),
      });
    }
  } catch {
    return NextResponse.json(
      { error: "Could not record the feedback", code: "FEEDBACK_UNAVAILABLE" },
      { status: 503 }
    );
  }

  return NextResponse.json({ ok: true, recorded: rating });
}
