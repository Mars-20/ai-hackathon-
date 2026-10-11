// ── Product link chip (Taalam polish Task 5, DELTA-4) ─────────────────────
// Renders the first product URL preserved in `one_liner` (the ` 🔗 <url>`
// suffix) as a clickable link. Fail-soft: absent/unlinkable URL → null
// (never an empty link). Link text is the stored URL itself, so no new i18n
// copy is needed. Server-component safe (no hooks, no "use client").
import { extractProductUrls, toProductHref } from "@/lib/product-urls";

export function ProductLinkChip({
  text,
  className,
}: {
  text: string | null | undefined;
  className?: string;
}) {
  const first = extractProductUrls(text ?? "")[0];
  if (!first) return null;
  const href = toProductHref(first);
  if (!href) return null;
  const display = first.replace(/^https?:\/\//i, "").replace(/\/$/, "");
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className={
        className ??
        "inline-flex items-center gap-1 text-xs text-brand-400 hover:underline"
      }
    >
      <span aria-hidden="true">🔗</span> {display}
    </a>
  );
}
