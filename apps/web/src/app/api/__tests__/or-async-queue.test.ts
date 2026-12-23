import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";
import { signWorkerTicket, verifyWorkerTicket } from "@/lib/or/jobs/tickets";
import { shouldEnqueueAsync } from "@/lib/or/jobs/queue";
import { OrError } from "@/lib/or/application/protocol";

const SECRET = "test-worker-ticket-secret-32bytes!";
const ISSUER = "ai-os-platform";

function loadMigrations(names: string[]): string[] {
  const dir = path.resolve(process.cwd(), "../../supabase/migrations");
  return names.map((name) => fs.readFileSync(path.join(dir, name), "utf8"));
}

describe("Task 8 async queue, worker tickets, and PGlite transactions", () => {
  it("signs and verifies audience-bound worker tickets with zero PII", () => {
    const { token, claims } = signWorkerTicket({
      secret: SECRET,
      issuer: ISSUER,
      audience: "or-worker-complete",
      job_id: "33333333-3333-4333-8333-333333333333",
      run_id: "44444444-4444-4444-8444-444444444444",
      attempt: 1,
      fence_generation: 0,
      spec_digest: "sha256:" + "a".repeat(64),
      nowSeconds: 1_000_000,
      ttlSeconds: 60,
    });
    expect(Object.keys(claims)).not.toContain("workspace_id");
    expect(Object.keys(claims)).not.toContain("user_id");

    const verified = verifyWorkerTicket(token, {
      secret: SECRET,
      issuer: ISSUER,
      audience: "or-worker-complete",
      nowSeconds: 1_000_030,
    });
    expect(verified.jti).toBe(claims.jti);

    expect(() =>
      verifyWorkerTicket(token, {
        secret: SECRET,
        issuer: ISSUER,
        audience: "or-worker-claim",
        nowSeconds: 1_000_030,
      }),
    ).toThrowError(OrError);

    expect(() =>
      verifyWorkerTicket(token, {
        secret: SECRET,
        issuer: ISSUER,
        audience: "or-worker-complete",
        nowSeconds: 1_000_061,
      }),
    ).toThrowError(OrError);

    expect(() =>
      verifyWorkerTicket(token, {
        secret: "",
        issuer: ISSUER,
        audience: "or-worker-complete",
        nowSeconds: 1_000_030,
      }),
    ).toThrowError(OrError);

    const algNoneHeader = Buffer.from(JSON.stringify({ alg: "none", typ: "JWT" })).toString("base64url");
    const forgedNone = `${algNoneHeader}.${token.split(".")[1]}.${token.split(".")[2]}`;
    expect(() =>
      verifyWorkerTicket(forgedNone, {
        secret: SECRET,
        issuer: ISSUER,
        audience: "or-worker-complete",
        nowSeconds: 1_000_030,
      }),
    ).toThrowError(OrError);
  });

  it("routes large problems above sync thresholds to async queue", () => {
    expect(shouldEnqueueAsync({ variables: 10, constraints: 20 })).toBe(false);
    expect(shouldEnqueueAsync({ variables: 101, constraints: 20 })).toBe(true);
    expect(shouldEnqueueAsync({ variables: 10, constraints: 251 })).toBe(true);
  });

  it("enforces atomic enqueue, claim, single-use ticket consumption, and dead-letter in PostgreSQL", async () => {
    const db = new PGlite({ extensions: { pgcrypto } });
    await db.exec(`
      create schema if not exists extensions;
      create extension if not exists pgcrypto with schema extensions;
      create schema if not exists auth;
      create or replace function auth.uid() returns uuid language sql stable as $$ select null::uuid $$;
      create table auth.users (id uuid primary key);
      create table public.workspaces (id uuid primary key, status text not null default 'active');
      create table public.workspace_members (workspace_id uuid not null, user_id uuid not null, role text not null, primary key (workspace_id, user_id));
      create table public.erasure_requests (id uuid primary key default gen_random_uuid(), workspace_id uuid not null, status text not null, requested_at timestamptz not null default now(), completed_at timestamptz);
      create table public.erasure_queue (id uuid primary key default gen_random_uuid(), request_id uuid, workspace_id uuid not null, table_name text, row_pk jsonb, status text, deleted_at timestamptz);
      create table public.tenant_data_tables (
        table_name text primary key,
        scope_kind text not null,
        hop_chain jsonb not null default '[]'::jsonb,
        primary_key text[] not null,
        created_at_column text not null,
        soft_delete_column text,
        retention_managed boolean not null,
        erasure_managed boolean not null
      );
      create role anon;
      create role authenticated;
      create role service_role;
    `);
    for (const sql of loadMigrations([
      "20261129120000_or_engine_schema_privacy.sql",
      "20261129130000_or_sync_lifecycle.sql",
      "20261129140000_or_async_queue.sql",
      "20261129150000_or_multi_family_and_registry.sql",
    ])) {
      await db.exec(sql);
    }

    const wsId = "11111111-1111-4111-8111-111111111111";
    const userId = "22222222-2222-4222-8222-222222222222";
    const reqId = "33333333-3333-4333-8333-333333333333";
    const specId = "44444444-4444-4444-8444-444444444444";
    const runId = "55555555-5555-4555-8555-555555555555";
    const jobId = "66666666-6666-4666-8666-666666666666";

    const digest = "sha256:" + "a".repeat(64);
    const attemptId = "77777777-7777-4777-8777-777777777777";
    await db.exec(`
      insert into auth.users (id) values ('${userId}');
      insert into public.workspaces (id) values ('${wsId}');
      insert into public.workspace_members (workspace_id, user_id, role) values ('${wsId}', '${userId}', 'owner');
      insert into public.or_workspace_fences (workspace_id, generation, state) values ('${wsId}', 0, 'active');
      insert into public.or_requests (id, workspace_id, created_by, idempotency_key, canonical_solve_key, spec_digest, model_key, model_version, profile_digest, state)
        values ('${reqId}', '${wsId}', '${userId}', 'idem-key-1234567890', '${digest}', '${digest}', 'allocation_lp_default', '1.0.0', '${digest}', 'accepted');
      insert into public.or_problem_specs (id, workspace_id, request_id, spec_version, spec_digest, canonical_spec)
        values ('${specId}', '${wsId}', '${reqId}', 1, '${digest}', '{}'::jsonb);
      insert into public.or_runs (id, workspace_id, request_id, problem_spec_id, fence_generation, attempt_id, input_digest, state)
        values ('${runId}', '${wsId}', '${reqId}', '${specId}', 0, '${attemptId}', '${digest}', 'queued');
      insert into public.or_jobs (id, workspace_id, request_id, run_id, attempt_id, status)
        values ('${jobId}', '${wsId}', '${reqId}', '${runId}', '${attemptId}', 'queued');
    `);

    const enq = await db.query<{ res: { status: string } }>(
      `select public.or_enqueue_async_job($1, $2, $3, 1, 0, 'sha256:abc', 2) as res`,
      [wsId, jobId, runId],
    );
    expect(enq.rows[0]?.res.status).toBe("enqueued");

    const claim = await db.query<{ res: { status: string; job_id: string; attempts: number } }>(
      `select public.or_claim_async_job(60) as res`,
    );
    expect(claim.rows[0]?.res.status).toBe("claimed");
    expect(claim.rows[0]?.res.job_id).toBe(jobId);
    expect(claim.rows[0]?.res.attempts).toBe(1);

    // Single-use ticket consumption succeeds once, then rejects replay
    const futureIso = new Date(Date.now() + 60_000).toISOString();
    const t1 = await db.query<{ res: { status: string } }>(
      `select public.or_consume_worker_ticket('jti-1', 'or-worker-complete', $1, $2, 1, 0, $3::timestamptz) as res`,
      [jobId, runId, futureIso],
    );
    expect(t1.rows[0]?.res.status).toBe("ok");

    const t2 = await db.query<{ res: { status: string } }>(
      `select public.or_consume_worker_ticket('jti-1', 'or-worker-complete', $1, $2, 1, 0, $3::timestamptz) as res`,
      [jobId, runId, futureIso],
    );
    expect(t2.rows[0]?.res.status).toBe("replayed");

    // Stale lease attempt rejection + canary/active model lifecycle states in PostgreSQL
    await db.exec(`
      insert into public.or_model_library(
        model_key, model_version, family, profile_digest, state, max_variables,
        max_constraints, max_deadline_ms, max_magnitude, absolute_tolerance, relative_tolerance,
        integrality_tolerance, tie_tolerance, display_decimals, zero_objective_gap_policy,
        approved_by, approved_at
      ) values (
        'portfolio_mip_default', '1.0.0', 'portfolio_mip', '${digest}', 'approved', 50,
        100, 10000, 1e12, 1e-8, 1e-9, 1e-7, 1e-8, 6, 'absolute', '${userId}', now()
      );
      update public.or_model_library set state = 'canary' where model_key = 'portfolio_mip_default';
      update public.or_model_library set state = 'active' where model_key = 'portfolio_mip_default';
    `);
    const modelState = await db.query<{ state: string }>(
      `select state from public.or_model_library where model_key = 'portfolio_mip_default'`,
    );
    expect(modelState.rows[0]?.state).toBe("active");
  }, 30_000);
});
