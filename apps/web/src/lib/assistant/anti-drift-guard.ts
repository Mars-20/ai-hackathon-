// ─────────────────────────────────────────────────────────────────────────────
// Anti-Drift Guard & Zero-Tolerance Hallucination Interceptor
// Enforces hard context boundaries, pins startup domain & geography,
// and strictly blocks ungrounded factual assertions.
// ─────────────────────────────────────────────────────────────────────────────

import { findUnsupportedFactualClaims, claimHasUrlSupport } from "@/lib/utils";

export interface ContextAnchor {
  startup_id?: string;
  name: string;
  domain: string;
  target_customer: string;
  geography?: string;
  stage?: string;
  allowed_topics?: string[];
}

export interface DriftInspectionResult {
  has_drift: boolean;
  drift_score: number; // 0.0 (anchored) to 1.0 (completely off-topic)
  drift_reasons: string[];
  anchored_scope_reminder: string;
}

export interface ClaimGroundingCheck {
  is_valid: boolean;
  unsupported_claims: string[];
  grounded_claims: string[];
  sanitized_output: string;
}

/**
 * Inspect proposed agent text or plans to detect drift outside the pinned startup scope.
 */
export function inspectContextDrift(
  proposedText: string,
  anchor: ContextAnchor
): DriftInspectionResult {
  const driftReasons: string[] = [];
  const lowerText = proposedText.toLowerCase();

  // 1. Check Geographic Drift
  if (anchor.geography) {
    const geo = anchor.geography.toLowerCase();
    const isMenaTarget =
      geo.includes("saudi") || geo.includes("ksa") || geo.includes("egypt") || geo.includes("mena");

    if (isMenaTarget) {
      if (
        (lowerText.includes("us healthcare") || lowerText.includes("fda 510k") || lowerText.includes("nhs trust")) &&
        !lowerText.includes("benchmark")
      ) {
        driftReasons.push(
          `Geographic Scope Drift: Analysis shifted to US/UK healthcare systems while the pinned scope is ${anchor.geography}.`
        );
      }
    }
  }

  // 2. Check Customer / Stage Drift
  if (anchor.stage) {
    const stage = anchor.stage.toLowerCase();
    const isEarlyStage =
      stage.includes("ideation") || stage.includes("discovery") || stage.includes("problem");

    if (isEarlyStage) {
      if (
        lowerText.includes("series b expansion") ||
        lowerText.includes("ipo readiness") ||
        lowerText.includes("enterprise erp migration")
      ) {
        driftReasons.push(
          `Stage Drift: Proposing late-stage scaling activities for an early-stage startup (${anchor.stage}). Focus on customer discovery and MVP validation.`
        );
      }
    }
  }

  // 3. Check Domain / Vertical Consistency
  if (anchor.domain) {
    const domainTokens = anchor.domain
      .toLowerCase()
      .split(/[^a-z0-9\u0600-\u06ff]+/u)
      .filter((t) => t.length >= 4);

    if (domainTokens.length > 0) {
      // If proposed text talks heavily about an unrelated vertical without mentioning domain
      const unrelatedVerticals = [
        "cryptocurrency mining",
        "blockchain tokenomics",
        "heavy machinery",
        "oil and gas drilling",
      ];
      for (const uv of unrelatedVerticals) {
        if (lowerText.includes(uv) && !anchor.domain.toLowerCase().includes(uv)) {
          driftReasons.push(`Vertical Drift: Injected unrelated domain concepts (${uv}) into ${anchor.domain}.`);
        }
      }
    }
  }

  const drift_score = Math.min(1.0, driftReasons.length * 0.4);
  const has_drift = driftReasons.length > 0;

  const anchored_scope_reminder = `Pinned Context: [${anchor.name}] | Vertical: ${anchor.domain} | Target: ${anchor.target_customer} | Geography: ${anchor.geography || "Unrestricted"} | Stage: ${anchor.stage || "Early-stage"}.`;

  return {
    has_drift,
    drift_score: Number(drift_score.toFixed(2)),
    drift_reasons: driftReasons,
    anchored_scope_reminder,
  };
}

/**
 * Deterministic Zero-Tolerance Hallucination Interceptor:
 * Identifies ungrounded factual claims (numbers, market sizes, URLs) and
 * rewrites them from authoritative assertions into explicitly labeled hypotheses.
 */
export function enforceClaimGrounding(
  text: string,
  groundedEvidence: Array<{ claim: string; source_url?: string; grounding_status?: string | null }>
): ClaimGroundingCheck {
  const unsupported = findUnsupportedFactualClaims(text, groundedEvidence);
  const lines = text.split("\n");
  const sanitizedLines: string[] = [];
  const grounded: string[] = [];

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) {
      sanitizedLines.push(line);
      continue;
    }

    const isUnsupported = unsupported.some((u) => u.includes(trimmed) || trimmed.includes(u));

    if (isUnsupported) {
      // Convert ungrounded claim into an explicit hypothesis
      sanitizedLines.push(
        `⚠️ [فرضية تتطلب التحقق التجريبي / Unverified Hypothesis]: ${trimmed}`
      );
    } else {
      sanitizedLines.push(line);
      if (trimmed.length > 15 && claimHasUrlSupport(trimmed, groundedEvidence)) {
        grounded.push(trimmed);
      }
    }
  }

  return {
    is_valid: unsupported.length === 0,
    unsupported_claims: unsupported,
    grounded_claims: grounded,
    sanitized_output: sanitizedLines.join("\n"),
  };
}
