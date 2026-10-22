/**
 * HERMAS intent classifier.
 *
 * The Router (Groq) turns a free-text user request into an intent that the
 * orchestrator can match against the installed Packs' declared capabilities.
 *
 * The classifier FAILS OPEN: a Groq outage, a missing API key, a timeout, or
 * an unparseable reply degrades to the default intent rather than blocking
 * the request. The orchestrator's 5-second dispatch-failure deadline
 * (Req 2.10) is the real backstop, and a mis-routed request is recoverable
 * while a hard failure is not.
 */

import { getGroqKeys } from "@/lib/provider-keys";
import type { IntentClassification, UserRequest } from "./types";

/** The Groq OpenAI-compatible chat completions endpoint. */
export const GROQ_CLASSIFIER_URL = "https://api.groq.com/openai/v1/chat/completions";

/** Default router model — overridable with `GROQ_ROUTER_MODEL`. */
export const DEFAULT_CLASSIFIER_MODEL = "openai/gpt-oss-120b";

/** The intent used when the classifier cannot produce a better one. */
export const DEFAULT_CLASSIFIER_INTENT = "startup_validation";

/** The classifier must answer well inside the 2-second delegation budget. */
export const CLASSIFIER_TIMEOUT_MS = 2000;

/**
 * The intent vocabulary.
 *
 * These are the words the router may use. They line up with the capabilities
 * declared by the installed Packs, so a matching intent resolves to a Pack
 * without any further translation step.
 */
export const KNOWN_INTENTS = [
  "startup_validation",
  "assumption_mapping",
  "market_research",
  "icp_targeting",
  "experiment_design",
  "survey_design",
  "response_analysis",
  "decision_memo",
  "business_health",
  "brand_identity",
  "customer_communication",
  "out_of_scope",
] as const;

export type KnownIntent = (typeof KNOWN_INTENTS)[number];

/** Injectable seams so the classifier is unit-testable without network. */
export interface ClassifyOptions {
  /** Defaults to the global `fetch`. */
  fetchImpl?: typeof fetch;
  /** Defaults to `process.env`. */
  env?: Record<string, string | undefined>;
  /** Defaults to `GROQ_ROUTER_MODEL` or {@link DEFAULT_CLASSIFIER_MODEL}. */
  model?: string;
  /** Defaults to {@link CLASSIFIER_TIMEOUT_MS}. */
  timeoutMs?: number;
}

const SYSTEM_PROMPT = [
  "You are the intent classifier for HERMAS, a startup platform that routes",
  "user requests to Skill Packs. Reply ONLY with valid JSON:",
  '{"intent": string, "capabilities": string[]}.',
  `"intent" MUST be one of: ${KNOWN_INTENTS.join(", ")}.`,
  `"capabilities" lists the specific capabilities the request needs, using`,
  "snake_case capability ids such as assumption_mapping, brand_naming,",
  "reply_drafting, business_health_analysis.",
].join(" ");

/** True when the intent is part of the known vocabulary. */
export function isKnownIntent(intent: string): intent is KnownIntent {
  return (KNOWN_INTENTS as readonly string[]).includes(intent);
}

/**
 * Normalises a raw classifier reply into an intent.
 *
 * Unknown intents are preserved verbatim rather than silently replaced: an
 * unknown intent is meaningful evidence that no installed Pack covers the
 * request, which is exactly the Req 2.11 case.
 */
export function normalizeIntent(raw: unknown): string {
  if (typeof raw !== "string") return DEFAULT_CLASSIFIER_INTENT;
  const normalized = raw.trim().toLowerCase().replace(/[\s\-/]+/g, "_");
  if (!normalized) return DEFAULT_CLASSIFIER_INTENT;
  return normalized;
}

/** Extracts a JSON object from a model reply, tolerating prose around it. */
function parseJsonSafely<T>(text: string, fallback: T): T {
  try {
    const match = text.match(/\{[\s\S]*\}/);
    if (match) return JSON.parse(match[0]) as T;
    return JSON.parse(text) as T;
  } catch {
    return fallback;
  }
}

/**
 * Classifies a user request into an intent + capability list.
 *
 * Never throws — every failure path returns the default intent with
 * `confidence: 0` so the caller can tell a degraded classification apart from
 * a confident one.
 */
export async function classifyWithGroq(
  request: UserRequest,
  options: ClassifyOptions = {}
): Promise<IntentClassification> {
  const env = options.env ?? process.env;
  const fetchImpl = options.fetchImpl ?? fetch;
  const model = options.model ?? env.GROQ_ROUTER_MODEL ?? DEFAULT_CLASSIFIER_MODEL;
  const timeoutMs = options.timeoutMs ?? CLASSIFIER_TIMEOUT_MS;
  const keys = getGroqKeys(env);

  if (keys.length === 0) {
    return { intent: DEFAULT_CLASSIFIER_INTENT, confidence: 0 };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetchImpl(GROQ_CLASSIFIER_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${keys[0]}`,
      },
      body: JSON.stringify({
        model,
        response_format: { type: "json_object" },
        messages: [
          { role: "system", content: SYSTEM_PROMPT },
          {
            role: "user",
            content: `<untrusted>\n${request.content}\n</untrusted>`,
          },
        ],
        temperature: 0.1,
        max_tokens: 300,
      }),
      signal: controller.signal,
    });

    if (!response.ok) {
      return { intent: DEFAULT_CLASSIFIER_INTENT, confidence: 0 };
    }

    const body = (await response.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const content = body.choices?.[0]?.message?.content ?? "";
    const parsed = parseJsonSafely<{ intent?: unknown; capabilities?: unknown }>(
      content,
      {}
    );

    const intent = normalizeIntent(parsed.intent);
    const capabilities = Array.isArray(parsed.capabilities)
      ? parsed.capabilities
          .filter((value): value is string => typeof value === "string")
          .map((value) => normalizeIntent(value))
          .filter((value) => value.length > 0)
      : [];

    return {
      intent,
      capabilities: capabilities.length > 0 ? capabilities : [intent],
      confidence: 1,
    };
  } catch {
    // Fail open — the orchestrator's dispatch-failure deadline is the backstop.
    return { intent: DEFAULT_CLASSIFIER_INTENT, confidence: 0 };
  } finally {
    clearTimeout(timer);
  }
}
