"use client";

import { useCallback, useEffect, useState } from "react";
import { AlertTriangle, CheckCircle2, LoaderCircle, ShieldAlert } from "lucide-react";
import { useTranslations } from "next-intl";
import type { AppLocale } from "@/lib/i18n-path";

interface ErasureRequestView {
  id: string;
  requested_at: string;
  soft_deleted_at: string | null;
  hard_delete_due_at: string;
  status: "requested" | "soft_deleted" | "completed" | "confirmed";
  confirmation_recorded_at: string | null;
  completed_at: string | null;
  deleted_tables: string[];
}

interface WorkspaceErasurePanelProps {
  workspaceId: string | null;
  workspaceRole: string | null;
  locale: AppLocale;
}

export default function WorkspaceErasurePanel({
  workspaceId,
  workspaceRole,
  locale,
}: WorkspaceErasurePanelProps) {
  const t = useTranslations("workspaceErasure");
  const [requests, setRequests] = useState<ErasureRequestView[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [typedConfirmation, setTypedConfirmation] = useState("");
  const [error, setError] = useState<string | null>(null);
  const isOwner = workspaceRole === "owner";
  const active = requests.find((request) =>
    request.status === "requested" || request.status === "soft_deleted",
  );

  const loadRequests = useCallback(async () => {
    if (!workspaceId || !isOwner) return [];
    const response = await fetch(`/api/workspace/${encodeURIComponent(workspaceId)}/erasure`, {
      cache: "no-store",
    });
    if (!response.ok) throw new Error(t("loadFailed"));
    const payload = (await response.json()) as { requests?: ErasureRequestView[] };
    return payload.requests ?? [];
  }, [isOwner, t, workspaceId]);

  useEffect(() => {
    if (!workspaceId || !isOwner) return;
    let cancelled = false;
    void loadRequests().then((loadedRequests) => {
      if (!cancelled) {
        setRequests(loadedRequests);
        setError(null);
      }
    }).catch((cause: unknown) => {
      if (!cancelled) {
        setError(cause instanceof Error ? cause.message : t("loadFailed"));
      }
    }).finally(() => {
      if (!cancelled) setLoading(false);
    });
    return () => {
      cancelled = true;
    };
  }, [isOwner, loadRequests, t, workspaceId]);

  const submit = async () => {
    if (!workspaceId || typedConfirmation !== t("confirmationPhrase")) return;
    setSaving(true);
    setError(null);
    try {
      const response = await fetch(`/api/workspace/${encodeURIComponent(workspaceId)}/erasure`, {
        method: "POST",
      });
      const payload = (await response.json()) as ErasureRequestView & { error?: string };
      if (!response.ok) throw new Error(payload.error || t("requestFailed"));
      setShowConfirm(false);
      setTypedConfirmation("");
      setRequests((await loadRequests()) ?? []);
      setError(null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t("requestFailed"));
    } finally {
      setSaving(false);
    }
  };

  if (!workspaceId || !isOwner) return null;

  const date = (value: string) => new Intl.DateTimeFormat(locale, {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(value));

  return (
    <section className="rounded-2xl border border-rose-500/20 bg-slate-900/70 p-5 sm:p-6" aria-labelledby="workspace-erasure-title">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="flex gap-3">
          <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-rose-300" aria-hidden="true" />
          <div>
            <h2 id="workspace-erasure-title" className="font-semibold text-white">{t("title")}</h2>
            <p className="mt-1 max-w-2xl text-sm text-slate-300">{t("description")}</p>
            <p className="mt-2 text-xs text-slate-400">{t("retentionNotice")}</p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => { setError(null); setShowConfirm(true); }}
          disabled={Boolean(active) || loading || saving}
          className="shrink-0 rounded-lg border border-rose-400/40 bg-rose-950/40 px-4 py-2 text-sm font-semibold text-rose-100 transition hover:bg-rose-900/60 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {loading ? t("loading") : active ? t("requestPending") : t("requestButton")}
        </button>
      </div>

      {error && <p className="mt-3 text-sm text-rose-300" role="alert">{error}</p>}
      {active && (
        <div className="mt-4 flex items-start gap-2 rounded-lg border border-amber-400/20 bg-amber-950/20 p-3 text-sm text-amber-100" role="status">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <p>{t("pendingUntil", { date: date(active.hard_delete_due_at) })}</p>
        </div>
      )}
      {!active && ["completed", "confirmed"].includes(requests[0]?.status ?? "") && (
        <p className="mt-4 flex items-center gap-2 text-sm text-emerald-300" role="status">
          <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
          {t("completedAt", { date: date(requests[0].completed_at ?? requests[0].hard_delete_due_at) })}
        </p>
      )}
      {loading && <LoaderCircle className="sr-only" aria-label={t("loading")} />}

      {showConfirm && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/75 p-4" onMouseDown={(event) => { if (event.target === event.currentTarget && !saving) setShowConfirm(false); }}>
          <div role="dialog" aria-modal="true" aria-labelledby="erasure-confirm-title" className="w-full max-w-lg rounded-2xl border border-rose-400/30 bg-slate-950 p-6 shadow-2xl">
            <h3 id="erasure-confirm-title" className="text-lg font-bold text-white">{t("confirmTitle")}</h3>
            <p className="mt-3 text-sm leading-6 text-slate-300">{t("confirmDescription")}</p>
            <label htmlFor="erasure-confirm-phrase" className="mt-5 block text-sm font-medium text-slate-200">{t("confirmLabel", { phrase: t("confirmationPhrase") })}</label>
            <input
              id="erasure-confirm-phrase"
              autoFocus
              value={typedConfirmation}
              onChange={(event) => setTypedConfirmation(event.target.value)}
              autoComplete="off"
              className="mt-2 w-full rounded-lg border border-white/15 bg-slate-900 px-3 py-2 text-white outline-none focus:border-rose-300"
            />
            <div className="mt-6 flex flex-wrap justify-end gap-3">
              <button type="button" disabled={saving} onClick={() => setShowConfirm(false)} className="rounded-lg border border-white/15 px-4 py-2 text-sm text-slate-200 hover:bg-white/5 disabled:opacity-50">{t("cancel")}</button>
              <button
                type="button"
                onClick={() => void submit()}
                disabled={saving || typedConfirmation !== t("confirmationPhrase")}
                className="rounded-lg bg-rose-700 px-4 py-2 text-sm font-semibold text-white hover:bg-rose-600 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {saving ? t("submitting") : t("confirmButton")}
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
    }
