"use client";

import { useTranslations } from "next-intl";
import { ExternalLink } from "lucide-react";
import { STRENGTH_COLOR } from "@/lib/utils";
import type { Evidence } from "@/lib/types";

export function EvidenceCard({ e, idx }: { e: Evidence; idx: number }) {
  const tVal = useTranslations("validate");
  const strengthColor = STRENGTH_COLOR[e.strength];
  const strengthKey: Record<string, string> = {
    opinion: "strengthOpinion",
    intent: "strengthIntent",
    time_given: "strengthTimeGiven",
    contact_shared: "strengthContactShared",
    commitment: "strengthCommitment",
  };
  const strengthLabel = tVal(`assistant.errors.${strengthKey[e.strength] ?? "strengthOpinion"}`);
  return (
    <div
      className="glass rounded-xl p-4 border border-white/5 animate-slide-up"
      style={{ animationDelay: `${idx * 40}ms` }}
    >
      <div className="flex items-start gap-3">
        <div
          className="w-1.5 h-1.5 rounded-full mt-1.5 shrink-0"
          style={{ background: strengthColor }}
        />
        <div className="flex-1 min-w-0">
          <p className="text-sm text-slate-200 mb-2">{e.claim}</p>
          <div className="flex flex-wrap items-center gap-2">
            <span
              className="badge text-xs"
              style={{
                background: `${strengthColor}20`,
                color: strengthColor,
                border: `1px solid ${strengthColor}40`,
              }}
            >
              {strengthLabel}
            </span>
            <span className="text-xs text-slate-500 uppercase tracking-wider">
              {e.evidence_type}
            </span>
            {e.sample_size && e.sample_size > 1 && (
              <span className="text-xs text-slate-500">n={e.sample_size}</span>
            )}
            {(e.grounding_status === "unverified" ||
              e.grounding_status === "quarantined" ||
              (typeof e.grounding_status === "string" && e.grounding_status.trim() === "")) ? (
              <span className="badge text-xs text-yellow-400 bg-yellow-500/10 border border-yellow-500/30 ms-auto">
                Unverified — not evidence
              </span>
            ) : (
              e.source_url && (
                <a
                  href={e.source_url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="cite-link ms-auto"
                >
                  <ExternalLink className="w-3 h-3" />
                  {(() => {
                    try {
                      return new URL(e.source_url!).hostname.replace(/^www\./, "");
                    } catch {
                      return tVal("cards.source");
                    }
                  })()}
                </a>
              )
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
