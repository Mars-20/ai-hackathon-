import { describe, test, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { isBudgetExceeded } from "@/lib/utils";
import { COST_TABLE, extractUsageCost } from "@/lib/cost";
import { agentFamilyFallbackCost, assertAgentFamilyBudget } from "@/lib/agent/family-ledger";
import {
  AGENT_FAMILY_BUDGET_USD,
  createAgentFamilyLedger,
  projectFamilyTotal,
} from "../../../../../../packages/tools/tool-guard.ts";

// Task 3 — runtime metering + per-phase budget + prompt delimiters + router/backoff.
// RED-first: runtime assertions pin the contract; static assertions fail until
// route.ts/rate-limit.ts are plumbed (usageMetadata, per-phase budget,
// <untrusted> delimiters, Groq router classifier + backoff, workspace rate key).

describe("budget metering", () => {
  test("real usageMetadata overrides static table", () => {
    const c = extractUsageCost({ totalTokenCount: 100000 }, "gemini_call");
    expect(c).not.toBe(0.004); // must reflect 100k tokens, not static fallback
  });

  test("budget exceeded mid-loop blocks", () => {
    expect(isBudgetExceeded(0.51, 0)).toBe(true);
    expect(isBudgetExceeded(0, 20)).toBe(true);
    expect(isBudgetExceeded(0, 15)).toBe(false); // 15 is now legal headroom
  });
});

describe("task 3 wiring (static)", () => {
  const routeSrc = readFileSync(join(__dirname, "..", "agent", "route.ts"), "utf8");
  const rateSrc = readFileSync(join(__dirname, "..", "..", "..", "lib", "rate-limit.ts"), "utf8");

  test("gemini call sites meter real usage, no static undefined fallback", () => {
    // Search-tool fallback without metering stays legitimate (and keeps the
    // Task 5 single-source assertion green), but gemini_call must be metered.
    expect(routeSrc).not.toMatch(/extractUsageCost\(undefined,\s*"gemini_call"\)/);
    expect(routeSrc).toMatch(/extractUsageCost\(undefined,\s*"search"\)/);
  });

  test("budget is enforced after EVERY phase with 429 retryAfter", () => {
    const hits = routeSrc.match(/assertPhaseBudget\(totalCost, toolCalls\)/g) ?? [];
    expect(hits.length).toBeGreaterThanOrEqual(5);
    expect(routeSrc).toMatch(/isBudgetExceeded/);
    expect(routeSrc).toMatch(/retryAfter/);
  });

  test("user/idea/evidence fields are wrapped in <untrusted> delimiters", () => {
    expect(routeSrc).toMatch(/<untrusted>/);
  });

  test("system/user prompts are split (no blind concatenation)", () => {
    expect(routeSrc).toMatch(/systemInstruction/);
  });

  test("dedicated Groq router classifier with backoff reads x-ratelimit headers", () => {
    expect(routeSrc).toMatch(/runRouterClassifier/);
    expect(routeSrc).toMatch(/openai\/gpt-oss-120b/);
    expect(routeSrc).toMatch(/x-ratelimit/i);
    expect(routeSrc).toMatch(/backoff/i);
  });

  test("quota guards: router caps output tokens, permanent 4xx fail fast", () => {
    expect(routeSrc).toMatch(/max_tokens:\s*300/);
    expect(routeSrc).toMatch(/fail fast/);
  });

  test("rate-limit key prefers user_id, else workspace_id, else ip+route", () => {
    expect(rateSrc).toMatch(/workspace/);
    expect(routeSrc).toMatch(/workspaceId/);
  });
});

describe("grounding failure observability (static)", () => {
  const routeSrc = readFileSync(join(__dirname, "..", "agent", "route.ts"), "utf8");

  test("helper records the grounded-attempt error instead of swallowing it", () => {
    expect(routeSrc).toMatch(/groundingStatus\.error\s*=/);
  });

  test("tool_result payload surfaces grounded_error for diagnosis", () => {
    expect(routeSrc).toMatch(/grounded_error/);
  });
});

describe("grounding tool shape (static)", () => {
  const routeSrc = readFileSync(join(__dirname, "..", "agent", "route.ts"), "utf8");

  test("grounding uses the SDK-typed googleSearchRetrieval tool", () => {
    // RC (prod 2026-10-05): google_search/googleSearch keys are not in the
    // installed SDK's Tool union — the API ignored them and grounding never
    // fired (permanent gemini-ungrounded, URLs stripped).
    expect(routeSrc).toMatch(/googleSearchRetrieval/);
    expect(routeSrc).not.toMatch(/google_search:\s*\{\}/);
    expect(routeSrc).not.toMatch(/[^a-zA-Z]googleSearch:\s*\{\}/);
  });

  test("no as-never casts hide tool shapes from the compiler", () => {
    expect(routeSrc).not.toMatch(/tools as never/);
  });

  test("grounded helper attempt omits JSON response config", () => {
    // Search grounding is not combined with responseMimeType JSON mode;
    // the prompt constrains JSON and parseJsonSafely extracts it.
    const start = routeSrc.indexOf("Grounding attempt (spec");
    const end = routeSrc.indexOf("groundedModel.generateContent");
    expect(start).toBeGreaterThan(-1);
    expect(end).toBeGreaterThan(start);
    expect(routeSrc.slice(start, end)).not.toMatch(/responseMimeType/);
  });
});

describe("per-request upstream timeouts (static)", () => {
  const routeSrc = readFileSync(join(__dirname, "..", "agent", "route.ts"), "utf8");

  test("every Gemini generateContent call is bounded by withTimeout", () => {
    // RC1: unbounded generateContent hung 209s and ate the 90s run budget.
    const sites = routeSrc.match(/\.generateContent\(/g) ?? [];
    expect(sites.length).toBeGreaterThan(0);
    const bounded = routeSrc.match(/withTimeout\([^;]*?\.generateContent\(/g) ?? [];
    expect(bounded.length).toBe(sites.length);
  });

  test("Groq fetch carries a per-attempt AbortSignal timeout", () => {
    expect(routeSrc).toMatch(/AbortSignal\.timeout\(/);
  });
});

describe("groq key rotation (static)", () => {
  const routeSrc = readFileSync(join(__dirname, "..", "agent", "route.ts"), "utf8");

  test("groq attempts cycle through the key pool", () => {
    // 429 on one key must retry with the next key; single-key setups keep
    // today's identical behavior (same key, same backoffs).
    expect(routeSrc).toMatch(/getGroqKeys/);
    expect(routeSrc).toMatch(/groqKeys\[attempt % groqKeys\.length\]/);
  });

  test("groq 401 (dead key in pool) rotates instead of failing the run", () => {
    // 400/403/404 still fail fast — only a dead KEY is worth rotating past.
    expect(routeSrc).toMatch(/res\.status === 401/);
  });
});

describe("agent family spend ledger (tools-gateway Task 3)", () => {
  test("family spend accounted on createAgentFamilyLedger, isolated per family", () => {
    const ledger = createAgentFamilyLedger();
    ledger.record("reports", 0.002);
    expect(ledger.total("reports")).toBeCloseTo(0.002, 6);
    expect(ledger.total("analysis")).toBe(0);
  });
});

describe("task-8 analysis clamp regression (journey-1 memo abort)", () => {
  const routeSrc = readFileSync(join(__dirname, "..", "agent", "route.ts"), "utf8");

  test("market family record carries LLM spend only (search fees stay global)", () => {
    // Mis-attribution pin: the market-stage record must not include search
    // fees. Pre-fix it recorded `+ 3 * extractUsageCost(undefined, "search")`
    // into the analysis ledger -- a flat 0.006 that made the memo BEFORE-call
    // assert fire on EVERY run (see next test).
    const idx = routeSrc.indexOf("familyLedger.record(marketFamily,");
    expect(idx).toBeGreaterThan(-1);
    const stmt = routeSrc.slice(idx, routeSrc.indexOf(";", idx));
    // Quoted kind literal (not the `researchUsage` identifier, which contains
    // "search" as a substring): no search-kind cost may enter this record.
    expect(stmt).not.toMatch(/"search"/);
  });

  test("realistic first-memo run clears the memo BEFORE-call assert", () => {
    // Journey-1 shape with real metering (~50k research tokens, as observed
    // in prod traces): market LLM recorded (~0.02 at the blended rate), then
    // the memo gate probes ledger + analysis fallback (0.004) against the
    // recalibrated cap. The 4k-token assumption behind the old 0.007 cap
    // never held in prod -- every full run aborted after leads.
    const ledger = createAgentFamilyLedger();
    const marketLlm = extractUsageCost({ totalTokenCount: 50000 }, "gemini_call");
    expect(marketLlm).toBeCloseTo(0.02, 6);
    ledger.record("analysis", marketLlm);
    const memoFallback = agentFamilyFallbackCost("analysis");
    expect(memoFallback).toBe(COST_TABLE.gemini_call);
    const passing = projectFamilyTotal(ledger, "analysis", memoFallback);
    expect(passing).toBeLessThanOrEqual(AGENT_FAMILY_BUDGET_USD.analysis);
    expect(() => assertAgentFamilyBudget(ledger, "analysis", memoFallback)).not.toThrow();
    // Guardrail intact: a genuinely over-cap projection MUST still breach
    // (self-calibrating -- no hardcoded drift if caps move again).
    const overLedger = createAgentFamilyLedger();
    overLedger.record("analysis", AGENT_FAMILY_BUDGET_USD.analysis);
    expect(() => assertAgentFamilyBudget(overLedger, "analysis", memoFallback)).toThrow(
      /Budget exceeded/
    );
    // Mis-attribution magnitude pinned: the pre-fix shape wasted exactly the
    // 3xsearch flat fee on top of real LLM cost (structural pin lives in the
    // test above; this pins the value).
    expect(3 * extractUsageCost(undefined, "search")).toBeCloseTo(0.006, 6);
  });
});

describe("gemini key rotation (static)", () => {
  const routeSrc = readFileSync(join(__dirname, "..", "agent", "route.ts"), "utf8");

  test("generateContent calls route through a quota-rotation executor", () => {
    // 429/quota must try the next key; every other error fails fast.
    expect(routeSrc).toMatch(/withGeminiKeyRotation/);
    expect(routeSrc).toMatch(/isQuotaError/);
    expect(routeSrc).toMatch(/getGeminiKeys/);
  });

  test("no direct module-client generateContent bypasses rotation", () => {
    // The legacy single module-level client must be gone; all Gemini
    // traffic goes through per-key clients inside the executor.
    expect(routeSrc).not.toMatch(/const gemini = new GoogleGenerativeAI/);
  });
});

describe("grounding model (static)", () => {
  const routeSrc = readFileSync(join(__dirname, "..", "agent", "route.ts"), "utf8");

  test("dedicated grounding model with Search grounding support, env-overridable", () => {
    // 2026-10-05: Google restricts 2.5 models to prior users — fresh keys get
    // 404 "no longer available to new users" (prod grounded_error proof).
    // gemini-2.0-flash-lite is Google's current recommended replacement AND supports
    // Search grounding; 5,000 free searches/mo on the paid tier, graceful
    // ungrounded fallback otherwise. Grounded call sites must resolve to
    // GROUNDING_MODEL, never the planner default.
    expect(routeSrc).toMatch(/GEMINI_GROUNDING_MODEL/);
    expect(routeSrc).toMatch(/GROUNDING_MODEL[^=]*=\s*process\.env\.GEMINI_GROUNDING_MODEL\s*\?\?\s*"gemini-3\.5-flash-lite"/);
  });

  test("groundedSearch helper passes the grounding model to the shared caller", () => {
    expect(routeSrc).toMatch(/enableGrounding:\s*true,[\s\S]*?geminiModel:\s*GROUNDING_MODEL/);
  });

  test("direct grounding tool variants use GROUNDING_MODEL, never PLANNER_MODEL", () => {
    const start = routeSrc.indexOf("groundingToolVariants");
    const end = routeSrc.indexOf("Groq fallback: no browsing capability");
    expect(start).toBeGreaterThan(-1);
    expect(end).toBeGreaterThan(start);
    const block = routeSrc.slice(start, end);
    expect(block).toMatch(/model:\s*GROUNDING_MODEL/);
    expect(block).not.toMatch(/model:\s*PLANNER_MODEL/);
  });
});
