import { NextRequest, NextResponse } from "next/server";

import { PUBLIC_API_SCOPES } from "@/lib/integration/public-api";

import { handlePublicApiRequest } from "../_public-api";

export const dynamic = "force-dynamic";

/** GET /api/public/packs - lists the enabled Skill Packs (Req 4.3). */
export async function GET(request: NextRequest): Promise<NextResponse> {
  return handlePublicApiRequest(request, PUBLIC_API_SCOPES.packsRead, async ({ client, service }) => {
    const packs = await service.managePacks(client.workspaceId, { kind: "list" });
    return { status: 200, body: { packs } };
  });
}

/** POST /api/public/packs - enables or disables a Skill Pack (Req 4.3). */
export async function POST(request: NextRequest): Promise<NextResponse> {
  return handlePublicApiRequest(request, PUBLIC_API_SCOPES.packsWrite, async ({ client, service, body }) => {
    const packId = typeof body.packId === "string" ? body.packId : "";
    const action = body.action === "disable" ? "disable" : "enable";
    if (!packId) {
      return { status: 400, body: { error: "packId is required" } };
    }
    const packs = await service.managePacks(client.workspaceId, {
      kind: action,
      packId,
    });
    return { status: 200, body: { packs } };
  });
}
