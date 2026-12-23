import { compareTs, normalizeKey, stagePosition, type StageStep } from "./tracks";
import { meetsGoThreshold } from "@/lib/utils";

export interface SuggestDecision {
  id: string;
  verdict: string;
  confidence: string;
  evidence_ids: string[];
  created_at: string;
}

export interface SuggestEvidence {
  id: string;
  evidence_type: string;
  strength: string;
  source_type?: string | null;
  source_url?: string | null;
  sample_size?: number | null;
}

export interface SuggestDismissal {
  from: string;
  to: string;
  rung4_count: number;
  created_at: string;
}

export interface SuggestInput {
  stage: string;
  track?: string | null;
  order: StageStep[];
  decisions: SuggestDecision[];
  evidence: SuggestEvidence[];
  rung4Count: number;
  rung4Ids: string[];
  dismissals: SuggestDismissal[];
  /** Threshold map of the active track (stage key → minimum rung-4 count). */
  thresholds: Record<string, number>;
}

export interface StageSuggestion {
  to: string;
  reason: string;
  refs: { decisionIds: string[]; evidenceIds: string[] };
}

/**
 * Pure hybrid-advancement rule engine. R1 (latest eligible Go) wins over R2
 * (independent primary-evidence threshold). A dismissal suppresses its
 * (from,to) pair until a newer eligible Go lands or evidence grows.
 * Off-track and final stages yield null (suggestions pause).
 */
export function suggestNextStage(input: SuggestInput): StageSuggestion | null {
  // Every venture stage has a different proof standard. A generic Go from the
  // validation memo must not imply PMF, model fit or scale readiness.
  if (input.track === "venture_journey") return null;
  const idx = stagePosition(input.order, input.stage);
  if (idx < 0 || idx >= input.order.length - 1) return null;
  const next = input.order[idx + 1];

  const dismissal = input.dismissals
    .filter(
      (d) =>
        normalizeKey(d.from) === normalizeKey(input.stage) &&
        normalizeKey(d.to) === normalizeKey(next.key),
    )
    .sort((a, b) => compareTs(b.created_at, a.created_at))[0];

  const gos = input.decisions
    .filter((d) => {
      if (d.verdict !== "go" || !["medium", "high"].includes(d.confidence)) return false;
      const linkedIds = new Set(d.evidence_ids);
      const linkedEvidence = input.evidence.filter(
        (e) => linkedIds.has(e.id) && e.evidence_type === "primary" &&
          (e.strength === "contact_shared" || e.strength === "commitment"),
      );
      return meetsGoThreshold(linkedEvidence.map((e) => ({
        strength: e.strength as "contact_shared" | "commitment",
        source_type: e.source_type ?? undefined,
        source_url: e.source_url ?? undefined,
        sample_size: e.sample_size ?? undefined,
      }))).eligible;
    })
    .sort((a, b) => compareTs(b.created_at, a.created_at));
  const latestGo = gos[0];

  if (
    latestGo &&
    (!dismissal || compareTs(latestGo.created_at, dismissal.created_at) > 0)
  ) {
    const linkedIds = new Set(latestGo.evidence_ids);
    const supportingEvidenceIds = input.evidence
      .filter((e) => linkedIds.has(e.id) && e.evidence_type === "primary" &&
        (e.strength === "contact_shared" || e.strength === "commitment"))
      .map((e) => e.id);
    return {
      to: next.key,
      reason: "قرار Go بثقة متوسطة أو عالية ومدعوم بأدلة أولية مستقلة يساند الانتقال للمرحلة التالية",
      refs: { decisionIds: [latestGo.id], evidenceIds: supportingEvidenceIds },
    };
  }

  const threshold = input.thresholds[normalizeKey(input.stage)] ?? Infinity;
  if (
    input.rung4Count >= threshold &&
    (!dismissal || input.rung4Count > dismissal.rung4_count)
  ) {
    return {
      to: next.key,
      reason: `عتبة الأدلة تحققت (${input.rung4Count}) للانتقال للمرحلة التالية`,
      refs: { decisionIds: [], evidenceIds: input.rung4Ids },
    };
  }

  return null;
}
