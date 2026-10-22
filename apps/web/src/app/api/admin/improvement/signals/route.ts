// ─────────────────────────────────────────────────────────────────────────────
// GET /api/admin/improvement/signals → the raw improvement signals as a JSON
// download (Req 6.6: the owner dashboard offers a JSON download of the signal
// data). The platform tier reads with the service-role client, the workspace
// tier reads through the user client so RLS keeps the admin inside their own
// workspaces. Errors use the admin-only envelope { error, code } via
// toEnvelope().
// ─────────────────────────────────────────────────────────────────────────────
import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { requireAdminFromSupabase, toEnvelope } from "@/lib/admin";
import { createQueryDeps } from "@/lib/admin-queries/shared";
import { queryImprovementSignals } from "@/lib/admin-queries/improvement";

const FILENAME = "admin-improvement-signals.json";

export async function GET(request: NextRequest) {
  let admin;
  try {
    admin = await requireAdminFromSupabase();
  } catch (err: unknown) {
    const envelope = toEnvelope(err);
    return NextResponse.json(envelope.body, { status: envelope.status });
  }

  try {
    const params = new URL(request.url).searchParams;
    const rawDays = Number.parseInt(params.get("days") ?? "30", 10);
    const rawLimit = Number.parseInt(params.get("limit") ?? "1000", 10);
    const deps = await createQueryDeps(admin);
    const signals = await queryImprovementSignals(deps, rawDays, rawLimit);
    return new NextResponse(
      JSON.stringify({ generatedAt: new Date().toISOString(), signals }, null, 2),
      {
        status: 200,
        headers: {
          "content-type": "application/json; charset=utf-8",
          "content-disposition": `attachment; filename=${FILENAME}`,
        },
      },
    );
  } catch (err: unknown) {
    const envelope = toEnvelope(err);
    return NextResponse.json(envelope.body, { status: envelope.status });
  }
}
