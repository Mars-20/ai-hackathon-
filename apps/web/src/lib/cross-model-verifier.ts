/**
 * Cross-Model Verifier (Fix F-010)
 * 
 * Implements independent verification using different model families to catch
 * hallucinations that share training data biases.
 * 
 * Pattern: Planner (Gemini) → Verifier (Groq/Llama) OR Planner (Groq) → Verifier (Gemini)
 * 
 * This prevents the same failure modes from appearing in both Planner and Verifier
 * (e.g., confident but wrong claim that both models learned from the same training data).
 */

import { getGroqKeys } from "@/lib/provider-keys";
import { GoogleGenerativeAI, SchemaType } from "@google/generative-ai";

export interface CrossModelVerifierResult {
  approved: boolean;
  unsupportedClaims: string[];
  verifierModel: "groq-llama" | "gemini" | "unknown";
  confidence: number;
}

export interface VerifierInput {
  plannerOutput: string;
  evidence: Array<{ claim: string; source_url?: string }>;
  plannerModel: "gemini" | "groq" | "unknown";
}

const GROQ_VERIFIER_MODEL = process.env.VERIFIER_GROQ_MODEL ?? "meta-llama/llama-3.1-70b-versatile";
const GEMINI_VERIFIER_MODEL = process.env.VERIFIER_GEMINI_MODEL ?? "gemini-2.0-flash-lite";
const VERIFIER_TIMEOUT_MS = 30_000;

/**
 * Cross-model verification: use different model family than Planner.
 * 
 * Routing:
 * - If Planner used Gemini → Verify with Groq (Llama)
 * - If Planner used Groq → Verify with Gemini
 * - If Planner unknown → Try Groq first (cheaper), fallback to Gemini
 * 
 * @example
 * ```typescript
 * const result = await crossModelVerify({
 *   plannerOutput: "Market size is $5B growing 20% YoY",
 *   evidence: [{ claim: "Market data", source_url: "https://..." }],
 *   plannerModel: "gemini"
 * });
 * 
 * if (!result.approved) {
 *   console.log("Unsupported claims:", result.unsupportedClaims);
 * }
 * ```
 */
export async function crossModelVerify(
  input: VerifierInput
): Promise<CrossModelVerifierResult> {
  const { plannerOutput, evidence, plannerModel } = input;
  
  // Route to opposite model family
  if (plannerModel === "gemini") {
    // Planner used Gemini → Verify with Groq (Llama)
    return await verifyWithGroq(plannerOutput, evidence);
  } else if (plannerModel === "groq") {
    // Planner used Groq → Verify with Gemini
    return await verifyWithGemini(plannerOutput, evidence);
  } else {
    // Unknown planner → Try Groq first (cheaper), fallback to Gemini
    try {
      return await verifyWithGroq(plannerOutput, evidence);
    } catch (groqErr) {
      console.warn("[Cross-Model Verifier] Groq failed, falling back to Gemini:", groqErr);
      return await verifyWithGemini(plannerOutput, evidence);
    }
  }
}

/**
 * Verify using Groq (Llama family) — independent from Gemini Planner
 */
async function verifyWithGroq(
  output: string,
  evidence: Array<{ claim: string; source_url?: string }>
): Promise<CrossModelVerifierResult> {
  const groqKeys = getGroqKeys();
  if (groqKeys.length === 0) {
    throw new Error("GROQ_API_KEY not configured for cross-model verification");
  }
  
  const groqKey = groqKeys[0]; // Use first key for verification
  
  const systemPrompt = buildVerifierSystemPrompt();
  const userPrompt = buildVerifierUserPrompt(output, evidence);
  
  const response = await fetch("https://api.groq.com/openai/v1/chat/completions", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${groqKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model: GROQ_VERIFIER_MODEL,
      messages: [
        { role: "system", content: systemPrompt },
        { role: "user", content: userPrompt },
      ],
      response_format: { type: "json_object" },
      temperature: 0.1, // Deterministic verification
      max_tokens: 1000,
    }),
    signal: AbortSignal.timeout(VERIFIER_TIMEOUT_MS),
  });
  
  if (!response.ok) {
    const errorText = await response.text().catch(() => "");
    throw new Error(`Groq Verifier failed: ${response.status} ${errorText}`);
  }
  
  const json = await response.json();
  const content = json.choices?.[0]?.message?.content;
  
  if (!content) {
    throw new Error("Groq Verifier returned empty response");
  }
  
  return parseVerifierResponse(content, "groq-llama");
}

/**
 * Verify using Gemini — independent from Groq Planner
 */
async function verifyWithGemini(
  output: string,
  evidence: Array<{ claim: string; source_url?: string }>
): Promise<CrossModelVerifierResult> {
  const geminiKey = process.env.GEMINI_API_KEY;
  if (!geminiKey) {
    throw new Error("GEMINI_API_KEY not configured for cross-model verification");
  }
  
  const client = new GoogleGenerativeAI(geminiKey);
  const model = client.getGenerativeModel({
    model: GEMINI_VERIFIER_MODEL,
    systemInstruction: buildVerifierSystemPrompt(),
    generationConfig: {
      responseMimeType: "application/json",
      responseSchema: {
        type: SchemaType.OBJECT,
        properties: {
          approved: { type: SchemaType.BOOLEAN },
          unsupported_claims: { 
            type: SchemaType.ARRAY, 
            items: { type: SchemaType.STRING } 
          },
          confidence: { type: SchemaType.NUMBER },
        },
        required: ["approved", "unsupported_claims", "confidence"],
      },
    },
  });
  
  const userPrompt = buildVerifierUserPrompt(output, evidence);
  
  const result = await Promise.race([
    model.generateContent(userPrompt),
    new Promise((_, reject) => 
      setTimeout(() => reject(new Error("Gemini Verifier timeout")), VERIFIER_TIMEOUT_MS)
    ),
  ]) as Awaited<ReturnType<typeof model.generateContent>>;
  
  const text = result.response.text();
  
  return parseVerifierResponse(text, "gemini");
}

/**
 * Build system prompt for verifier (model-agnostic)
 */
function buildVerifierSystemPrompt(): string {
  return `You are an independent fact-checking verifier for a startup validation platform.

Your ONLY job: identify factual claims in the output that are NOT supported by the provided evidence sources.

A claim is UNSUPPORTED if:
1. It contains specific numbers (market size, growth rates, percentages, counts) with NO source URL
2. It names competitors, pricing, or product features with NO source URL
3. It describes market trends or industry statistics with NO source URL

A claim is SUPPORTED if:
4. It has a matching source URL in the evidence list
5. It is a general recommendation without specific facts (e.g., "Consider testing pricing sensitivity")
6. It restates founder-provided information (marked as "founder input")

NEVER approve outputs with specific market data, competitor facts, or statistics unless they have source URLs.

Respond ONLY with valid JSON:
{
  "approved": boolean,
  "unsupported_claims": ["string", ...],
  "confidence": number (0-1)
}

If ALL factual claims have sources, return approved: true with empty unsupported_claims array.`;
}

/**
 * Build user prompt for verifier
 */
function buildVerifierUserPrompt(
  output: string,
  evidence: Array<{ claim: string; source_url?: string }>
): string {
  const evidenceSection = evidence.length > 0
    ? `\n\nEVIDENCE SOURCES (claims with URLs):\n${evidence.map((e, i) => 
        `${i + 1}. ${e.claim} ${e.source_url ? `[${e.source_url}]` : "[NO SOURCE]"}`
      ).join("\n")}`
    : "\n\n[NO EVIDENCE SOURCES PROVIDED]";
  
  return `OUTPUT TO VERIFY:
\`\`\`
${output}
\`\`\`
${evidenceSection}

Identify ALL unsupported factual claims (specific numbers, competitor facts, market data) that lack source URLs.`;
}

/**
 * Parse verifier JSON response (handles both Groq and Gemini formats)
 */
function parseVerifierResponse(
  jsonText: string,
  verifierModel: "groq-llama" | "gemini"
): CrossModelVerifierResult {
  try {
    const parsed = JSON.parse(jsonText);
    
    // Normalize field names (handle snake_case and camelCase)
    const approved = parsed.approved ?? parsed.approved === true;
    const unsupportedClaims = parsed.unsupported_claims ?? parsed.unsupportedClaims ?? [];
    const confidence = parsed.confidence ?? 0.8;
    
    return {
      approved,
      unsupportedClaims: Array.isArray(unsupportedClaims) ? unsupportedClaims : [],
      verifierModel,
      confidence,
    };
  } catch (err) {
    console.error(`[Cross-Model Verifier] Failed to parse ${verifierModel} response:`, jsonText);
    
    // Fail-safe: reject verification on parse error (conservative stance)
    return {
      approved: false,
      unsupportedClaims: ["Verifier parse error: could not validate claims"],
      verifierModel,
      confidence: 0.0,
    };
  }
}

/**
 * Legacy adapter: converts CrossModelVerifierResult to old VerifierResult format
 * for backward compatibility with existing route.ts code.
 */
export function toCrossModelVerifierResult(result: CrossModelVerifierResult): {
  approved: boolean;
  unsupportedClaims: string[];
} {
  return {
    approved: result.approved,
    unsupportedClaims: result.unsupportedClaims,
  };
}

