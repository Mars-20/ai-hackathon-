// ─────────────────────────────────────────────────────────────────────────────
// Logger — structured server-side logging with automatic secret redaction.
//
// Design goals:
//   • Single import surface: `import { logger } from '@/lib/logger'`
//   • Production: JSON lines for log aggregation (Datadog, CloudWatch, etc.)
//   • Development: human-readable colorized output for local iteration
//   • Auto-redacts common sensitive field names so secrets never enter logs
//   • `debug()` is a no-op in production — zero cost for verbose diagnostics
//   • `server-only` import guard prevents accidental browser bundling
//
// Usage:
//   logger.info("Session started", { requestId: "a3f9c1b2", workspaceId });
//   logger.warn("Budget near limit", { spentUsd, limitUsd });
//   logger.error("Supabase insert failed", err, { table: "sessions" });
//   logger.debug("Parsed payload", { body }); // stripped in production
// ─────────────────────────────────────────────────────────────────────────────

import "server-only";

// ── Types ─────────────────────────────────────────────────────────────────────

export type LogLevel = "debug" | "info" | "warn" | "error";

/** Arbitrary structured context attached to a log entry. */
export type LogContext = Record<string, unknown>;

/** The serialized shape of every emitted log entry. */
export interface LogEntry {
  level: LogLevel;
  message: string;
  timestamp: string; // ISO-8601
  requestId?: string;
  [key: string]: unknown; // merged context fields
}

// ── Redaction ─────────────────────────────────────────────────────────────────

/**
 * Field name substrings that trigger automatic value redaction.
 * Matching is case-insensitive and uses substring inclusion so that
 * `apiKey`, `api_key`, `accessToken`, `accesstoken` are all caught.
 */
const SENSITIVE_KEYS: readonly string[] = [
  "password",
  "passwd",
  "token",
  "secret",
  "key",         // catches apiKey, api_key, accessKey, …
  "authorization",
  "auth",
  "credential",
  "privatekey",
  "private_key",
  "accesstoken",
  "access_token",
  "refreshtoken",
  "refresh_token",
];

const REDACTED = "[REDACTED]";

/**
 * Return true when a field name should have its value replaced with
 * `[REDACTED]`. Matching is case-insensitive and substring-based.
 */
function isSensitiveKey(key: string): boolean {
  const lower = key.toLowerCase();
  return SENSITIVE_KEYS.some((s) => lower.includes(s));
}

/**
 * Deep-clone and redact sensitive fields from a plain object.
 * Arrays are traversed; non-object values pass through unchanged.
 * Circular references and deeply nested structures (> 8 levels) are
 * short-circuited to avoid expensive recursion on large payloads.
 */
function redactContext(obj: unknown, depth = 0): unknown {
  if (depth > 8) return "[TRUNCATED]";
  if (obj === null || obj === undefined) return obj;
  if (Array.isArray(obj)) return obj.map((v) => redactContext(v, depth + 1));
  if (typeof obj === "object") {
    const result: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(obj as Record<string, unknown>)) {
      result[k] = isSensitiveKey(k) ? REDACTED : redactContext(v, depth + 1);
    }
    return result;
  }
  return obj;
}

// ── ANSI color helpers (dev only) ────────────────────────────────────────────

const COLORS: Record<LogLevel, string> = {
  debug: "\x1b[90m",   // gray
  info:  "\x1b[36m",   // cyan
  warn:  "\x1b[33m",   // yellow
  error: "\x1b[31m",   // red
};
const RESET = "\x1b[0m";
const DIM   = "\x1b[2m";
const BOLD  = "\x1b[1m";

// ── Core emit ─────────────────────────────────────────────────────────────────

function emit(
  level: LogLevel,
  message: string,
  error?: unknown,
  context?: LogContext
): void {
  // debug is a no-op in production — keep the fast path first.
  if (level === "debug" && process.env.NODE_ENV === "production") return;

  const timestamp = new Date().toISOString();
  const redacted = context ? (redactContext(context) as LogContext) : undefined;

  // Serialize the error into a plain object for structured logging.
  let serializedError: Record<string, unknown> | undefined;
  if (error !== undefined) {
    if (error instanceof Error) {
      serializedError = {
        name: error.name,
        message: error.message,
        // Stack only in non-production — avoid leaking internal paths.
        ...(process.env.NODE_ENV !== "production" ? { stack: error.stack } : {}),
      };
    } else {
      serializedError = { raw: String(error) };
    }
  }

  if (process.env.NODE_ENV === "production") {
    // ── Production: JSON lines ────────────────────────────────────────────────
    const entry: LogEntry = {
      level,
      message,
      timestamp,
      ...(redacted ?? {}),
      ...(serializedError ? { error: serializedError } : {}),
    };
    // Route errors through console.error so the runtime captures them in
    // stderr / structured log streams that alert on error-level events.
    if (level === "error") {
      console.error(JSON.stringify(entry));
    } else if (level === "warn") {
      console.warn(JSON.stringify(entry));
    } else {
      console.log(JSON.stringify(entry));
    }
  } else {
    // ── Development: human-readable colorized output ───────────────────────
    const color = COLORS[level];
    const levelTag = `${color}${BOLD}[${level.toUpperCase().padEnd(5)}]${RESET}`;
    const ts = `${DIM}${timestamp}${RESET}`;
    const msg = `${color}${message}${RESET}`;
    const parts = [ts, levelTag, msg];

    if (redacted && Object.keys(redacted).length > 0) {
      parts.push(DIM + JSON.stringify(redacted) + RESET);
    }
    if (serializedError) {
      parts.push(`${COLORS.error}${JSON.stringify(serializedError)}${RESET}`);
    }

    if (level === "error") {
      console.error(parts.join(" "));
    } else if (level === "warn") {
      console.warn(parts.join(" "));
    } else {
      console.log(parts.join(" "));
    }
  }
}

// ── Public logger interface ───────────────────────────────────────────────────

/**
 * Structured server-side logger.
 *
 * All methods accept an optional `context` object whose fields are merged into
 * the log entry. Fields matching sensitive key patterns (`token`, `secret`,
 * `key`, `authorization`, `password`, etc.) are automatically redacted.
 *
 * @example
 * logger.info("Request received", { requestId: "a3f9c1b2", path: "/api/agent" });
 * logger.error("DB write failed", err, { table: "sessions", workspaceId });
 * logger.debug("Parsed payload", { body }); // no-op in production
 */
export const logger = {
  /**
   * Log an informational message.
   * @param message  Human-readable description of the event.
   * @param context  Optional structured key-value pairs (auto-redacted).
   */
  info(message: string, context?: LogContext): void {
    emit("info", message, undefined, context);
  },

  /**
   * Log a warning — something unexpected that did not cause a failure.
   * @param message  Human-readable description of the warning.
   * @param context  Optional structured key-value pairs (auto-redacted).
   */
  warn(message: string, context?: LogContext): void {
    emit("warn", message, undefined, context);
  },

  /**
   * Log an error. The `error` argument is serialized to a plain object so
   * it appears in structured log aggregators. Stack traces are stripped in
   * production.
   *
   * @param message  Human-readable description of what failed.
   * @param error    The caught error or rejection value.
   * @param context  Optional structured key-value pairs (auto-redacted).
   */
  error(message: string, error?: unknown, context?: LogContext): void {
    emit("error", message, error, context);
  },

  /**
   * Log a debug message. **No-op in production** — zero runtime cost for
   * verbose diagnostic traces that are only needed during local iteration.
   *
   * @param message  Human-readable diagnostic description.
   * @param context  Optional structured key-value pairs (auto-redacted).
   */
  debug(message: string, context?: LogContext): void {
    emit("debug", message, undefined, context);
  },
} as const;
