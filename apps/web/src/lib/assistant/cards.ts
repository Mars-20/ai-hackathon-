// Client-safe action-card shaping (no server imports): proposal/undone
// markers live here so both the server (which writes them into persisted
// tool rows) and ActionCards (which renders them) share one definition.

/** Prefix marking a tool row as an unconfirmed destructive proposal. */
export const PROPOSED_ACTION_PREFIX = "PROPOSED_ACTION: ";
/** Prefix for a confirmation claimed by one server request. */
export const EXECUTING_ACTION_PREFIX = "EXECUTING_ACTION: ";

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
  const executing = content.startsWith(EXECUTING_ACTION_PREFIX);
  const undone = !needsConfirm && isUndoneContent(content);
  const result_summary = executing
    ? "Action is still processing or its final result could not be saved. Check the destination before submitting it again."
    : needsConfirm
    ? content.slice(PROPOSED_ACTION_PREFIX.length)
    : content;
  return {
    tool,
    result_summary,
    ...(opts?.url ? { url: opts.url } : {}),
    ...(opts?.error || executing ? { error: true } : {}),
    ...(opts?.messageId ? { messageId: opts.messageId } : {}),
    ...(needsConfirm ? { needsConfirm: true as const } : {}),
    ...(undone ? { undone: true as const } : {}),
    ...(opts?.deterministic ? { deterministic: opts.deterministic } : {}),
  };
}

/**
 * I1 deterministic carrier (Task 6a): persisted tool rows have NO dedicated
 * deterministic column (assistant_messages: content/tool_name/tool_args/
 * citations — migration 0015; NO schema change in this task), so the
 * server-computed payload rides inside the row's `tool_args` JSONB under a
 * reserved key. `tool_args` is the only existing result-adjacent JSONB
 * column without a length CHECK (content is capped at 8000 chars).
 *
 * Parse-safety: zod `z.object` strips unknown keys by default, so retry/
 * confirm re-parsing MUST unpack first (they do), and even a missed unpack
 * degrades to a lost table — never a failed parse or a leaked key.
 * Legacy rows (plain args, no reserved keys) unpack to `{args: stored}`.
 */
export const DETERMINISTIC_ARGS_KEY = "__deterministic";
export const RESULT_URL_ARGS_KEY = "__result_url";

function isArgsRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isDeterministicPayload(value: unknown): value is DeterministicPayload {
  return isArgsRecord(value);
}

/** Pack execution args + result payload for the `tool_args` column. */
export function packToolArgsForPersist(
  args: unknown,
  deterministic?: DeterministicPayload,
  resultUrl?: string
): Record<string, unknown> {
  const base: Record<string, unknown> = isArgsRecord(args) ? { ...args } : {};
  if (deterministic) base[DETERMINISTIC_ARGS_KEY] = deterministic;
  if (resultUrl && isSafeToolResultUrl(resultUrl)) {
    base[RESULT_URL_ARGS_KEY] = resultUrl;
  }
  return base;
}

function isSafeToolResultUrl(value: string): boolean {
  if (value.startsWith("/") && !value.startsWith("//") && !value.includes("\\")) {
    return true;
  }
  try {
    const protocol = new URL(value).protocol;
    return protocol === "http:" || protocol === "https:";
  } catch {
    return false;
  }
}

/** Split a persisted `tool_args` cell back into execution args + payload. */
export function unpackPersistedToolArgs(stored: unknown): {
  args: Record<string, unknown>;
  deterministic?: DeterministicPayload;
  resultUrl?: string;
} {
  if (!isArgsRecord(stored)) return { args: {} };
  const reserved = stored[DETERMINISTIC_ARGS_KEY];
  const storedResultUrl = stored[RESULT_URL_ARGS_KEY];
  const args: Record<string, unknown> = {};
  for (const key of Object.keys(stored)) {
    if (key !== DETERMINISTIC_ARGS_KEY && key !== RESULT_URL_ARGS_KEY) {
      args[key] = stored[key];
    }
  }
  const resultUrl = typeof storedResultUrl === "string" && isSafeToolResultUrl(storedResultUrl)
    ? storedResultUrl
    : undefined;
  if (reserved !== undefined && isDeterministicPayload(reserved)) {
    return { args, deterministic: reserved, ...(resultUrl ? { resultUrl } : {}) };
  }
  return { args, ...(resultUrl ? { resultUrl } : {}) };
}

/**
 * Reload-path reader (Task 6a I1): history reload shapes cards from
 * persisted rows via toolCardFromRow, which never sees the live SSE payload.
 * Reserved deterministic payloads and safe result URLs stay separate from
 * execution arguments so strict tool schemas only see caller inputs.
 */
export function deterministicOfPersistedArgs(
  stored: unknown
): DeterministicPayload | undefined {
  return unpackPersistedToolArgs(stored).deterministic;
}

/**
 * History-reload shaper (Task 6a I1): persisted-row equivalent of
 * shapeToolCard — same markers, plus the result URL and deterministic payload
 * recovered from `tool_args`. Legacy rows (plain args, null) still work.
 * Client-safe (pure): toolCardFromRow delegates here so the reload merge is
 * unit-testable without importing the .tsx view.
 */
export function shapePersistedToolCard(
  tool: string,
  content: string,
  messageId?: string,
  toolArgs?: unknown
): ShapedToolCard {
  const { deterministic, resultUrl } = unpackPersistedToolArgs(toolArgs ?? null);
  return shapeToolCard(tool, content, {
    ...(resultUrl ? { url: resultUrl } : {}),
    ...(messageId ? { messageId } : {}),
    ...(deterministic ? { deterministic } : {}),
  });
}
