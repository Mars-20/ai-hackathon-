"use client";

import { useState, useRef, useEffect } from "react";
import { useTranslations } from "next-intl";
import { Zap, ChevronDown, ChevronUp } from "lucide-react";
import { redactTracePayload } from "@/lib/skills-helpers";
import { formatMs, truncate } from "@/lib/utils";
import type { TraceEvent } from "@/lib/types";

export function TracePanel({ events }: { events: TraceEvent[] }) {
  const tVal = useTranslations("validate");
  const [expanded, setExpanded] = useState<string | null>(null);
  const bottomRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [events.length]);

  const actorColor: Record<string, string> = {
    router: "#748ffc",
    planner: "#9775fa",
    executor: "#74c0fc",
    verifier: "#ffa94d",
    tool: "#63e6be",
  };

  const getActorColor = (actor: string) => {
    for (const [k, v] of Object.entries(actorColor)) {
      if (actor.startsWith(k)) return v;
    }
    return "#94a3b8";
  };

  return (
    <div className="h-full flex flex-col">
      <div className="flex items-center justify-between px-4 py-3 border-b border-white/5">
        <div className="flex items-center gap-2">
          <Zap className="w-4 h-4 text-brand-400" />
          <span className="text-xs font-semibold text-slate-300">{tVal("trace.title")}</span>
          <span className="text-xs text-slate-500">{tVal("trace.countPattern", { count: events.length })}</span>
        </div>
      </div>
      <div className="flex-1 overflow-y-auto p-3 space-y-1.5 font-mono text-xs">
        {events.length === 0 && (
          <div className="text-slate-500 text-center py-8">{tVal("trace.waiting")}</div>
        )}
        {events.map((e) => {
          const color = getActorColor(e.actor);
          const isOpen = expanded === e.id;
          // Task 10: redact PII before render (defense-in-depth — the server
          // already redacts SSE trace payloads; never trust the wire).
          const payloadStr = JSON.stringify(redactTracePayload(e.payload), null, 2);
          return (
            <div
              key={e.id}
              className="rounded-lg glass overflow-hidden border-s-2"
              style={{ borderInlineStartColor: color }}
            >
              <button
                onClick={() => setExpanded(isOpen ? null : e.id)}
                className="w-full flex items-center gap-2 px-3 py-2 text-start hover:bg-white/5 transition-colors"
              >
                <span style={{ color }} className="font-semibold text-xs shrink-0">
                  {e.actor.replace("skill:", "")}
                </span>
                <span className="text-slate-500 shrink-0">/</span>
                <span className="text-slate-300 truncate">{e.event_type}</span>
                {e.latency_ms !== undefined && (
                  <span className="ms-auto text-slate-500 shrink-0">{formatMs(e.latency_ms)}</span>
                )}
                {isOpen ? (
                  <ChevronUp className="w-3 h-3 text-slate-500 shrink-0" />
                ) : (
                  <ChevronDown className="w-3 h-3 text-slate-500 shrink-0" />
                )}
              </button>
              {isOpen && (
                <div className="px-3 pb-3">
                  <pre className="text-slate-400 text-xs overflow-x-auto whitespace-pre-wrap max-h-48">
                    {truncate(payloadStr, 1500)}
                  </pre>
                </div>
              )}
            </div>
          );
        })}
        <div ref={bottomRef} />
      </div>
    </div>
  );
}
