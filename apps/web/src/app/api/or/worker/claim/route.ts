import { NextResponse } from "next/server";
import { createServiceRoleClient } from "@/lib/supabase/server";
import { OrError } from "@/lib/or/application/protocol";
import {
  authenticateWorkerRequest,
  signWorkerTicket,
} from "@/lib/or/jobs/tickets";
import {
  buildSolveRequestFromAsyncContext,
  type AsyncJobContext,
} from "@/lib/or/jobs/queue";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    authenticateWorkerRequest(request);
    const admin = createServiceRoleClient();
    const { data, error } = await admin.rpc("or_claim_async_job", {
      p_visibility_seconds: 60,
    });
    if (error) throw new OrError(503, "QUEUE_UNAVAILABLE");
    const claimed = data as {
      status: string;
      job_id?: string;
      run_id?: string;
      attempt?: number;
      fence_generation?: number;
      spec_digest?: string;
    };
    if (claimed.status !== "claimed" || !claimed.job_id || !claimed.run_id) {
      return NextResponse.json({ status: "empty" });
    }
    const { data: rawContext, error: contextError } = await admin.rpc(
      "or_get_async_job_context",
      {
        p_job_id: claimed.job_id,
        p_run_id: claimed.run_id,
      },
    );
    if (contextError || !rawContext) {
      throw new OrError(503, "QUEUE_UNAVAILABLE");
    }
    const ctx = rawContext as AsyncJobContext;
    if (!ctx.policy) {
      throw new OrError(403, "MODEL_NOT_APPROVED");
    }
    const solveRequest = buildSolveRequestFromAsyncContext(ctx);
    const secret = process.env.OR_WORKER_TICKET_SECRET ?? "";
    const issuer = process.env.OR_ENGINE_JWT_ISSUER ?? "ai-os-platform";
    const completion = signWorkerTicket({
      secret,
      issuer,
      audience: "or-worker-complete",
      job_id: claimed.job_id,
      run_id: claimed.run_id,
      attempt: claimed.attempt ?? 1,
      fence_generation: claimed.fence_generation ?? 0,
      spec_digest: claimed.spec_digest ?? ctx.spec_digest,
    });
    return NextResponse.json({
      status: "claimed",
      job_id: claimed.job_id,
      run_id: claimed.run_id,
      attempt: claimed.attempt,
      fence_generation: claimed.fence_generation,
      spec_digest: claimed.spec_digest,
      completion_ticket: completion.token,
      solve_request: solveRequest,
    });
  } catch (error) {
    const status = error instanceof OrError ? error.status : 500;
    const code = error instanceof OrError ? error.code : "INTERNAL_ERROR";
    return NextResponse.json({ error: code }, { status });
  }
}
