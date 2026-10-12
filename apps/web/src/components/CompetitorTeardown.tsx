// Competitor teardown card (spec §5.2). Server-safe. Renders nothing when
// the array is empty (synthesis failure → fail-soft, no placeholder).
// Accepted residual risk (spec §5.2): a field may display an LLM-invented
// URL (prompt-level guard only); verifier + evidence rows unaffected.

export interface CompetitorRow {
  name: string;
  positioning?: string;
  pricing_signal?: string;
  funding_signal?: string;
  feature_gap?: string;
  regional_fit?: string;
}

const DIMENSION_KEYS = [
  "positioning",
  "pricing_signal",
  "funding_signal",
  "feature_gap",
  "regional_fit",
] as const;

export function CompetitorTeardown({
  competitors,
  title,
  labels,
}: {
  competitors: CompetitorRow[] | null | undefined;
  title: string;
  labels: Record<(typeof DIMENSION_KEYS)[number], string>;
}) {
  if (!competitors || competitors.length === 0) return null;
  return (
    <section className="glass rounded-xl p-4 border border-white/5" data-testid="competitor-teardown">
      <h3 className="font-bold text-slate-200 text-sm mb-3">{title}</h3>
      <div className="space-y-3">
        {competitors.slice(0, 8).map((c, i) => (
          <div key={`${c.name}-${i}`} className="rounded-lg bg-white/5 p-3">
            <p className="text-sm font-semibold text-slate-200 mb-1">{c.name}</p>
            <dl className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-1">
              {DIMENSION_KEYS.map((key) =>
                c[key] ? (
                  <div key={key} className="text-xs">
                    <dt className="text-slate-500 inline">{labels[key]}: </dt>
                    <dd className="text-slate-400 inline">{c[key]}</dd>
                  </div>
                ) : null
              )}
            </dl>
          </div>
        ))}
      </div>
    </section>
  );
}
