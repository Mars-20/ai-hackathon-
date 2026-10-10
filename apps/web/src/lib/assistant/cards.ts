// Client-safe action-card shaping (no server imports): proposal/undone
// markers live here so both the server (which writes them into persisted
// tool rows) and ActionCards (which renders them) share one definition.

/** Prefix marking a tool row as an unconfirmed destructive proposal. */
export const PROPOSED_ACTION_PREFIX = "PROPOSED_ACTION: ";

/** Suffix marking a tool row as reverted via undo. */
export const UNDONE_SUFFIX = " (undone)";

export interface ShapedToolCard {
  tool: string;
  result_summary: string;
  url?: string;
  error?: boolean;
  messageId?: string;
  needsConfirm?: boolean;
  undone?: boolean;
  deterministic?: DeterministicPayload;
}

/**
 * Server-computed card payload (Task 4 wire). The server pushes it raw on
 * SSE `tool` events / tool-action `card` responses; the client shapes it
 * through here and ActionCards renders it. Two table carriers are accepted:
 * the nested `table: {columns, rows}` form (spec §3/§4) and the flat
 * `kind: "table"` + `columns`/`rows` form (see deterministicTableOf).
 * `excluded_count` is NOT a wire field — it rides prose + trace only.
 */
export interface DeterministicPayload {
  kind?: string;
  code?: string;
  table?: DeterministicTable;
  columns?: string[];
  rows?: string[][];
  filename?: string;
  downloadUrl?: string;
}

export interface DeterministicTable {
  columns: string[];
  rows: string[][];
}

/** Max deterministic table rows rendered on a tool card (overflow → +N more). */
export const DETERMINISTIC_TABLE_ROW_CAP = 25;

/**
 * Normalize the two deterministic table carriers to one shape. Returns
 * undefined when the payload carries no table.
 */
export function deterministicTableOf(
  det: DeterministicPayload | undefined
): DeterministicTable | undefined {
  if (!det) return undefined;
  if (det.table) return det.table;
  if (det.kind === "table") {
    return { columns: det.columns ?? [], rows: det.rows ?? [] };
  }
  return undefined;
}

export function isProposalContent(content: string): boolean {
  return content.startsWith(PROPOSED_ACTION_PREFIX);
}

export function isUndoneContent(content: string): boolean {
  return content.endsWith(UNDONE_SUFFIX);
}

export function shapeToolCard(
  tool: string,
  content: string,
  opts?: { url?: string; error?: boolean; messageId?: string; deterministic?: DeterministicPayload }
): ShapedToolCard {
  const needsConfirm = isProposalContent(content);
  const undone = !needsConfirm && isUndoneContent(content);
  const result_summary = needsConfirm
    ? content.slice(PROPOSED_ACTION_PREFIX.length)
    : content;
  return {
    tool,
    result_summary,
    ...(opts?.url ? { url: opts.url } : {}),
    ...(opts?.error ? { error: true } : {}),
    ...(opts?.messageId ? { messageId: opts.messageId } : {}),
    ...(needsConfirm ? { needsConfirm: true as const } : {}),
    ...(undone ? { undone: true as const } : {}),
    ...(opts?.deterministic ? { deterministic: opts.deterministic } : {}),
  };
}
