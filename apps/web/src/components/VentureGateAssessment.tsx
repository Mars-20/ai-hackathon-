"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import { withLocale, type AppLocale } from "@/lib/i18n-path";
import { VENTURE_JOURNEY } from "@/lib/progress/venture-gates";

interface EvidenceItem {
  id: string;
  claim: string;
  evidence_type: string;
  strength: string;
  source_type: string | null;
}

interface GateCheck {
  criterion_key: string;
  dimension: "desirability" | "feasibility" | "viability" | "resilience";
  evidence_rule: "primary" | "behavior" | "commitment" | "measured";
  required: true;
  assessment: {
    status: "pending" | "testing" | "passed" | "needs_work";
    planned_experiment: string;
    due_date: string | null;
    target: string;
    observed: string;
    rationale: string;
    evidence_ids: string[];
  };
  evidence: EvidenceItem[];
}

interface GatePayload {
  stage: string;
  criteria: GateCheck[];
}

export function VentureGateAssessment({
  startupId,
  stage,
  onStageChange,
}: {
  startupId: string;
  stage: string;
  onStageChange?: (to: string) => void;
}) {
  const t = useTranslations("validate.stage");
  const locale = useLocale() as AppLocale;
  const [payload, setPayload] = useState<GatePayload | null>(null);
  const [drafts, setDrafts] = useState<Record<string, GateCheck["assessment"]>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch(`/api/startups/${encodeURIComponent(startupId)}/stage/gates`, { cache: "no-store" });
      if (!res.ok) throw new Error(res.status === 503 ? "unavailable" : "loadFailed");
      const next = await res.json() as GatePayload;
      setPayload(next);
      setDrafts(Object.fromEntries(next.criteria.map((c) => [c.criterion_key, { ...c.assessment }])));
      setError(null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "loadFailed");
    }
  }, [startupId]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(`/api/startups/${encodeURIComponent(startupId)}/stage/gates`, { cache: "no-store" });
        if (!res.ok) throw new Error(res.status === 503 ? "unavailable" : "loadFailed");
        const next = await res.json() as GatePayload;
        if (cancelled) return;
        setPayload(next);
        setDrafts(Object.fromEntries(next.criteria.map((c) => [c.criterion_key, { ...c.assessment }])));
        setError(null);
      } catch (cause) {
        if (!cancelled) setError(cause instanceof Error ? cause.message : "loadFailed");
      }
    })();
    return () => { cancelled = true; };
  }, [startupId, stage]);

  const allPassed = !!payload?.criteria.length && payload.criteria.every((c) => {
    const draft = drafts[c.criterion_key] ?? c.assessment;
    const persisted = c.assessment;
    return persisted.status === "passed" && draft.status === "passed" &&
      persisted.planned_experiment === draft.planned_experiment && persisted.due_date === draft.due_date &&
      persisted.target === draft.target && persisted.observed === draft.observed && persisted.rationale === draft.rationale &&
      JSON.stringify(persisted.evidence_ids) === JSON.stringify(draft.evidence_ids) &&
      draft.planned_experiment.trim().length > 0 && !!draft.due_date &&
      draft.target.trim().length > 0 && draft.observed.trim().length > 0 &&
      draft.rationale.trim().length > 0 && draft.evidence_ids.some((id) => c.evidence.some((e) => e.id === id));
  });

  function update(key: string, patch: Partial<GateCheck["assessment"]>) {
    setDrafts((current) => ({
      ...current,
      [key]: { ...current[key], ...patch },
    }));
  }

  async function save(check: GateCheck) {
    const assessment = drafts[check.criterion_key] ?? check.assessment;
    setBusy(check.criterion_key);
    setError(null);
    try {
      const res = await fetch(`/api/startups/${encodeURIComponent(startupId)}/stage/gates`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ checks: [{ criterion_key: check.criterion_key, ...assessment }] }),
      });
      if (!res.ok) {
        const result = await res.json().catch(() => ({})) as { error?: string };
        throw new Error(result.error ?? "saveFailed");
      }
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "saveFailed");
    } finally {
      setBusy(null);
    }
  }

  async function advance() {
    if (!payload) return;
    const index = VENTURE_JOURNEY.findIndex((step) => step.key === payload.stage);
    const to = VENTURE_JOURNEY[index + 1]?.key;
    if (!to) return;
    setBusy("advance");
    setError(null);
    try {
      const res = await fetch(`/api/startups/${encodeURIComponent(startupId)}/stage`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ to }),
      });
      if (!res.ok) {
        const result = await res.json().catch(() => ({})) as { error?: string };
        throw new Error(result.error ?? "advanceFailed");
      }
      onStageChange?.(to);
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "advanceFailed");
    } finally {
      setBusy(null);
    }
  }

  if (!payload) {
    return (
      <div className="mt-4 rounded-xl p-4 bg-white/[0.03] border border-white/10">
        {error ? <p className="text-xs text-amber-300">{t("errors.storage")}</p> : <p className="text-xs text-slate-400">{t("loading")}</p>}
      </div>
    );
  }

  return (
    <div className="mt-4 space-y-3" data-testid="venture-gate-assessment">
      <div className="rounded-xl p-4 bg-white/[0.03] border border-white/10">
        <h4 className="text-sm font-bold text-slate-100">{t(`gates.${payload.stage}.title`)}</h4>
        <p className="mt-1 text-xs text-slate-400">{t("gates.intro")}</p>
      </div>
      {payload.criteria.map((check) => {
        const draft = drafts[check.criterion_key] ?? check.assessment;
        return (
          <section key={check.criterion_key} className="rounded-xl p-4 bg-white/[0.03] border border-white/10">
            <div className="flex flex-wrap items-center gap-2 mb-2">
              <h5 className="text-sm font-semibold text-slate-100">{t(`criteria.${check.criterion_key}.title`)}</h5>
              <span className="text-[10px] px-2 py-0.5 rounded-full bg-white/5 text-slate-400">{t(`dimensions.${check.dimension}`)}</span>
            </div>
            <p className="text-xs text-slate-400 mb-3">{t(`criteria.${check.criterion_key}.help`)}</p>
            <div className="grid gap-2 sm:grid-cols-[1fr_12rem] mb-2">
              <label className="text-xs text-slate-400">
                {t("planLabel")}
                <textarea value={draft.planned_experiment} onChange={(e) => update(check.criterion_key, { planned_experiment: e.target.value, status: "testing" })} className="mt-1 w-full min-h-16 rounded-lg bg-slate-950/50 border border-white/10 p-2 text-slate-200" maxLength={2000} />
              </label>
              <label className="text-xs text-slate-400">
                {t("dueDateLabel")}
                <input type="date" value={draft.due_date ?? ""} onChange={(e) => update(check.criterion_key, { due_date: e.target.value || null, status: "testing" })} className="mt-1 w-full rounded-lg bg-slate-950/50 border border-white/10 p-2 text-slate-200" />
                <span className="block mt-1 text-[10px]">{t("ownerOnSave")}</span>
              </label>
            </div>
            <div className="grid gap-2 sm:grid-cols-2">
              <label className="text-xs text-slate-400">
                {t("targetLabel")}
                <textarea value={draft.target} onChange={(e) => update(check.criterion_key, { target: e.target.value, status: "testing" })} className="mt-1 w-full min-h-16 rounded-lg bg-slate-950/50 border border-white/10 p-2 text-slate-200" maxLength={2000} />
              </label>
              <label className="text-xs text-slate-400">
                {t("observedLabel")}
                <textarea value={draft.observed} onChange={(e) => update(check.criterion_key, { observed: e.target.value, status: "testing" })} className="mt-1 w-full min-h-16 rounded-lg bg-slate-950/50 border border-white/10 p-2 text-slate-200" maxLength={2000} />
              </label>
            </div>
            <label className="block mt-2 text-xs text-slate-400">
              {t("rationaleLabel")}
              <textarea value={draft.rationale} onChange={(e) => update(check.criterion_key, { rationale: e.target.value, status: "testing" })} className="mt-1 w-full min-h-16 rounded-lg bg-slate-950/50 border border-white/10 p-2 text-slate-200" maxLength={2000} />
            </label>
            <div className="mt-3">
              <div className="text-xs text-slate-400 mb-1">{t(`evidenceRules.${check.evidence_rule}`)}</div>
              {check.evidence.length === 0 ? (
                <p className="text-xs text-amber-300">
                  {t("noEligibleEvidence")} <Link className="underline" href={withLocale("/validate", locale)}>{t("addEvidence")}</Link>
                </p>
              ) : (
                <div className="max-h-40 overflow-y-auto space-y-1">
                  {check.evidence.map((item) => (
                    <label key={item.id} className="flex items-start gap-2 text-xs text-slate-300 p-2 rounded-lg hover:bg-white/5">
                      <input type="checkbox" checked={draft.evidence_ids.includes(item.id)} onChange={(e) => update(check.criterion_key, {
                        evidence_ids: e.target.checked ? [...draft.evidence_ids, item.id] : draft.evidence_ids.filter((id) => id !== item.id),
                        status: draft.status === "passed" && !e.target.checked ? "testing" : draft.status,
                      })} className="mt-0.5 accent-emerald-400" />
                      <span className="min-w-0">{item.claim}<span className="ms-1 text-slate-500">({item.strength})</span></span>
                    </label>
                  ))}
                </div>
              )}
            </div>
            <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
              <select value={draft.status} onChange={(e) => update(check.criterion_key, { status: e.target.value as GateCheck["assessment"]["status"] })} className="rounded-lg bg-slate-950 border border-white/10 px-2 py-1.5 text-xs text-slate-200">
                {["pending", "testing", "needs_work", "passed"].map((status) => <option key={status} value={status}>{t(`statuses.${status}`)}</option>)}
              </select>
              <button type="button" disabled={busy !== null} onClick={() => save(check)} className="rounded-lg px-3 py-1.5 text-xs font-semibold bg-white/10 text-slate-100 hover:bg-white/15 disabled:opacity-50">
                {busy === check.criterion_key ? t("saving") : t("saveAssessment")}
              </button>
            </div>
          </section>
        );
      })}
      {payload.stage === "mature" && <div className="rounded-xl p-4 border border-amber-500/20 bg-amber-500/5 text-xs text-amber-100"><strong>{t("exitDecision.title")}</strong><p className="mt-1 text-amber-100/70">{t("exitDecision.body")}</p></div>}
      {error && <p role="alert" className="text-xs text-red-300">{t("errors.action")}</p>}
      {allPassed && (payload.stage !== "mature") && (
        <div className="flex justify-end">
          <button type="button" data-testid="venture-gate-advance" disabled={busy !== null} onClick={advance} className="rounded-lg px-4 py-2 text-xs font-bold bg-brand-500 text-white disabled:opacity-50">
            {busy === "advance" ? t("saving") : t("advance")}
          </button>
        </div>
      )}
    </div>
  );
}
