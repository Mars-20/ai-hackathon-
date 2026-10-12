// Market sizing basis card (spec §5.1b). Imported only by the client
// validate page (ProductLinkChip precedent: no "use client" directive needed
// — it joins the client graph transitively). Renders nothing when the
// synthesis field is absent (fail-soft, no placeholder).
import { useTranslations } from "next-intl";
import { pickCalculationMethod } from "@/lib/market-sizing";

export function MarketSizingNote({
  sizing,
}: {
  sizing: {
    tam?: { calculation_method?: string; value?: string };
    sam?: { calculation_method?: string; value?: string };
    som?: { calculation_method?: string; value?: string };
  } | null | undefined;
}) {
  // NOTE: namespace is "validate" (not "results.marketSizing") — there is no
  // top-level `results` object in messages/*.json; all page copy lives under
  // validate.results.* like every other card on this page.
  const t = useTranslations("validate");
  const method = pickCalculationMethod(sizing);
  if (!method) return null;
  const parts = method.split(/(https?:\/\/[^\s)]+)/g);
  return (
    <section className="glass rounded-xl p-4 border border-white/5" data-testid="market-sizing-note">
      <h3 className="font-bold text-slate-200 text-sm mb-2">{t("results.marketSizing.title")}</h3>
      <p className="text-xs text-slate-400 leading-relaxed">
        {parts.map((part, i) =>
          /^https?:\/\//.test(part) ? (
            <a
              key={i}
              href={part}
              target="_blank"
              rel="noopener noreferrer"
              className="text-brand-400 hover:underline break-all"
            >
              {part.replace(/^https?:\/\//i, "").replace(/\/$/, "")}
            </a>
          ) : (
            <span key={i}>{part}</span>
          )
        )}
      </p>
    </section>
  );
}
