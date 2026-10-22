import { NextRequest, NextResponse } from "next/server";

import { PUBLIC_API_SCOPES } from "@/lib/integration/public-api";

import { handlePublicApiRequest } from "../../_public-api";

export const dynamic = "force-dynamic";

/**
 * GET /api/public/tasks/[taskId] - fetches the result of a task (Req 4.3).
 *
 * The session id may be passed as a query parameter; when it does not match
 * the task id the request is rejected so one session cannot read another.
 */
export async function GET(
  request: NextRequest,
  context: { params: Promise<{ taskId: string }> }
): Promise<NextResponse> {
  const { taskId } = await context.params;
  const sessionId = request.nextUrl?.searchParams?.get("sessionId") ?? "";

  return handlePublicApiRequest(request, PUBLIC_API_SCOPES.sessionsRead, async ({ client, service }) => {
    const result = await service.getTaskResult(
      client.workspaceId,
      sessionId,
      taskId
    );
    if (!result) {
      return { status: 404, body: { error: "Task not found" } };
    }
    return { status: 200, body: result };
  });
}
