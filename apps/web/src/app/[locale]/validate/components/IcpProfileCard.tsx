"use client";

import { useTranslations } from "next-intl";
import type { IcpProfile } from "@/lib/types";

export function IcpProfileCard({ profile }: { profile: IcpProfile }) {
  const tVal = useTranslations("validate");
  const dims: { id: "role" | "context" | "pain" | "workaround" | "authority"; value: string }[] = [
    { id: "role", value: profile.role_title },
    { id: "context", value: profile.context },
    { id: "pain", value: profile.pain },
    { id: "workaround", value: profile.workaround },
    { id: "authority", value: profile.buying_authority },
  ];
  const markets: { id: "tam" | "sam" | "som"; value: string; note?: string; method?: string }[] = [
    { id: "tam", value: profile.tam.value, note: profile.tam.source_url, method: profile.tam.calculation_method },
    { id: "sam", value: profile.sam.value, note: profile.sam.source_note, method: profile.sam.calculation_method },
    { id: "som", value: profile.som.value, note: profile.som.basis, method: profile.som.calculation_method },
  ];
  // Fail-soft: no source and no formula anywhere → insufficient evidence.
  const hasMarketGrounding = markets.some((m) => m.note || m.method);
  return (
    <div className="glass rounded-xl p-4 border border-white/5 animate-slide-up">
      <div className="flex items-center gap-2 mb-3 flex-wrap">
        <span className="text-sm font-bold text-slate-200">{profile.role_title}</span>
        {profile.preliminary && (
          <span className="badge text-xs text-yellow-400 bg-yellow-500/10 border border-yellow-500/30">
            {tVal("icp.preliminary")}
          </span>
        )}
      </div>
      <div className="space-y-2 mb-3">
        {dims.map((d) => (
          <div key={d.id} className="flex gap-2 text-sm">
            <span className="text-xs text-slate-500 uppercase tracking-wider shrink-0 w-28">{tVal(`icp.${d.id}`)}</span>
            <span className="text-sm text-slate-200">{d.value}</span>
          </div>
        ))}
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
        {markets.map((m) => (
          <div key={m.id} className="glass rounded-lg p-3">
            <div className="text-xs text-slate-500 mb-1">{tVal(`icp.${m.id}`)}</div>
            <div className="text-sm font-bold text-slate-100">{m.value}</div>
            {m.method && <div className="text-xs text-slate-400 mt-1">{m.method}</div>}
            {m.note && <div className="text-xs text-slate-500 mt-1 truncate">{m.note}</div>}
          </div>
        ))}
      </div>
      {!hasMarketGrounding && (
        <p className="text-xs text-slate-500 mt-2">{tVal("icp.insufficientEvidence")}</p>
      )}
    </div>
  );
}
