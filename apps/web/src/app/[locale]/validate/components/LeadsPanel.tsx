"use client";

import { useTranslations } from "next-intl";
import { ExternalLink } from "lucide-react";
import type { ApolloLead } from "@/lib/apollo";

export type DisplayLead = ApolloLead & {
  phone?: string | null;
  website?: string | null;
  source?: string;
  evidenceTier?: string;
};

export function LeadsPanel({ leads, message }: { leads: DisplayLead[]; message?: string | null }) {
  const tVal = useTranslations("validate");
  if (leads.length === 0) return null;
  return (
    <div className="space-y-3">
      {message && (
        <p className="text-xs text-slate-400 p-3 glass rounded-xl border-s-2 border-green-500/50">
          {message}
        </p>
      )}
      <div className="grid sm:grid-cols-2 gap-2">
        {leads.map((lead) => (
          <div key={lead.id} className="glass rounded-xl p-4 border border-white/5">
            <div className="font-bold text-slate-200 text-sm mb-0.5">{lead.name}</div>
            <div className="text-xs text-slate-400 mb-1">
              {lead.title}{lead.company ? ` · ${lead.company}` : ""}
            </div>
            <div className="flex flex-wrap gap-2 text-xs text-slate-500">
              {lead.email && <span>✉️ {lead.email}</span>}
              {lead.linkedin_url &&
                (/^https?:\/\//i.test(lead.linkedin_url) ? (
                  <a href={lead.linkedin_url} target="_blank" rel="noopener noreferrer" className="cite-link">
                    <ExternalLink className="w-3 h-3" />
                    LinkedIn
                  </a>
                ) : (
                  <span className="max-w-full truncate">{lead.linkedin_url}</span>
                ))}
              {lead.phone && (
                <a href={`tel:${lead.phone}`} className="cite-link">
                  📞 {lead.phone}
                </a>
              )}
              {lead.website &&
                (/^https?:\/\//i.test(lead.website) ? (
                  <a href={lead.website} target="_blank" rel="noopener noreferrer" className="cite-link max-w-full truncate">
                    <ExternalLink className="w-3 h-3 shrink-0" />
                    <span className="truncate">{lead.website}</span>
                  </a>
                ) : (
                  <span className="max-w-full truncate">{lead.website}</span>
                ))}
              {(lead.source === "wikidata" || lead.source === "osm") && (
                <span className="badge text-xs capitalize">
                  {lead.source} · {lead.evidenceTier ?? "unverified"}
                </span>
              )}
              {[lead.city, lead.country].filter(Boolean).join(", ") && (
                <span>📍 {[lead.city, lead.country].filter(Boolean).join(", ")}</span>
              )}
            </div>
            {lead.headline && (
              <p className="text-xs text-slate-500 mt-2 line-clamp-2">{lead.headline}</p>
            )}
          </div>
        ))}
      </div>
      <p className="text-xs text-slate-500">
        {tVal("leads.notice")}
      </p>
    </div>
  );
}
