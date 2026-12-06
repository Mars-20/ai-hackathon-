"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { FlaskConical, ArrowRight, Brain, BookmarkPlus, AlertTriangle, RotateCcw, Check, Undo2, LayoutGrid, Download, CheckCircle2, Clock, Ban, Loader2, ShieldAlert, Globe, Users } from "lucide-react";
import { stripLocale, withLocale } from "@/lib/i18n-path";
import { UNDONE_SUFFIX, shapePersistedToolCard, deterministicTableOf, DETERMINISTIC_TABLE_ROW_CAP } from "@/lib/assistant/cards";
import type { DeterministicPayload } from "@/lib/assistant/cards";
import type { ToolCard } from "@/lib/assistant/types";

// Action cards (§8) built from SSE `tool` events / persisted tool rows:
// run_validation + open_project carry a real /validate deep link; the
// experiment + memory tools render as status tiles (no fabricated URLs).
//
// Project C: cards are interactive. Failed cards offer Retry, destructive
// proposal cards offer Confirm, and additive memory/experiment cards offer
// Undo — all via POST /api/assistant/tools. The server re-validates
// ownership + args on every call; the panel applies the returned card via
// onCardUpdate so live + persisted views stay in sync.

const ICONS: Record<string, typeof Brain> = {
  save_memory: BookmarkPlus,
  create_experiment: FlaskConical,
  update_experiment: FlaskConical,
  run_validation: Brain,
  open_project: Brain,
  plan_task: CheckCircle2,
  update_task_step: Clock,
  stress_test_thesis: ShieldAlert,
  audit_landing_page: Globe,
  simulate_customer_panel: Users,
  // Deterministic card statuses (Task 4 wire). `compare` reuses LayoutGrid:
  // compare payloads render as data tables and lucide offers no dedicated
  // compare glyph in the icon set used here.
  success: CheckCircle2,
  failed: AlertTriangle,
  running: Loader2,
  pending: Clock,
  blocked: Ban,
  compare: LayoutGrid,
};

const UNDOABLE = new Set(["save_memory", "create_experiment"]);

type CardAction = "retry" | "confirm" | "undo";

export function toolCardFromRow(
  toolName: string | null,
  content: string,
  messageId?: string,
  // Persisted `tool_args` cell (Task 6a I1): rows written after the carrier
  // land here pack the server-computed payload under the reserved key, so
  // history reload recovers the table/code block instead of summary-only.
  // Legacy rows (plain args, null) yield no payload — same output as before.
  toolArgs?: unknown
): ToolCard | null {
  if (!toolName) return null;
  // shapePersistedToolCard is client-safe (pure): same markers as the live
  // path plus the I1 carrier recovered from the persisted tool_args cell.
  const shaped = shapePersistedToolCard(toolName, content, messageId, toolArgs);
  return {
    tool: shaped.tool,
    result_summary: shaped.result_summary,
    ...(shaped.url ? { url: shaped.url } : {}),
    ...(shaped.error ? { error: true } : {}),
    ...(shaped.messageId ? { messageId: shaped.messageId } : {}),
    ...(shaped.needsConfirm ? { needsConfirm: true as const } : {}),
    ...(shaped.undone ? { undone: true as const } : {}),
    ...(shaped.deterministic ? { deterministic: shaped.deterministic } : {}),
  };
}

type ActionFailureKey =
  | "actions.failedPrefix"
  | "actions.denied.notAvailable"
  | "actions.denied.blockedSecret"
  | "actions.denied.tooManyCalls"
  | "actions.denied.invalidArguments"
  | "actions.denied.quotaUnavailable"
  | "actions.denied.quotaExhausted";

const DENIED_SUMMARY_MAP: Array<[RegExp, ActionFailureKey]> = [
  [/not available yet/, "actions.denied.notAvailable"],
  [/blocked secret/, "actions.denied.blockedSecret"],
  [/too many tool calls/, "actions.denied.tooManyCalls"],
  [/invalid tool arguments/, "actions.denied.invalidArguments"],
  [/quota check unavailable/, "actions.denied.quotaUnavailable"],
  [/family quota exhausted/, "actions.denied.quotaExhausted"],
];

/** Translate the human-readable portion of a persisted "Action failed: <reason>" summary.
 * Keeps the English wire form intact for card re-parsing (FAILED_PREFIX regex). */
function localizeResultSummary(
  summary: string,
  locale: string,
  translate: (key: ActionFailureKey) => string,
): string {
  if (locale !== "ar") return summary;
  const FAILED_EN = "Action failed:";
  if (!summary.startsWith(FAILED_EN)) return summary;
  const reason = summary.slice(FAILED_EN.length).trim();
  for (const [pattern, key] of DENIED_SUMMARY_MAP) {
    if (pattern.test(reason)) return `${translate("actions.failedPrefix")}: ${translate(key)}`;
  }
  // Fallback: generic Arabic prefix + original reason (machine text)
  return `${translate("actions.failedPrefix")}: ${reason}`;
}

interface ServerCard {
  tool: string;
  result_summary: string;
  url?: string;
  error?: boolean;
  needs_confirm?: boolean;
  message_id: string;
  deterministic?: DeterministicPayload;
}

function toToolCard(raw: ServerCard): ToolCard {
  return {
    tool: raw.tool,
    result_summary: raw.result_summary,
    ...(raw.url ? { url: raw.url } : {}),
    ...(raw.error ? { error: true } : {}),
    ...(raw.needs_confirm ? { needsConfirm: true as const } : {}),
    ...(raw.deterministic ? { deterministic: raw.deterministic } : {}),
    messageId: raw.message_id,
  };
}

export default function ActionCards({
  cards,
  onCardUpdate,
}: {
  cards: ToolCard[];
  onCardUpdate?: (index: number, card: ToolCard) => void;
}) {
  // Same dual-context constraint as AssistantPanel (page + root float
  // widget): locale comes from the pathname, never useLocale().
  // Hooks before the empty early-return (rules-of-hooks).
  const pathname = usePathname();
  const cardLocale = stripLocale(pathname ?? "/").locale ?? "en";
  const tActions = useTranslations("assistant");
  const [busyIdx, setBusyIdx] = useState<number | null>(null);
  const [failedIdx, setFailedIdx] = useState<{ i: number; msg: string } | null>(null);
  if (cards.length === 0) return null;

  async function runAction(i: number, card: ToolCard, action: CardAction) {
    if (!card.messageId || busyIdx !== null) return;
    setBusyIdx(i);
    setFailedIdx(null);
    try {
      const res = await fetch("/api/assistant/tools", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, message_id: card.messageId }),
      });
      const body = (await res.json().catch(() => null)) as
        | { card: ServerCard }
        | { undone: boolean; tool: string }
        | { error: string; code: string }
        | null;
      if (!res.ok || !body) {
        const code =
          body && "code" in body && typeof body.code === "string" ? body.code : `HTTP_${res.status}`;
        throw new Error(code);
      }
      if ("undone" in body && body.undone) {
        onCardUpdate?.(i, {
          ...card,
          result_summary: `${card.result_summary}${UNDONE_SUFFIX}`,
          undone: true,
        });
      } else if ("card" in body) {
        onCardUpdate?.(i, toToolCard(body.card));
      } else {
        throw new Error("BAD_RESPONSE");
      }
    } catch (e) {
      setFailedIdx({ i, msg: e instanceof Error ? e.message : "FAILED" });
    } finally {
      setBusyIdx(null);
    }
  }

  return (
    <div className="assistant-cards flex flex-col gap-2 mt-2">
      {cards.map((card, i) => {
        const Icon = ICONS[card.tool] ?? Brain;
        const busy = busyIdx === i;
        // Deterministic (server-computed) error cards never offer Retry —
        // there is nothing non-deterministic to re-attempt (spec §3 wire).
        const showRetry = card.error && !card.undone && !card.deterministic && card.messageId;
        const showConfirm = card.needsConfirm && card.messageId;
        const showUndo =
          !card.error && !card.needsConfirm && !card.undone && card.messageId && UNDOABLE.has(card.tool);
        const detTable = deterministicTableOf(card.deterministic);
        const hasDetBlock = Boolean(
          card.deterministic?.code ?? detTable ?? card.deterministic?.filename
        );
        const isCardLink = Boolean(card.url && !showConfirm);
        const detDownloadHref = card.deterministic?.downloadUrl ?? card.url;
        const detNode = hasDetBlock && card.deterministic ? (
          <div className="flex flex-col gap-1.5 min-w-0">
            {card.deterministic.code ? (
              <pre
                dir="ltr"
                className="text-[11px] leading-relaxed font-mono text-slate-200 bg-black/30 rounded-lg px-2.5 py-2 overflow-x-auto whitespace-pre-wrap break-words"
              >
                {card.deterministic.code}
              </pre>
            ) : null}
            {detTable ? (
              detTable.rows.length === 0 ? (
                <p className="text-[11px] text-slate-400 px-0.5">
                  {tActions("toolTableEmpty")}
                </p>
              ) : (
                <div className="overflow-x-auto rounded-lg border border-white/5">
                  <table className="w-full text-[11px] text-slate-300">
                    {detTable.columns.length > 0 ? (
                      <thead>
                        <tr className="text-slate-400 border-b border-white/5">
                          {detTable.columns.map((c, ci) => (
                            <th key={ci} className="text-start font-medium px-2 py-1.5 whitespace-nowrap">
                              {c}
                            </th>
                          ))}
                        </tr>
                      </thead>
                    ) : null}
                    <tbody>
                      {detTable.rows.slice(0, DETERMINISTIC_TABLE_ROW_CAP).map((row, ri) => (
                        <tr key={ri} className="border-b border-white/5 last:border-0">
                          {row.map((cell, ci) => (
                            <td key={ci} className="px-2 py-1.5 align-top break-words max-w-[220px]">
                              {cell}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  {detTable.rows.length > DETERMINISTIC_TABLE_ROW_CAP ? (
                    <p className="text-[11px] text-slate-400 px-2 py-1">
                      {tActions("toolTableMore", {
                        count: detTable.rows.length - DETERMINISTIC_TABLE_ROW_CAP,
                      })}
                    </p>
                  ) : null}
                </div>
              )
            ) : null}
            {card.deterministic.filename ? (
              detDownloadHref && !isCardLink ? (
                <a
                  href={detDownloadHref}
                  download={card.deterministic.filename}
                  className="shrink-0 inline-flex items-center gap-1.5 rounded-lg border border-white/10 px-2 py-1 text-[11px] text-slate-300 hover:bg-white/5 self-start max-w-full"
                >
                  <Download className="w-3 h-3 shrink-0" />
                  <span className="truncate">{card.deterministic.filename}</span>
                </a>
              ) : (
                <span className="shrink-0 inline-flex items-center gap-1.5 rounded-lg border border-white/10 px-2 py-1 text-[11px] text-slate-300 self-start max-w-full">
                  <Download className="w-3 h-3 shrink-0" />
                  <span className="truncate">{card.deterministic.filename}</span>
                </span>
              )
            ) : null}
          </div>
        ) : null;
        const inner = (
          <>
            {card.error ? (
              <AlertTriangle className="w-4 h-4 text-yellow-400 shrink-0" />
            ) : (
              <Icon className="w-4 h-4 text-brand-400 shrink-0" />
            )}
            <span className="flex-1 min-w-0 text-xs text-slate-300">
              {localizeResultSummary(card.result_summary, cardLocale, (key) => tActions(key))}
            </span>
            {showRetry && (
              <button
                type="button"
                disabled={busy}
                onClick={() => void runAction(i, card, "retry")}
                className="shrink-0 inline-flex items-center gap-1 rounded-lg border border-yellow-500/30 px-2 py-1 text-[11px] text-yellow-300 hover:bg-yellow-500/10 disabled:opacity-50"
              >
                <RotateCcw className="w-3 h-3" />
                {busy ? "…" : tActions("actions.retry")}
              </button>
            )}
            {showConfirm && (
              <button
                type="button"
                disabled={busy}
                onClick={() => void runAction(i, card, "confirm")}
                className="shrink-0 inline-flex items-center gap-1 rounded-lg border border-brand-500/40 px-2 py-1 text-[11px] text-brand-300 hover:bg-brand-500/10 disabled:opacity-50"
              >
                <Check className="w-3 h-3" />
                {busy ? "…" : tActions("actions.confirm")}
              </button>
            )}
            {showUndo && (
              <button
                type="button"
                disabled={busy}
                onClick={() => void runAction(i, card, "undo")}
                className="shrink-0 inline-flex items-center gap-1 rounded-lg border border-white/10 px-2 py-1 text-[11px] text-slate-400 hover:bg-white/5 disabled:opacity-50"
              >
                <Undo2 className="w-3 h-3" />
                {busy ? "…" : tActions("actions.undo")}
              </button>
            )}
            {card.url && <ArrowRight className="w-3.5 h-3.5 text-slate-500 rtl:rotate-180 shrink-0" />}
          </>
        );
        const cls =
          "rounded-xl px-3 py-2.5 flex gap-2.5 border " +
          (hasDetBlock ? "flex-col items-stretch " : "items-center ") +
          (card.error
            ? "glass border-yellow-500/20"
            : "glass glass-hover border-white/5");
        const fail = failedIdx && failedIdx.i === i ? failedIdx.msg : null;
        const body = hasDetBlock ? (
          <>
            <div className="flex items-center gap-2.5 w-full">{inner}</div>
            {detNode}
          </>
        ) : (
          inner
        );
        const node = card.url && !showConfirm ? (
          <Link key={`${card.tool}-${i}`} href={card.url.startsWith("/") ? withLocale(card.url, cardLocale) : card.url} className={cls}>
            {body}
          </Link>
        ) : (
          <div key={`${card.tool}-${i}`} className={cls}>
            {body}
          </div>
        );
        return (
          <div key={`card-${i}`}>
            {node}
            {fail && (
              <p className="text-[11px] text-yellow-400/80 mt-1 px-1">
                {tActions("actions.actionFailed", { code: fail })}
              </p>
            )}
          </div>
        );
      })}
    </div>
  );
}
