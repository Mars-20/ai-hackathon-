import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import fc from "fast-check";
import requestFixture from "@ai-os/or-contracts/fixtures/solve-request.valid.json";
import responseFixture from "@ai-os/or-contracts/fixtures/solver-response.valid.json";
import { randomUUID } from "node:crypto";
import { createHandler, allowed } from "@/lib/or/application/http";
import { execute, type Store, type Scope } from "@/lib/or/application/service";
import { PythonAdapter } from "@/lib/or/adapter/python";
vi.mock("server-only", () => ({}));

afterEach(() => {
  vi.unstubAllEnvs();
});
beforeEach(() => {
  vi.stubEnv("OR_LP_ENABLED", "true");
  vi.stubEnv("OR_MIP_ENABLED", "true");
  vi.stubEnv("OR_WSM_ENABLED", "true");
});

const profile = {
  family: "allocation_lp",
  modelKey: "allocation_lp_default",
  modelVersion: "1.0.0",
  solverProfileDigest: requestFixture.model.solver_profile_digest,
  absoluteTolerance: 1e-8,
  relativeTolerance: 1e-9,
  integralityTolerance: 1e-7,
  tieTolerance: 1e-8,
  displayDecimals: 6,
  maxMagnitude: 1e12,
  zeroObjectiveGapPolicy: "absolute",
  maxVariables: 500,
  maxConstraints: 1000,
  deadlineMs: 10000,
};
const workspace = randomUUID(),
  actor = randomUUID(),
  draft = randomUUID(),
  run = randomUUID();
const scope: Scope = { workspace, actor, role: "owner" };
const selected = {
  id: draft,
  version: 1,
  state: "selected",
  spec: requestFixture.problem_spec,
  spec_digest: requestFixture.spec_digest,
  model: requestFixture.model,
  confirmation: null,
  confirmed_by: null,
};
const confirmed = {
  ...selected,
  state: "confirmed",
  confirmation: requestFixture.confirmation,
  confirmed_by: actor,
};
const base = {
  draft_id: draft,
  version: 1,
  digest: requestFixture.confirmation.digest,
};
const solve = {
  action: "solve",
  ...base,
  idempotency_key: "unique-solve-key-01",
};
const result = {
  run_id: run,
  state: "completed",
  status: "OPTIMAL",
  report: { kind: "verified" },
};
function harness(override: Partial<Record<string, unknown>> = {}) {
  const replies: Record<string, unknown> = {
    load: confirmed,
    model: profile,
    admit: { status: "accepted", run_id: run, generation: 0 },
    finish: result,
    ...override,
  };
  const call = vi.fn<Store["call"]>(async (_s, action) => replies[action]);
  const solver = {
    solve: vi.fn(async (r: { request_id: string }) => ({
      ...responseFixture,
      request_id: r.request_id,
    })),
  };
  return {
    call,
    solver,
    run: (command: unknown = solve) =>
      execute(scope, command, { call }, solver),
  };
}

describe("OR authorization", () => {
  it.each(["owner", "admin", "manager", "member", "viewer", "unknown"])(
    "checks every action for %s",
    (role) => {
      for (const action of [
        "draft",
        "revise",
        "complete",
        "select",
        "confirm",
        "solve",
        "cancel",
        "decision",
        "run",
        "read",
      ]) {
        const admin = role === "owner" || role === "admin",
          contributor = role === "member" || role === "manager";
        const read = ["read", "run"].includes(action);
        expect(allowed(role, action)).toBe(
          admin ||
            (contributor &&
              (read ||
                ["draft", "complete", "revise", "select"].includes(action))) ||
            (role === "viewer" && read),
        );
      }
    },
  );
  it("requires the cookie session, explicit path and membership before executing", async () => {
    const work = vi.fn(),
      session = vi.fn().mockResolvedValue(null);
    const handle = createHandler(session, work);
    const req = () =>
      new Request("https://app.invalid", {
        method: "POST",
        body: JSON.stringify({ action: "draft" }),
      });
    expect((await handle(req(), workspace)).status).toBe(401);
    expect((await handle(req(), "")).status).toBe(400);
    session.mockResolvedValue({ actor, role: null });
    expect((await handle(req(), workspace)).status).toBe(403);
    expect(work).not.toHaveBeenCalled();
  });
  it("scopes commands to the URL workspace and rejects client identity overrides", async () => {
    await fc.assert(
      fc.asyncProperty(fc.uuid(), fc.uuid(), async (home, foreign) => {
        fc.pre(home !== foreign);
        const work = vi.fn(async () => result);
        const handle = createHandler(
          async (id) => ({ actor, role: id === home ? "owner" : null }),
          work,
        );
        const req = (body: unknown) =>
          new Request("https://app.invalid", {
            method: "POST",
            body: JSON.stringify(body),
          });
        expect(
          (await handle(req({ action: "run", run_id: run }), foreign)).status,
        ).toBe(403);
        expect(
          (await handle(req({ action: "draft", workspace_id: foreign }), home))
            .status,
        ).toBe(400);
        expect(
          (await handle(req({ action: "run", run_id: run }), home)).status,
        ).toBe(200);
        expect(work).toHaveBeenCalledOnce();
        expect(work.mock.calls[0]).toMatchObject([
          { workspace: home, actor, role: "owner" },
          { action: "run", run_id: run },
        ]);
      }),
      { numRuns: 24 },
    );
  });
});
describe("sync application", () => {
  it("does not admit solver work for a disabled model family", async () => {
    vi.stubEnv("OR_LP_ENABLED", "false");
    const h = harness();
    await expect(h.run()).rejects.toMatchObject({ status: 403, code: "FEATURE_DISABLED" });
    expect(h.call.mock.calls.map((call) => call[1])).toEqual(["load", "model"]);
    expect(h.solver.solve).not.toHaveBeenCalled();
  });

  it("requires the exact selected digest and confirming actor", async () => {
    const h = harness({ load: selected });
    await expect(
      h.run({ action: "confirm", ...base, digest: "sha256:" + "a".repeat(64) }),
    ).rejects.toMatchObject({ status: 409 });
    expect(h.call.mock.calls.map((c) => c[1])).not.toContain("confirm");
    await expect(
      harness({ load: { ...confirmed, confirmed_by: randomUUID() } }).run(),
    ).rejects.toMatchObject({ status: 403 });
  });
  it("rejects unsupported models and invalid specs", async () => {
    await expect(
      harness().run({
        action: "select",
        draft_id: draft,
        version: 1,
        model_key: "unknown_model_key",
      }),
    ).rejects.toMatchObject({ status: 400 });
    await expect(
      harness().run({
        action: "complete",
        draft_id: draft,
        version: 1,
        spec: {},
      }),
    ).rejects.toMatchObject({ status: 400 });
  });
  it("admission precedes one dispatch and verified finalization", async () => {
    const h = harness();
    expect(await h.run()).toEqual(result);
    expect(h.solver.solve).toHaveBeenCalledTimes(1);
    expect(h.call.mock.calls.map((c) => c[1])).toEqual([
      "load",
      "model",
      "admit",
      "finish",
    ]);
    expect(h.call.mock.calls.at(-1)?.[2]).toMatchObject({
      status: "OPTIMAL",
      report: { kind: "verified" },
    });
    expect(h.solver.solve.mock.calls[0]?.[0]).not.toHaveProperty("workspace");
  });
  it("returns the canonical stored report without dispatch", async () => {
    const h = harness({
      admit: { status: "duplicate", run_id: run },
      run: result,
    });
    expect(await h.run()).toEqual(result);
    expect(h.solver.solve).not.toHaveBeenCalled();
  });
  it.each([
    ["IDEMPOTENCY_KEY_REUSED", 409],
    ["QUOTA_EXCEEDED", 429],
    ["PRIVACY_POLICY_PENDING", 503],
    ["MODEL_NOT_APPROVED", 403],
  ])("preserves %s admission rejection", async (reason, status) => {
    const h = harness({ admit: { status: "blocked", reason } });
    await expect(h.run()).rejects.toMatchObject({ status });
    expect(h.solver.solve).not.toHaveBeenCalled();
  });
  it("rejects stale cancel/erase fences without publishing a report", async () => {
    const h = harness({ finish: { status: "blocked", reason: "STALE_RUN" } });
    await expect(h.run()).rejects.toMatchObject({ status: 409 });
    expect(h.solver.solve).toHaveBeenCalledOnce();
  });
  it("records only a verification failure for inconsistent numeric results", async () => {
    const h = harness();
    h.solver.solve.mockImplementation(async (r) => ({
      ...responseFixture,
      request_id: r.request_id,
      solution: { ...responseFixture.solution, objective: 14 },
    }));
    await expect(h.run()).rejects.toMatchObject({ status: 502 });
    expect(h.call.mock.calls.at(-1)?.[2]).toMatchObject({
      status: "VERIFICATION_FAILED",
      report: null,
    });
  });
});
describe("Python transport", () => {
  const settings = {
    origin: "https://engine.internal",
    secret: "synthetic-test-secret".repeat(2),
    issuer: "ai-os-platform",
    audience: "or-engine",
  };
  it("signs the exact request and refuses redirects", async () => {
    const send = vi.fn(async (_url: URL, _init: RequestInit) =>
      Response.json(responseFixture),
    );
    const adapter = new PythonAdapter(settings, send);
    await adapter.solve(requestFixture);
    const [url, init] = send.mock.calls[0]!;
    expect(String(url)).toBe("https://engine.internal/v1/solve");
    expect(init.redirect).toBe("error");
    const token = new Headers(init.headers)
      .get("authorization")!
      .split(" ")[1]!;
    const claims = JSON.parse(
      Buffer.from(token.split(".")[1]!, "base64url").toString(),
    );
    expect(claims).toMatchObject({
      request_id: requestFixture.request_id,
      aud: "or-engine",
      iss: "ai-os-platform",
    });
    expect(claims.exp - claims.iat).toBeLessThanOrEqual(120);
  });
  it.each(["down", "timeout", "invalid"])(
    "handles %s, opens the breaker and never retries",
    async (kind) => {
      const send = vi.fn(async () => {
        if (kind === "down") throw new Error("private transport details");
        if (kind === "timeout")
          throw new DOMException("timeout", "TimeoutError");
        return Response.json({ unsafe: "secret" });
      });
      const adapter = new PythonAdapter(settings, send);
      for (let i = 0; i < 3; i++)
        await expect(adapter.solve(requestFixture)).rejects.toMatchObject({
          status: kind === "timeout" ? 504 : kind === "down" ? 503 : 502,
        });
      await expect(adapter.solve(requestFixture)).rejects.toMatchObject({
        status: 503,
      });
      expect(send).toHaveBeenCalledTimes(3);
    },
  );
});
