import { NextRequest, NextResponse } from "next/server";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import {
  createComposioConnectionLink,
  executeComposioAction,
  executeComposioRemoteBash,
  listComposioConnections,
  listComposioToolkits,
  manageComposioConnections,
  searchComposioTools,
} from "../../../../../../packages/tools/composio";

export async function GET(req: NextRequest) {
  try {
    const supabase = await createServerSupabaseClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const userId = user.id;
    const { searchParams } = new URL(req.url);
    const action = searchParams.get("action") || "toolkits";

    if (action === "toolkits") {
      const category = searchParams.get("category") || undefined;
      const search = searchParams.get("search") || undefined;
      const limit = Number(searchParams.get("limit") || 30);

      const res = await listComposioToolkits({ category, search, limit });
      return NextResponse.json(res);
    }

    if (action === "connections") {
      const toolkitsParam = searchParams.get("toolkits");
      const toolkits = toolkitsParam
        ? toolkitsParam.split(",").map((t) => t.trim())
        : [];
      const accounts = await listComposioConnections(userId, toolkits);
      const connections = accounts.reduce<Record<string, {
        status: string;
        connected_account_id: string;
        alias?: string;
      }>>((all, account) => {
        const current = all[account.toolkit_slug];
        const isActive = account.status.toUpperCase() === "ACTIVE";
        const currentIsActive = current?.status.toUpperCase() === "ACTIVE";
        if (!current || (isActive && !currentIsActive)) {
          all[account.toolkit_slug] = {
            status: account.status,
            connected_account_id: account.id,
            ...(account.alias ? { alias: account.alias } : {}),
          };
        }
        return all;
      }, {});
      return NextResponse.json({ accounts, connections });
    }

    return NextResponse.json({ error: "Unknown action parameter" }, { status: 400 });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const supabase = await createServerSupabaseClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const userId = user.id;
    const body = await req.json().catch(() => ({}));
    const action = body.action;

    if (action === "bash") {
      const { data: member } = await supabase
        .from("workspace_members")
        .select("role")
        .eq("user_id", user.id)
        .in("role", ["admin", "owner"])
        .maybeSingle();
      if (!member) {
        return NextResponse.json(
          { error: "Forbidden: bash requires admin role" },
          { status: 403 }
        );
      }
    }

    if (action === "search_tools") {
      const query = String(body.query || "").trim();
      if (!query) {
        return NextResponse.json({ error: "Query is required" }, { status: 400 });
      }
      const res = await searchComposioTools(query, userId);
      return NextResponse.json(res);
    }

    if (action === "connect") {
      const legacyToolkits = Array.isArray(body.toolkits) ? body.toolkits : [];
      const toolkit = String(body.toolkit || legacyToolkits[0] || "").trim().toLowerCase();
      if (!/^[a-z0-9_]{1,80}$/.test(toolkit)) {
        return NextResponse.json({ error: "A valid toolkit slug is required" }, { status: 400 });
      }
      const res = await createComposioConnectionLink(toolkit, userId);
      return NextResponse.json(res);
    }

    if (action === "execute") {
      const toolSlug = String(body.tool_slug || "").trim();
      if (!toolSlug) {
        return NextResponse.json(
          { error: "tool_slug is required" },
          { status: 400 }
        );
      }
      const args = typeof body.arguments === "object" && body.arguments !== null
        ? body.arguments
        : {};
      const connectedAccountId = body.connected_account_id
        ? String(body.connected_account_id)
        : undefined;

      const res = await executeComposioAction(
        toolSlug,
        args,
        userId,
        connectedAccountId
      );
      return NextResponse.json(res);
    }

    if (action === "bash") {
      const command = String(body.command || "").trim();
      if (!command) {
        return NextResponse.json(
          { error: "command is required" },
          { status: 400 }
        );
      }
      const res = await executeComposioRemoteBash(command, userId);
      return NextResponse.json(res);
    }

    return NextResponse.json(
      { error: "Invalid action in request body" },
      { status: 400 }
    );
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
