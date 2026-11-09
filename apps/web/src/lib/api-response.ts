// ─────────────────────────────────────────────────────────────────────────────
// API response — standardized response shapes for all API route handlers.
//
// All route handlers MUST use these helpers instead of constructing raw
// NextResponse objects. This guarantees:
//   • A single { ok, data|error } envelope the frontend can type-narrow on.
//   • Consistent HTTP status codes (200/400/401/402/429/500).
//   • Machine-readable error codes ("RATE_LIMITED", "BUDGET_EXCEEDED", …)
//     alongside human-readable English messages (and Arabic when available).
//   • `details` stripped in production so internal stack traces are never
//     leaked to end-users.
//   • A lightweight requestId that lets ops correlate client errors to logs.
//
// Usage:
//   import { apiSuccess, apiError, apiRateLimited } from '@/lib/api-response';
//
//   return apiSuccess({ sessionId: "abc" });
//   return apiRateLimited(30);
//   return apiError("INVALID_PHASE", "Phase must be 1–5.", { status: 400 });
// ─────────────────────────────────────────────────────────────────────────────

import "server-only";
import { NextResponse } from "next/server";

// ── Response envelope types ───────────────────────────────────────────────────

/** Successful API response envelope. `data` carries the route's payload. */
export interface ApiSuccess<T = unknown> {
  ok: true;
  data: T;
  meta?: {
    /** Correlates this response to a server log entry. */
    requestId?: string;
    /** Wall-clock milliseconds the handler spent before returning. */
    durationMs?: number;
    /** True when the response was served from a cache layer. */
    cached?: boolean;
  };
}

/** Failed API response envelope. `error.code` is machine-readable. */
export interface ApiError {
  ok: false;
  error: {
    /** Snake-case machine-readable code, e.g. "RATE_LIMITED". */
    code: string;
    /** Human-readable English message shown to the user. */
    message: string;
    /** Arabic translation of `message`, when available. */
    messageAr?: string;
    /** Seconds until the client may retry (429 responses only). */
    retryAfter?: number;
    /**
     * Additional diagnostic context — developer-facing only.
     * Stripped to `undefined` in production so stack traces are never
     * leaked to end-users. Present in development for debugging.
     */
    details?: unknown;
  };
}

/** Discriminated union of the two envelope shapes. */
export type ApiResponse<T = unknown> = ApiSuccess<T> | ApiError;

// ── Options types ─────────────────────────────────────────────────────────────

export interface ApiSuccessMeta {
  requestId?: string;
  durationMs?: number;
  cached?: boolean;
}

export interface ApiErrorOpts {
  /** HTTP status code to use. Defaults to 400. */
  status?: number;
  /** Seconds until client may retry (sets Retry-After header on 429). */
  retryAfter?: number;
  /** Arabic translation of the message. */
  messageAr?: string;
  /**
   * Dev-only diagnostic context. Automatically stripped (`undefined`)
   * when `NODE_ENV === "production"`.
   */
  details?: unknown;
}

// ── Request ID utility ────────────────────────────────────────────────────────

/**
 * Generate a short 8-character lowercase hex request identifier.
 *
 * Useful for correlating a client-visible error code with a server log line
 * without exposing internal identifiers. Not cryptographically unique — do
 * not use as a database key; use it as a lightweight ops correlation token.
 *
 * @example
 * const requestId = withRequestId();
 * // "a3f9c1b2"
 */
export function withRequestId(): string {
  return Math.floor(Math.random() * 0xffffffff)
    .toString(16)
    .padStart(8, "0")
    .slice(0, 8);
}

// ── Core helpers ──────────────────────────────────────────────────────────────

/**
 * Return a 200 JSON response with `{ ok: true, data, meta? }`.
 *
 * @param data   The route's payload — must be JSON-serializable.
 * @param meta   Optional metadata (requestId, durationMs, cached).
 *
 * @example
 * return apiSuccess({ sessionId: "abc123" }, { requestId: withRequestId() });
 */
export function apiSuccess<T>(
  data: T,
  meta?: ApiSuccessMeta
): NextResponse<ApiSuccess<T>> {
  const body: ApiSuccess<T> = { ok: true, data };
  const headers: Record<string, string> = {};
  if (meta && Object.keys(meta).length > 0) {
    body.meta = meta;
    if (meta.requestId) {
      headers["x-request-id"] = meta.requestId;
    }
  }
  return NextResponse.json(body, { status: 200, headers });
}

/**
 * Return a JSON error response with `{ ok: false, error: { code, message, … } }`.
 *
 * `details` is automatically stripped when `NODE_ENV === "production"` to
 * prevent leaking internal diagnostic information to end-users.
 *
 * @param code    Machine-readable error code, e.g. `"INVALID_PAYLOAD"`.
 * @param message Human-readable English message.
 * @param opts    Optional: HTTP status (default 400), retryAfter, messageAr, details.
 *
 * @example
 * return apiError("INVALID_PHASE", "Phase must be between 1 and 5.", { status: 422 });
 */
export function apiError(
  code: string,
  message: string,
  opts: ApiErrorOpts = {}
): NextResponse<ApiError> {
  const { status = 400, retryAfter, messageAr, details } = opts;

  const errorPayload: ApiError["error"] = { code, message };
  if (messageAr) errorPayload.messageAr = messageAr;
  if (retryAfter !== undefined) errorPayload.retryAfter = retryAfter;
  // Strip diagnostic details in production — never leak stack traces.
  if (details !== undefined && process.env.NODE_ENV !== "production") {
    errorPayload.details = details;
  }

  const headers: Record<string, string> = {};
  if (status === 429 && retryAfter !== undefined) {
    headers["Retry-After"] = String(retryAfter);
  }

  return NextResponse.json({ ok: false, error: errorPayload } as ApiError, {
    status,
    headers,
  });
}

// ── Shorthand helpers ─────────────────────────────────────────────────────────

/**
 * Return a 429 Too Many Requests response.
 *
 * Also sets the `Retry-After` HTTP header so compliant clients (and monitoring
 * tools) can back off automatically.
 *
 * @param retryAfter Seconds the client must wait before retrying.
 *
 * @example
 * if (rateLimit.limited) return apiRateLimited(rateLimit.retryAfter);
 */
export function apiRateLimited(retryAfter: number): NextResponse<ApiError> {
  return apiError(
    "RATE_LIMITED",
    "Too many requests. Please slow down and try again shortly.",
    {
      status: 429,
      retryAfter,
      messageAr: "طلبات كثيرة جداً. يرجى الانتظار قليلاً قبل المحاولة مجدداً.",
    }
  );
}

/**
 * Return a 402 Payment Required response indicating the workspace budget cap
 * has been reached for the current billing period.
 *
 * @example
 * if (!budget.allowed) return apiBudgetExceeded();
 */
export function apiBudgetExceeded(): NextResponse<ApiError> {
  return apiError(
    "BUDGET_EXCEEDED",
    "Monthly usage budget reached. Upgrade your plan or wait for the next billing cycle.",
    {
      status: 402,
      messageAr: "تم الوصول إلى حد الميزانية الشهرية. يرجى ترقية خطتك أو الانتظار حتى دورة الفوترة التالية.",
    }
  );
}

/**
 * Return a 401 Unauthorized response when authentication is missing or invalid.
 *
 * @example
 * if (!session) return apiUnauthorized();
 */
export function apiUnauthorized(): NextResponse<ApiError> {
  return apiError(
    "UNAUTHORIZED",
    "Authentication required. Please sign in and try again.",
    {
      status: 401,
      messageAr: "المصادقة مطلوبة. يرجى تسجيل الدخول والمحاولة مجدداً.",
    }
  );
}

/**
 * Return a 400 Bad Request response for validation or input errors.
 *
 * Pass `details` to include field-level Zod errors in development; they are
 * stripped automatically in production.
 *
 * @param message Human-readable description of what was wrong.
 * @param details Dev-only structured diagnostic context (Zod issues, etc.).
 *
 * @example
 * const parsed = schema.safeParse(body);
 * if (!parsed.success) return apiBadRequest("Invalid payload", parsed.error.flatten());
 */
export function apiBadRequest(
  message: string,
  details?: unknown
): NextResponse<ApiError> {
  return apiError("BAD_REQUEST", message, { status: 400, details });
}

/**
 * Return a 500 Internal Server Error response.
 *
 * Uses a safe generic message in production. In development the custom
 * `message` is forwarded so engineers can see what went wrong during local
 * iteration without looking at logs.
 *
 * @param message Optional override shown only in development.
 *
 * @example
 * try { ... } catch (err) {
 *   return apiInternalError("Supabase insert failed");
 * }
 */
export function apiInternalError(message?: string): NextResponse<ApiError> {
  const safeMessage =
    process.env.NODE_ENV !== "production" && message
      ? message
      : "An unexpected error occurred. Please try again later.";

  return apiError("INTERNAL_ERROR", safeMessage, { status: 500 });
}
