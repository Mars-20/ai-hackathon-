import "server-only";
import { createHmac } from "node:crypto";
import {
  validateServiceError,
  validateSolveRequest,
  validateSolverResponse,
} from "@ai-os/or-contracts";
import { boundedJson, OrError } from "../application/protocol";

interface Settings {
  origin: string;
  secret: string;
  issuer: string;
  audience: string;
}
type Send = (url: URL, init: RequestInit) => Promise<Response>;
export class PythonAdapter {
  private failures = 0;
  private until = 0;
  private probing = false;
  private readonly url: URL;
  constructor(
    private settings: Settings,
    private send: Send = fetch,
    private now: () => number = Date.now,
  ) {
    this.url = new URL("/v1/solve", settings.origin);
    const origin = new URL(settings.origin);
    const local = ["localhost", "127.0.0.1", "[::1]"].includes(origin.hostname);
    if (
      origin.username ||
      origin.password ||
      origin.pathname !== "/" ||
      origin.search ||
      origin.hash ||
      !(
        origin.protocol === "https:" ||
        (local && origin.protocol === "http:")
      ) ||
      !settings.issuer ||
      !settings.audience ||
      Buffer.byteLength(settings.secret) < 32 ||
      Buffer.byteLength(settings.secret) > 4096
    )
      throw new OrError(503, "SOLVER_CONFIGURATION");
  }
  async solve(input: unknown) {
    const checked = validateSolveRequest(input);
    if (!checked.success) throw new OrError(400, "INVALID_INPUT");
    const body = JSON.stringify(input);
    if (Buffer.byteLength(body) > 1048576)
      throw new OrError(413, "PAYLOAD_TOO_LARGE");
    if (this.until > this.now() || this.probing)
      throw new OrError(503, "SOLVER_UNAVAILABLE");
    if (this.until) this.probing = true;
    const requestId = String(checked.data.request_id);
    const encode = (value: unknown) =>
      Buffer.from(JSON.stringify(value)).toString("base64url");
    const iat = Math.floor(this.now() / 1000);
    const claims = {
      iss: this.settings.issuer,
      aud: this.settings.audience,
      sub: "ai-os-or",
      iat,
      exp: iat + 45,
      request_id: requestId,
    };
    const prefix = encode({ alg: "HS256", typ: "JWT" }) + "." + encode(claims);
    const token =
      prefix +
      "." +
      createHmac("sha256", this.settings.secret)
        .update(prefix)
        .digest("base64url");
    const limits = checked.data.limits as { deadline_ms: number };
    const signal = AbortSignal.timeout(
      Math.min(limits.deadline_ms + 2000, 22000),
    );
    try {
      const response = await this.send(this.url, {
        method: "POST",
        body,
        signal,
        redirect: "error",
        cache: "no-store",
        headers: {
          "content-type": "application/json",
          authorization: "Bearer " + token,
        },
      });
      let value: unknown;
      try {
        value = await boundedJson(response.body);
      } catch {
        throw new OrError(
          signal.aborted ? 504 : 502,
          signal.aborted ? "SOLVER_TIMEOUT" : "INVALID_SOLVER_RESPONSE",
        );
      }
      if (!response.ok) {
        const checkedError = validateServiceError(value);
        if (
          !checkedError.success ||
          checkedError.data.http_status !== response.status ||
          (response.status !== 401 &&
            checkedError.data.request_id !== requestId)
        )
          throw new OrError(502, "INVALID_SOLVER_RESPONSE");
        if (response.status === 504) throw new OrError(504, "SOLVER_TIMEOUT");
        if (response.status === 429 || response.status >= 500)
          throw new OrError(503, "SOLVER_UNAVAILABLE");
        throw new OrError(502, "SOLVER_REJECTED");
      }
      const parsed = validateSolverResponse(value);
      if (!parsed.success || parsed.data.request_id !== requestId)
        throw new OrError(502, "INVALID_SOLVER_RESPONSE");
      this.failures = 0;
      this.until = 0;
      return parsed.data;
    } catch (error) {
      if (++this.failures >= 3) this.until = this.now() + 30000;
      if (error instanceof OrError) throw error;
      if (
        signal.aborted ||
        (error instanceof DOMException && error.name === "TimeoutError")
      )
        throw new OrError(504, "SOLVER_TIMEOUT");
      throw new OrError(503, "SOLVER_UNAVAILABLE");
    } finally {
      this.probing = false;
    }
  }
}
