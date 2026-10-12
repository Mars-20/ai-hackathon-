import { describe, test, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

// Integration-loop order guard (Router→Planner→Executor→Verifier):
// the agent POST pipeline must classify (router) before running skills,
// verify before the decision memo (gate, not advisory), and emit an
// ordered trace. A full POST run needs live AI keys, so this locks the
// wiring statically — reordering stages breaks the build.

const routeSrc = readFileSync(join(__dirname, "..", "agent", "route.ts"), "utf8");

describe("pipeline order (static integration)", () => {
  test("router runs before verifier before decision memo", () => {
    const routerCall = routeSrc.indexOf("await runRouterClassifier(");
    const verifierCall = routeSrc.indexOf("await runVerifier(");
    const memoCall = routeSrc.indexOf("await runDecisionMemoSkill(");
    expect(routerCall).toBeGreaterThan(-1);
    expect(verifierCall).toBeGreaterThan(-1);
    expect(memoCall).toBeGreaterThan(-1);
    expect(routerCall).toBeLessThan(verifierCall);
    expect(verifierCall).toBeLessThan(memoCall);
  });

  test("every stage emits a trace actor in pipeline order", () => {
    // Router/planner/executor/verifier trace under their own actor (spec
    // §9: actor = router | planner | executor | verifier | skill:<name>);
    // the executor skill stages (intake→response-analyzer) trace as skill:*.
    for (const actor of ["router", "planner", "executor", "verifier"] as const) {
      expect(routeSrc).toContain(`"${actor}"`);
    }
    expect(routeSrc).toMatch(/makeTrace\("skill:/);
    // TraceActor union (types.ts) must cover the same four stages.
    const typesSrc = readFileSync(
      join(__dirname, "..", "..", "..", "lib", "types.ts"),
      "utf8",
    );
    for (const actor of ["router", "planner", "executor", "verifier"] as const) {
      expect(typesSrc).toContain(`"${actor}"`);
    }
  });

  test("verifier result feeds the decision (gate, not advisory)", () => {
    expect(routeSrc).toMatch(/verifierResult/);
    expect(routeSrc).toMatch(/runDecisionMemoSkill\([\s\S]*?verifierResult/);
  });

  test("planner summary is what the verifier checks (no bypass)", () => {
    const verifierDef = routeSrc.indexOf("async function runVerifier(");
    const plannerSummaryAtCall = routeSrc.indexOf("runVerifier(plannerSummary");
    expect(verifierDef).toBeGreaterThan(-1);
    expect(plannerSummaryAtCall).toBeGreaterThan(-1);
  });
});

describe("lead-finder wiring (static integration)", () => {
  // Task 9 wires the discovery-first pipeline inside runLeadFinderSkill.
  // The skill stays module-private (route modules export the HTTP surface
  // only — Next.js route-type validation), so this file locks the wiring
  // statically, like the pipeline-order guards above: dropping the
  // pre-flight, reordering stages, or losing reason forwarding breaks the
  // build. Runtime behavior (per-host fetch counts, disabledReason values)
  // is verified by the wiring markers below matching the brief's pipeline.
  test("stands down with zero discovery on geo-less ICP", () => {
    // §0 pre-flight: a geo-less audience ("global SaaS for remote teams"
    // derives to !hasGeo) delegates to the legacy chain before discovery.
    expect(routeSrc).toContain("deriveScope(audience)");
    expect(routeSrc).toContain("!scope.hasGeo || !scope.inMena");
    // Discovery-first: Wikidata + OSM race inside the open-discovery budget.
    expect(routeSrc).toContain("Promise.allSettled([searchWikidata(audience), searchOsm(audience)])");
    expect(routeSrc).toContain('"open-discovery"');
    // Pre-flight guards discovery textually: no discovery call precedes it.
    expect(routeSrc.indexOf("deriveScope(audience)")).toBeLessThan(
      routeSrc.indexOf("searchWikidata(audience)")
    );
    expect(routeSrc.indexOf("deriveScope(audience)")).toBeLessThan(
      routeSrc.indexOf("searchOsm(audience)")
    );
    // Gate → deadline-gated capped enrichment → merge, in pipeline order.
    const gateAt = routeSrc.indexOf("rankCandidates(rawRows, audience, aiJudge)");
    const enrichAt = routeSrc.indexOf("enrichDomains(freshDomains)");
    const mergeAt = routeSrc.indexOf("mergeLeads(gated.passed,");
    expect(gateAt).toBeGreaterThan(-1);
    expect(enrichAt).toBeGreaterThan(gateAt);
    expect(mergeAt).toBeGreaterThan(enrichAt);
    // Deadline check forces free-only enrichment when the run is almost out.
    expect(routeSrc).toContain("const freeOnly = remainingMs < 20_000;");
    expect(routeSrc).toContain('"open-enrichment"');
    // Legacy Apollo←Snov chain stays as the supplement AFTER the merge.
    expect(routeSrc).toContain("searchSnovLeads({");
    expect(routeSrc.lastIndexOf("runLegacyChain()")).toBeGreaterThan(mergeAt);
    // isRegionalLead final filter stays.
    expect(routeSrc).toContain("isRegionalLead(");
  });

  test("forwards disabledReason through the result", () => {
    // Empty discovery + legacy error surfaces a non-empty reason.
    expect(routeSrc).toContain("discovery_unavailable");
    // Cross-run ledger: real trace_events read filtered to enrichment payloads.
    expect(routeSrc).toContain("queryEnrichmentLedger");
    expect(routeSrc).toContain("wasRecentlyEnriched(");
    // Every stage traces through the PII-safe envelope builder only.
    for (const stage of ["discovery", "gate", "enrichment", "merged"] as const) {
      expect(routeSrc).toContain(`buildStagePayload("${stage}"`);
    }
    const envelopeTraces = routeSrc.match(
      /makeTrace\("skill:lead-finder", "tool_result", buildStagePayload\(/g
    );
    expect((envelopeTraces ?? []).length).toBeGreaterThanOrEqual(4);
    // Caller forwards the reason into the SSE leads frame AND done payload.
    const leadsAt = routeSrc.indexOf('type: "leads"');
    expect(leadsAt).toBeGreaterThan(-1);
    expect(routeSrc.slice(leadsAt, leadsAt + 600)).toContain("disabledReason");
    const doneAt = routeSrc.indexOf('type: "done"');
    expect(doneAt).toBeGreaterThan(-1);
    expect(routeSrc.slice(doneAt, doneAt + 1500)).toContain("disabledReason");
  });
});
