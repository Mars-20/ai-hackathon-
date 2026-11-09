import { describe, it, expect, vi } from "vitest";

vi.mock("server-only", () => ({}));

import {
  apiSuccess,
  apiError,
  apiRateLimited,
  apiBudgetExceeded,
  apiUnauthorized,
  apiBadRequest,
  apiInternalError,
  withRequestId,
} from "../api-response";

describe("api-response utilities", () => {
  it("generates 8-character hex request ID", () => {
    const id1 = withRequestId();
    const id2 = withRequestId();
    expect(id1).toHaveLength(8);
    expect(id2).toHaveLength(8);
    expect(id1).not.toBe(id2);
  });

  it("formats successful responses with 200 status", async () => {
    const res = apiSuccess({ hello: "world" }, { requestId: "req123", durationMs: 42 });
    expect(res.status).toBe(200);

    const body = await res.json();
    expect(body.ok).toBe(true);
    expect(body.data).toEqual({ hello: "world" });
    expect(body.meta).toEqual({ requestId: "req123", durationMs: 42 });
    expect(res.headers.get("x-request-id")).toBe("req123");
  });

  it("formats error responses with proper status and error envelope", async () => {
    const res = apiError("FORBIDDEN", "You cannot access this resource", {
      status: 403,
      messageAr: "لا يمكنك الوصول إلى هذا المورد",
    });
    expect(res.status).toBe(403);

    const body = await res.json();
    expect(body.ok).toBe(false);
    expect(body.error.code).toBe("FORBIDDEN");
    expect(body.error.message).toBe("You cannot access this resource");
    expect(body.error.messageAr).toBe("لا يمكنك الوصول إلى هذا المورد");
  });

  it("handles rate limited response with Retry-After header", async () => {
    const res = apiRateLimited(45);
    expect(res.status).toBe(429);
    expect(res.headers.get("Retry-After")).toBe("45");

    const body = await res.json();
    expect(body.ok).toBe(false);
    expect(body.error.code).toBe("RATE_LIMITED");
    expect(body.error.retryAfter).toBe(45);
  });

  it("handles budget exceeded response with 402 Payment Required", async () => {
    const res = apiBudgetExceeded();
    expect(res.status).toBe(402);

    const body = await res.json();
    expect(body.ok).toBe(false);
    expect(body.error.code).toBe("BUDGET_EXCEEDED");
  });

  it("handles unauthorized response with 401", async () => {
    const res = apiUnauthorized();
    expect(res.status).toBe(401);

    const body = await res.json();
    expect(body.ok).toBe(false);
    expect(body.error.code).toBe("UNAUTHORIZED");
  });

  it("handles bad request response with 400", async () => {
    const res = apiBadRequest("Invalid email format");
    expect(res.status).toBe(400);

    const body = await res.json();
    expect(body.ok).toBe(false);
    expect(body.error.code).toBe("BAD_REQUEST");
    expect(body.error.message).toBe("Invalid email format");
  });

  it("handles internal error response with 500", async () => {
    const res = apiInternalError("Database failure");
    expect(res.status).toBe(500);

    const body = await res.json();
    expect(body.ok).toBe(false);
    expect(body.error.code).toBe("INTERNAL_ERROR");
  });
});
