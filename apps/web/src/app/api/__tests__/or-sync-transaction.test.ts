// Disposable WASM PostgreSQL. Only the non-OR platform prerequisites are fixtures.
import { PGlite } from "@electric-sql/pglite";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";
import { readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import fc from "fast-check";
import valid from "@ai-os/or-contracts/fixtures/solve-request.valid.json";
import portfolioMipSpec from "@ai-os/or-contracts/fixtures/portfolio-mip.valid.json";
import output from "@ai-os/or-contracts/fixtures/solver-response.valid.json";
import {
  execute,
  type Store,
  type Scope,
  type Solver,
} from "@/lib/or/application/service";

let db: PGlite;
const actor = randomUUID(),
  admin = randomUUID();
let scope: Scope;
const solver: Solver = {
  solve: async (r) => ({ ...output, request_id: r.request_id }),
};
const store: Store = {
  async call(s, operation, data) {
    const { rows } = await db.query<{ result: unknown }>(
      "select public.or_sync_command($1,$2,$3,$4) as result",
      [s.workspace, s.actor, operation, JSON.stringify(data)],
    );
    return rows[0]!.result;
  },
};
const run = (command: unknown, s = scope, engine = solver) =>
  execute(s, command, store, engine);
async function tenant() {
  const workspace = randomUUID();
  await db.query("insert into workspaces values($1,'active')", [workspace]);
  await db.query(
    "insert into workspace_members values($1,$2,'owner'),($1,$3,'admin')",
    [workspace, actor, admin],
  );
  await db.query(
    "insert into or_workspace_fences(workspace_id, monthly_quota_limit) values($1,1)",
    [workspace],
  );
  return { workspace, actor, role: "owner" };
}
beforeAll(async () => {
  db = await PGlite.create({ extensions: { pgcrypto } });
  await db.exec(`
    create role service_role; create role authenticated; create role anon;
    create schema auth; create table auth.users(id uuid primary key);
    create function auth.uid() returns uuid language sql as 'select null::uuid';
    create table workspaces(id uuid primary key, status text not null);
    create table workspace_members(workspace_id uuid, user_id uuid, role text, primary key(workspace_id,user_id));
    create table erasure_requests(id uuid primary key,workspace_id uuid,status text,requested_at timestamptz,
      soft_deleted_at timestamptz,hard_delete_due_at timestamptz, completed_at timestamptz,deleted_tables jsonb,
      requested_by uuid,confirmation_email text,confirmation_recorded_at timestamptz);
    create table erasure_queue(request_id uuid primary key,workspace_id uuid,due_at timestamptz,status text,attempts int);
    create table tenant_data_tables(table_name text primary key,scope_kind text,hop_chain jsonb,primary_key text[],
      created_at_column text,soft_delete_column text,retention_managed boolean,erasure_managed boolean);
  `);
  for (const migration of [
    "20261129120000_or_engine_schema_privacy",
    "20261129130000_or_sync_lifecycle",
    "20261129150000_or_multi_family_and_registry",
  ])
    await db.exec(
      await readFile("../../supabase/migrations/" + migration + ".sql", "utf8"),
    );
  await db.query("insert into auth.users values($1),($2)", [actor, admin]);
}, 60000);
afterAll(async () => {
  await db?.close();
});
afterEach(() => {
  vi.unstubAllEnvs();
});
beforeEach(async () => {
  // Synthetic transaction scenarios exercise enabled solver behavior. Keep
  // feature flags explicit because production and .env.example default off.
  vi.stubEnv("OR_LP_ENABLED", "true");
  vi.stubEnv("OR_MIP_ENABLED", "true");
  vi.stubEnv("OR_WSM_ENABLED", "true");
  await db.exec(
    "truncate or_model_library,or_privacy_controls; insert into or_privacy_controls(singleton_key) values('global')",
  );
  scope = await tenant();
});
async function approveSyntheticPolicies() {
  await db.exec(`update or_privacy_controls set tenant_retention_policy_version='test',tenant_retention_approved_at=now(),
    tenant_retention_months=1,report_retention_months=1,decision_retention_months=1,report_decision_policy_version='test',
    report_decision_approved_at=now(),report_erasure_mode='erase',decision_erasure_mode='erase',
    report_decision_erasure_policy_version='test',report_decision_erasure_approved_at=now(),tombstone_retention_months=1,
    tombstone_policy_version='test',tombstone_approved_at=now()`);
}
async function prepared(id?: string, version = 1) {
  await approveSyntheticPolicies();
  await db.query(
    `insert into or_model_library(model_key,model_version,family,profile_digest,state,max_variables,
      max_constraints,max_deadline_ms,max_magnitude,absolute_tolerance,relative_tolerance,integrality_tolerance,
      tie_tolerance,display_decimals,zero_objective_gap_policy,approved_by,approved_at)
      values('allocation_lp_default','1.0.0','allocation_lp',$1,'approved',500,1000,10000,1e12,
      1e-8,1e-9,1e-7,1e-8,6,'absolute',$2,now()) on conflict (model_key,model_version) do nothing`,
    [valid.model.solver_profile_digest, actor],
  );

  const draft = id ? { id } : await run({ action: "draft" });
  const ref = { draft_id: draft.id, version };
  await run({ action: "complete", ...ref, spec: valid.problem_spec });
  const selected = await run({
    action: "select",
    ...ref,
    model_key: "allocation_lp_default",
  });
  const digest = (selected.confirmation as { digest: string }).digest;
  await run({ action: "confirm", ...ref, digest });
  return { action: "solve", ...ref, digest, idempotency_key: randomUUID() };
}
describe("local OR transactions with synthetic tenants", () => {
  it("gates the first draft, model registry and server-only RPC", async () => {
    await expect(run({ action: "draft" })).rejects.toMatchObject({
      code: "PRIVACY_POLICY_PENDING",
    });
    await approveSyntheticPolicies();
    await expect(run({ action: "draft" })).rejects.toMatchObject({
      code: "MODEL_NOT_APPROVED",
    });
    const grants = await db.query<{ ok: boolean }>(
      "select has_function_privilege('authenticated','or_sync_command(uuid,uuid,text,jsonb)','execute') as ok",
    );
    expect(grants.rows[0]!.ok).toBe(false);
  });
  it("returns the exact report on original and alternate keys and binds each alias to its payload", async () => {
    const cmd = await prepared(),
      send = vi.fn(solver.solve),
      engine = { solve: send };
    const first = await run(cmd, scope, engine);
    const alias = { ...cmd, idempotency_key: randomUUID() };
    expect(await run(cmd, scope, engine)).toEqual(first);
    expect(await run(alias, scope, engine)).toEqual(first);
    expect(send).toHaveBeenCalledOnce();
    const chosen = await run({
      action: "decision",
      run_id: first.run_id,
      report_digest: first.report_digest,
      decision: "accepted",
    });
    expect(chosen.decision).toBe("accepted");
    await run({ action: "revise", draft_id: cmd.draft_id, version: 1 });
    await expect(run({ ...cmd, version: 2 })).rejects.toMatchObject({
      status: 409,
    });
    const next = await prepared(String(cmd.draft_id), 2);
    await expect(
      run({ ...next, idempotency_key: alias.idempotency_key }),
    ).rejects.toMatchObject({ status: 409 });
    expect(await run(cmd)).toEqual(first);
  });
  it("admits only one of two distinct in-flight solves for the last quota slot", async () => {
    const a = await prepared();
    const d = await run({ action: "draft" });
    await run({
      action: "complete",
      draft_id: d.id,
      version: 1,
      spec: { ...valid.problem_spec, problem_id: "distinct" },
    });
    const ref = { draft_id: d.id, version: 1 };
    const selected = await run({
      action: "select",
      ...ref,
      model_key: "allocation_lp_default",
    });
    const digest = (selected.confirmation as { digest: string }).digest;
    await run({ action: "confirm", ...ref, digest });
    const b = {
      action: "solve",
      ...ref,
      digest,
      idempotency_key: randomUUID(),
    };
    const spy = { solve: vi.fn(solver.solve) };
    const results = await Promise.allSettled([
      run(a, scope, spy),
      run(b, scope, spy),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(results.find((r) => r.status === "rejected")).toMatchObject({
      reason: { status: 429 },
    });
    expect(spy.solve).toHaveBeenCalledOnce();
  });
  it.each(["cancel", "erase", "revoke"])(
    "rejects late results after %s",
    async (action) => {
      const cmd = await prepared();
      let started!: () => void, release!: () => void;
      const entered = new Promise<void>((r) => {
        started = r;
      });
      const gate = new Promise<void>((r) => {
        release = r;
      });
      const pending = run(cmd, scope, {
        solve: async (r) => {
          started();
          await gate;
          return solver.solve(r);
        },
      });
      await entered;
      const cached = await run({ ...cmd, idempotency_key: randomUUID() });
      expect(cached.report).toBeNull();
      if (action === "cancel") {
        await db.exec(
          "update or_model_library set state='retired', retired_at=now()",
        );
        await run({ action: "cancel", run_id: cached.run_id });
      }
      if (action === "erase")
        await db.query(
          "select or_begin_erasure($1,$2,$3,now(),now(),now()+interval '30 days',null)",
          [scope.workspace, actor, randomUUID()],
        );
      if (action === "revoke")
        await db.query(
          "delete from workspace_members where workspace_id=$1 and user_id=$2",
          [scope.workspace, actor],
        );
      release();
      await expect(pending).rejects.toMatchObject({
        status: action === "revoke" ? 403 : 409,
      });
      expect(
        (
          await db.query("select id from or_reports where workspace_id=$1", [
            scope.workspace,
          ])
        ).rows,
      ).toEqual([]);
    },
  );
  it("retains replay, reads and decisions after retirement while closing new admission", async () => {
    const cmd = await prepared(),
      first = await run(cmd);
    const different = await run({ action: "draft" });
    const ref = { draft_id: different.id, version: 1 };
    await run({
      action: "complete",
      ...ref,
      spec: { ...valid.problem_spec, problem_id: "later" },
    });
    const selected = await run({
      action: "select",
      ...ref,
      model_key: "allocation_lp_default",
    });
    const digest = (selected.confirmation as { digest: string }).digest;
    await run({ action: "confirm", ...ref, digest });
    await db.exec(
      "update or_model_library set state='retired', retired_at=now()",
    );
    expect(await run({ action: "run", run_id: first.run_id })).toEqual(first);
    expect(await run({ ...cmd, idempotency_key: randomUUID() })).toEqual(first);
    expect((await run({ action: "read", draft_id: cmd.draft_id })).state).toBe(
      "confirmed",
    );
    expect(
      (
        await run({
          action: "decision",
          run_id: first.run_id,
          decision: "accepted",
          report_digest: first.report_digest,
        })
      ).decision,
    ).toBe("accepted");
    await expect(
      run({ action: "solve", ...ref, digest, idempotency_key: randomUUID() }),
    ).rejects.toMatchObject({ code: "MODEL_NOT_APPROVED" });
  });
  it("requires an owner or admin to reopen an already confirmed version", async () => {
    const cmd = await prepared();
    await db.query(
      "update workspace_members set role='member' where workspace_id=$1 and user_id=$2",
      [scope.workspace, admin],
    );
    await expect(
      run(
        { action: "revise", draft_id: cmd.draft_id, version: 1 },
        { ...scope, actor: admin, role: "member" },
      ),
    ).rejects.toMatchObject({ status: 403 });
    expect(
      (await run({ action: "read", draft_id: cmd.draft_id })).version,
    ).toBe(1);
  });
  it("isolates row IDs even for an actor owning both workspaces", async () => {
    const cmd = await prepared();
    const result = await run(cmd);
    await fc.assert(
      fc.asyncProperty(
        fc.constantFrom("run", "cancel", "decision", "read", "confirm"),
        async (action) => {
          const foreign = await tenant();
          const input =
            action === "read"
              ? { action, draft_id: cmd.draft_id }
              : action === "confirm"
                ? {
                    action,
                    draft_id: cmd.draft_id,
                    version: 1,
                    digest: cmd.digest,
                  }
                : action === "decision"
                  ? {
                      action,
                      run_id: result.run_id,
                      decision: "accepted",
                      report_digest: result.report_digest,
                    }
                  : { action, run_id: result.run_id };
          await expect(run(input, foreign)).rejects.toMatchObject({
            status: 404,
          });
        },
      ),
      { numRuns: 16 },
    );
  });
  it("gates portfolio_mip model selection until portfolio_mip_default is active in or_model_library", async () => {
    await approveSyntheticPolicies();
    await db.query(
      `insert into or_model_library(model_key,model_version,family,profile_digest,state,max_variables,
        max_constraints,max_deadline_ms,max_magnitude,absolute_tolerance,relative_tolerance,integrality_tolerance,
        tie_tolerance,display_decimals,zero_objective_gap_policy,approved_by,approved_at)
        values('allocation_lp_default','1.0.0','allocation_lp',$1,'approved',500,1000,10000,1e12,
        1e-8,1e-9,1e-7,1e-8,6,'absolute',$2,now()) on conflict (model_key,model_version) do nothing`,
      [valid.model.solver_profile_digest, actor],
    );

    const draft = await run({ action: "draft" });
    const ref = { draft_id: draft.id, version: 1 };
    await run({ action: "complete", ...ref, spec: portfolioMipSpec });

    await expect(
      run({ action: "select", ...ref, model_key: "portfolio_mip_default" }),
    ).rejects.toMatchObject({ code: "MODEL_NOT_APPROVED" });

    await db.query(
      `insert into or_model_library(model_key,model_version,family,profile_digest,state,max_variables,
        max_constraints,max_deadline_ms,max_magnitude,absolute_tolerance,relative_tolerance,integrality_tolerance,
        tie_tolerance,display_decimals,zero_objective_gap_policy,approved_by,approved_at)
        values('portfolio_mip_default','1.0.0','portfolio_mip',$1,'approved',500,1000,10000,1e12,
        1e-8,1e-9,1e-7,1e-8,6,'absolute',$2,now()) on conflict (model_key,model_version) do nothing`,
      [valid.model.solver_profile_digest, actor],
    );
    await db.query(
      `update or_model_library set state = 'active' where model_key = 'portfolio_mip_default' and model_version = '1.0.0'`,
    );

    const selected = await run({
      action: "select",
      ...ref,
      model_key: "portfolio_mip_default",
    });
    expect((selected.confirmation as { digest: string }).digest).toMatch(
      /^sha256:/,
    );
  });
});
