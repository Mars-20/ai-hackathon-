import { NextResponse } from "next/server";
import { canonicalDigest } from "@ai-os/or-contracts";
import {
  verifySolveResult,
  type VerificationResult,
} from "@ai-os/or-engine-core";
import { createServiceRoleClient } from "@/lib/supabase/server";
import { OrError } from "@/lib/or/application/protocol";
import {
  authenticateWorkerRequest,
  verifyWorkerTicket,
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
    const body = (await request.json()) as {
      completion_ticket?: string;
      result?: unknown;
    };
    if (!body?.completion_ticket) {
      throw new OrError(400, "MISSING_COMPLETION_TICKET");
    }
    if (body.result === undefined || body.result === null) {
      throw new OrError(400, "MISSING_SOLVER_RESULT");
    }
    const secret = process.env.OR_WORKER_TICKET_SECRET ?? "";
    const issuer = process.env.OR_ENGINE_JWT_ISSUER ?? "ai-os-platform";
    const claims = verifyWorkerTicket(body.completion_ticket, {
      secret,
      issuer,
      audience: "or-worker-complete",
    });

    const admin = createServiceRoleClient();
    const { data: rawContext, error: contextError } = await admin.rpc(
      "or_get_async_job_context",
      {
        p_job_id: claims.job_id,
        p_run_id: claims.run_id,
      },
    );
    if (contextError || !rawContext) {
      throw new OrError(409, "TICKET_STALE");
    }
    const ctx = rawContext as AsyncJobContext;
    if (!ctx.policy) {
      throw new OrError(403, "MODEL_NOT_APPROVED");
    }

    const { data: consumed, error } = await admin.rpc(
      "or_consume_worker_ticket",
      {
        p_jti: claims.jti,
        p_audience: claims.aud,
        p_job_id: claims.job_id,
        p_run_id: claims.run_id,
        p_attempt: claims.attempt,
        p_fence_generation: claims.fence_generation,
        p_expires_at: new Date(claims.exp * 1000).toISOString(),
      },
    );
    if (error) throw new OrError(503, "QUEUE_UNAVAILABLE");
    const status = (consumed as { status?: string } | null)?.status;
    if (status !== "ok") {
      throw new OrError(409, `TICKET_${(status ?? "REJECTED").toUpperCase()}`);
    }

    const solveRequest = buildSolveRequestFromAsyncContext(ctx);
    let report: VerificationResult | null = null;
    let finalStatus: string;
    let storedResponse: unknown = body.result;
    let verificationFailed = false;
    try {
      report = verifySolveResult(solveRequest, body.result, ctx.policy);
      finalStatus =
        report.kind === "verified"
          ? report.solution.solverStatus
          : report.solverStatus;
    } catch {
      verificationFailed = true;
      finalStatus = "VERIFICATION_FAILED";
      storedResponse = { error: "VERIFICATION_FAILED" };
    }

    const responseDigest = canonicalDigest(storedResponse);
    const reportDigest = report ? canonicalDigest(report) : null;
    const { data: finalized, error: finalizeError } = await admin.rpc(
      "or_finalize_async_job",
      {
        p_workspace_id: ctx.workspace_id,
        p_run_id: claims.run_id,
        p_fence_generation: ctx.fence_generation,
        p_attempt_id: ctx.attempt_id,
        p_input_digest: ctx.input_digest,
        p_status: finalStatus,
        p_response_digest: responseDigest,
        p_response: storedResponse,
        p_report_digest: reportDigest,
        p_report: report,
      },
    );
    if (finalizeError || finalized !== true) {
      throw new OrError(409, "STALE_RUN");
    }
    if (verificationFailed) {
      throw new OrError(422, "VERIFICATION_FAILED");
    }

    return NextResponse.json({
      status: "completed",
      solver_status: finalStatus,
      job_id: claims.job_id,
      run_id: claims.run_id,
      report_digest: reportDigest,
    });
  } catch (error) {
    const status = error instanceof OrError ? error.status : 500;
    const code = error instanceof OrError ? error.code : "INTERNAL_ERROR";
    return NextResponse.json({ error: code }, { status });
  }
}
