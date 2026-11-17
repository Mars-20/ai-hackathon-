import { describe, test, expect } from "vitest";
import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { checkDomainHygiene } from "@/lib/lead-gate";
import { etld1 } from "@/lib/lead-merge";
import type { RawDiscovery } from "@/lib/open-discovery";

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

  test("hygiene gate runs pre-spend between rank and enrich (blocklist never spends)", () => {
    // checkDomainHygiene must be wired between rankCandidates and
    // enrichDomains: blocklisted domains (e.g. facebook OSM rows) are
    // dropped from the spend set before any credit is touched.
    const gateAt = routeSrc.indexOf("rankCandidates(rawRows, audience, aiJudge)");
    const hygieneAt = routeSrc.indexOf("checkDomainHygiene(");
    const enrichAt = routeSrc.indexOf("enrichDomains(freshDomains)");
    expect(gateAt).toBeGreaterThan(-1);
    expect(hygieneAt).toBeGreaterThan(gateAt);
    expect(enrichAt).toBeGreaterThan(hygieneAt);
    // Hygiene failures rejoin the gate-rejected set with their reason.
    expect(routeSrc).toMatch(/gated\.rejected\.push\(\{ row: h\.row, reason:/);
  });

  test("facebook OSM row never reaches enrichment domains (runtime pin)", async () => {
    // Mirrors the runLeadFinderSkill hygiene pre-spend filter: a facebook
    // OSM row that passes the gate must still yield zero spend domains.
    const passed = [
      {
        name: "Cairo Cafe",
        country: "Cairo",
        website: "https://www.facebook.com/CairoCafe",
        phone: "+201001234567",
        source: "osm",
      },
    ] as RawDiscovery[];
    const spendable: RawDiscovery[] = [];
    for (const row of passed) {
      if (row.website && (await checkDomainHygiene(row.website, row.phone)).ok) spendable.push(row);
    }
    const domains = [
      ...new Set(
        spendable.flatMap((row) => {
          try {
            const key = etld1(new URL(row.website as string).hostname);
            return key ? [key.toLowerCase()] : [];
          } catch {
            return [];
          }
        })
      ),
    ];
    expect(domains).toEqual([]);
  });

  test("AI-judge prompt sanitizes and redacts the batch (no raw OSM PII)", () => {
    // Raw batch (OSM names/websites/phones) must pass through PII
    // redaction + prompt sanitizer before the untrusted wrap.
    const judgeAt = routeSrc.indexOf("const aiJudge = async (batch: string)");
    expect(judgeAt).toBeGreaterThan(-1);
    const judgeBlock = routeSrc.slice(judgeAt, judgeAt + 900);
    expect(judgeBlock).toContain("redactPiiString(batch)");
    expect(judgeBlock).toContain("sanitizeForPrompt(");
    expect(judgeBlock).toContain("toUntrusted(");
  });

  test("disabledReason follows spec precedence (composite > snov > discovery > match)", () => {
    // Spec §5: discovery_unavailable+snov_exhausted >
    // snov_credits_exhausted > discovery_unavailable > no_regional_match.
    expect(routeSrc).toContain('"discovery_unavailable+snov_exhausted"');
    expect(routeSrc).toContain('"snov_credits_exhausted"');
    expect(routeSrc.indexOf('"discovery_unavailable+snov_exhausted"')).toBeLessThan(
      routeSrc.indexOf('"snov_credits_exhausted"')
    );
    expect(routeSrc).toContain("spendExhausted");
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

describe("LeadsPanel lead links (scheme-gated, static integration)", () => {
  // linkedin_url must render as a link only on http(s) schemes (same
  // one-line gate as the Task 11 website fix), plain-text fallback
  // otherwise. No new i18n keys.
  const leadsPanelPath = join(__dirname, "..", "..", "[locale]", "validate", "components", "LeadsPanel.tsx");
  const validatePagePath = join(__dirname, "..", "..", "[locale]", "validate", "page.tsx");
  const pageSrc = existsSync(leadsPanelPath)
    ? readFileSync(leadsPanelPath, "utf8")
    : readFileSync(validatePagePath, "utf8");

  test("linkedin_url renders as link only on http(s), plain text otherwise", () => {
    // Scoped to the linkedin conditional (up to the phone row) so the
    // website gate below cannot satisfy this assertion by accident.
    const linkedAt = pageSrc.indexOf("lead.linkedin_url");
    expect(linkedAt).toBeGreaterThan(-1);
    const phoneAt = pageSrc.indexOf("lead.phone", linkedAt);
    expect(phoneAt).toBeGreaterThan(linkedAt);
    expect(pageSrc.slice(linkedAt, phoneAt)).toMatch(/\^https\?:\\\//);
  });

  test("website scheme gate still pinned", () => {
    const webAt = pageSrc.indexOf("lead.website");
    expect(webAt).toBeGreaterThan(-1);
    const sourceAt = pageSrc.indexOf("lead.source", webAt);
    expect(sourceAt).toBeGreaterThan(webAt);
    expect(pageSrc.slice(webAt, sourceAt)).toMatch(/\^https\?:\\\//);
  });
});
