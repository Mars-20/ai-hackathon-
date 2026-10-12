// Exact replica of agent route.ts:111-122 semantics (single owner of prompt
// wrapping; prompt.ts must NOT re-wrap). Per-field cap so one huge field
// cannot crowd out the rest of the prompt.

export const UNTRUSTED_FIELD_CHARS = 500;

export function truncateField(s: string, max: number = UNTRUSTED_FIELD_CHARS): string {
  return s.length <= max ? s : s.slice(0, max - 3) + "...";
}

// Wrap user-controlled content so the model can tell instructions apart from
// untrusted data. Tags are the boundary: inner text is kept raw (no inner
// escaping), same posture as the agent route.
export function toUntrusted(s: string): string {
  return `<untrusted>${truncateField(s)}</untrusted>`;
}

// Task 6c Step-1: HTML-escape tool-result text for the SSE wire so a result
// containing "a > b && c < d" renders escaped (&gt;/&lt;/&amp;) and the raw
// sequence is absent. Entity order matters: & first, then < > " '.
export function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

// Task 6c Step-1: sanctioned quote-verbatim path. Direct evidence/memory
// quotes must NOT be truncated mid-quote (no 500-char cap, no ellipsis).
// This is the explicit exception to the Step-3 toUntrustedField rule:
// quotes bypass truncation by design so citations stay exact.
//
// Task C pin (sanctioned shape — do not "fix" without a spec change):
// the route composes toUntrusted(truncateField(sanitize…)), so the outer
// toUntrusted re-cap is intentionally a no-op on already-capped spans,
// and quoteVerbatim is intentionally the identity. companion-pure.test.ts
// pins both exact spans so silent drift fails loudly.
export function quoteVerbatim(span: string): string {
  return span;
}
