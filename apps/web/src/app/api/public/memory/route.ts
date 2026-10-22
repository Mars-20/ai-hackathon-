import { NextRequest, NextResponse } from "next/server";

import { PUBLIC_API_SCOPES, PublicApiError } from "@/lib/integration/public-api";

import { handlePublicApiRequest } from "../_public-api";

export const dynamic = "force-dynamic";

/** GET /api/public/memory - lists the permanent memory (Req 4.3). */
export async function GET(request: NextRequest): Promise<NextResponse> {
  return handlePublicApiRequest(request, PUBLIC_API_SCOPES.memoryRead, async ({ client, service }) => {
    const raw = request.nextUrl?.searchParams?.get("limit");
    const requested = raw === null ? Number.NaN : Number(raw);
    // The limit reaches `.limit()` on the memory table, so it is clamped here:
    // an unbounded request would pull the whole tenant table into the process.
    const limit = Number.isFinite(requested)
      ? Math.min(Math.max(Math.trunc(requested), 1), 100)
      : undefined;
    const memory = await service.manageMemory(client.workspaceId, {
      kind: "list",
      limit,
    });
    return { status: 200, body: { memory } };
  });
}

/** POST /api/public/memory - stores a new memory point (Req 4.3). */
export async function POST(request: NextRequest): Promise<NextResponse> {
  return handlePublicApiRequest(request, PUBLIC_API_SCOPES.memoryWrite, async ({ client, service, body }) => {
    try {
      const memory = await service.manageMemory(client.workspaceId, {
        kind: "add",
        content: String(body.content ?? ""),
        type: typeof body.type === "string" ? body.type : undefined,
        tags: Array.isArray(body.tags) ? (body.tags as string[]) : undefined,
      });
      return { status: 201, body: { memory } };
    } catch (error) {
      if (error instanceof PublicApiError) {
        return { status: error.status, body: { error: error.message } };
      }
      const message = error instanceof Error ? error.message : "Invalid request";
      console.error("[public/memory] memory write failed", {
        error: message,
      });
      return { status: 500, body: { error: "Internal error" } };
    }
  });
}
