import { NextRequest, NextResponse } from "next/server";

import { PUBLIC_API_SCOPES, PublicApiError } from "@/lib/integration/public-api";

import { handlePublicApiRequest } from "../_public-api";

export const dynamic = "force-dynamic";

/** POST /api/public/sessions - creates a session (Req 4.3). */
export async function POST(request: NextRequest): Promise<NextResponse> {
  return handlePublicApiRequest(request, PUBLIC_API_SCOPES.sessionsCreate, async ({ client, service, body }) => {
    const ownerUserId = client.ownerUserId;
    if (!ownerUserId) {
      return {
        status: 403,
        body: { error: "The credential is not bound to a workspace member" },
      };
    }
    try {
      const session = await service.createSession(client.workspaceId, ownerUserId, {
        title: String(body.title ?? ""),
        description:
          typeof body.description === "string" ? body.description : undefined,
        steps: Array.isArray(body.steps) ? body.steps : undefined,
        startupId:
          typeof body.startupId === "string" ? body.startupId : undefined,
        conversationId:
          typeof body.conversationId === "string"
            ? body.conversationId
            : undefined,
      });
      return { status: 201, body: session };
    } catch (error) {
      if (error instanceof PublicApiError) {
        return { status: error.status, body: { error: error.message } };
      }
      const message = error instanceof Error ? error.message : "Invalid request";
      console.error("[public/sessions] session creation failed", {
        error: message,
      });
      return { status: 500, body: { error: "Internal error" } };
    }
  });
}
