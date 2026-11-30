import { describe, expect, it } from "vitest";
import {
  selectModelForFamily,
  transitionModelState,
  type ModelRegistryEntry,
} from "@/lib/or/registry/models";
import { OrError } from "@/lib/or/application/protocol";

function makeEntry(overrides: Partial<ModelRegistryEntry> = {}): ModelRegistryEntry {
  return {
    model_key: "allocation_lp_default",
    model_version: "1.0.0",
    family: "allocation_lp",
    state: "draft",
    selector_rule_version: "v1",
    golden_set_version: "golden-lp-v1",
    golden_passed: true,
    reviewer_id: "reviewer-1",
    approved_by: null,
    known_restrictions: [],
    ...overrides,
  };
}

describe("Task 9 OR model registry, rollout, and selector", () => {
  it("supports draft -> approved -> canary -> active -> rolled_back for admins", () => {
    const draft = makeEntry();
    const approved = transitionModelState({
      entry: draft,
      target: "approved",
      actorId: "admin-1",
      isAdmin: true,
    });
    expect(approved.state).toBe("approved");
    expect(approved.approved_by).toBe("admin-1");

    const canary = transitionModelState({
      entry: approved,
      target: "canary",
      actorId: "admin-1",
      isAdmin: true,
    });
    const active = transitionModelState({
      entry: canary,
      target: "active",
      actorId: "admin-1",
      isAdmin: true,
    });
    const rolledBack = transitionModelState({
      entry: active,
      target: "rolled_back",
      actorId: "admin-1",
      isAdmin: true,
    });
    expect(rolledBack.state).toBe("rolled_back");
  });

  it("blocks non-admin, self-approval, missing golden evidence, and unwhitelisted models", () => {
    expect(() =>
      transitionModelState({
        entry: makeEntry(),
        target: "approved",
        actorId: "admin-1",
        isAdmin: false,
      }),
    ).toThrowError(OrError);

    expect(() =>
      transitionModelState({
        entry: makeEntry({ reviewer_id: "admin-1" }),
        target: "approved",
        actorId: "admin-1",
        isAdmin: true,
      }),
    ).toThrowError(OrError);

    expect(() =>
      transitionModelState({
        entry: makeEntry({ golden_passed: false }),
        target: "approved",
        actorId: "admin-1",
        isAdmin: true,
      }),
    ).toThrowError(OrError);

    expect(() =>
      transitionModelState({
        entry: makeEntry({ model_key: "arbitrary_exec_model" }),
        target: "approved",
        actorId: "admin-1",
        isAdmin: true,
      }),
    ).toThrowError(OrError);
  });

  it("selects only whitelisted approved/active models when family flag is enabled", () => {
    const active = makeEntry({ state: "active" });
    expect(() =>
      selectModelForFamily({
        family: "allocation_lp",
        entries: [active],
        flags: { allocation_lp: false, portfolio_mip: false, mcda_wsm: false },
      }),
    ).toThrowError(OrError);

    const selected = selectModelForFamily({
      family: "allocation_lp",
      entries: [makeEntry({ state: "draft" }), active],
      flags: { allocation_lp: true, portfolio_mip: false, mcda_wsm: false },
    });
    expect(selected.model_key).toBe("allocation_lp_default");
    expect(selected.state).toBe("active");
  });
});
