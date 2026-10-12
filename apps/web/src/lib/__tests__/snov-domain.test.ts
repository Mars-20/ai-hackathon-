import { afterEach, describe, expect, it, vi } from "vitest";

import { __resetSnovTokenCache, OPEN_DISCOVERY_SPEND_CAP, enrichDomains } from "../snov";

afterEach(() => {
  vi.unstubAllGlobals();
  delete process.env.SNOV_API_KEYS;
  delete process.env.SNOV_API_USER_ID;
  delete process.env.SNOV_API_SECRET;
  __resetSnovTokenCache();
});

function jsonResponse(status: number, body: unknown) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: () => Promise.resolve(body),
    text: () => Promise.resolve(typeof body === "string" ? body : JSON.stringify(body)),
  };
}

function stubFetch(impl: (url: string, init?: RequestInit) => unknown) {
  const fetchMock = vi.fn().mockImplementation((url: string, init?: RequestInit) => Promise.resolve(impl(url, init)));
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

function seedTwoPairs() {
  process.env.SNOV_API_KEYS = "uid-dead:sec-dead,uid-live:sec-live";
}

function seedSinglePair() {
  process.env.SNOV_API_USER_ID = "uid-1";
  process.env.SNOV_API_SECRET = "sec-1";
}

function clientIdOf(init?: RequestInit): string {
  const body = typeof init?.body === "string" ? init.body : "";
  return /client_id=([^&]*)/.exec(body)?.[1] ?? "unknown";
}

describe("enrichDomains", () => {
  it("stops at first 402 within a run (no account cascade)", async () => {
    seedTwoPairs();
    const fetchMock = stubFetch((url: string, init?: RequestInit) => {
      if (url.includes("/v1/oauth/access_token"))
        return jsonResponse(200, { access_token: "tok-" + clientIdOf(init), expires_in: 3600 });
      if (url.includes("/domain-search/domain-emails/start"))
        return jsonResponse(402, { errors: { success: false, message: "out of credits" } });
      throw new Error("unexpected snov url " + url);
    });

    const out = await enrichDomains(["acme.example"]);

    expect(out.exhausted).toBe(true);
    expect(out.enriched).toEqual([]);
    expect(out.creditsUsed).toBeLessThanOrEqual(1);
    // Fail-closed: exactly 1 account touched — no rotation to the second pair.
    const tokenCalls = fetchMock.mock.calls.filter(([u]) => (u as string).includes("/v1/oauth/access_token"));
    expect(tokenCalls).toHaveLength(1);
    const startCalls = fetchMock.mock.calls.filter(([u]) => (u as string).includes("/domain-search/domain-emails/start"));
    expect(startCalls).toHaveLength(1);
  });

  it("rotates the starting pair per run without state (day-indexed, still no cascade)", async () => {
    seedTwoPairs();
    const dayMs = 86_400_000;
    const nowSpy = vi.spyOn(Date, "now");
    try {
      const startIds: string[] = [];
      for (const day of [0, 1]) {
        nowSpy.mockReturnValue(day * dayMs + 1_000);
        __resetSnovTokenCache();
        const fetchMock = stubFetch((url: string, init?: RequestInit) => {
          if (url.includes("/v1/oauth/access_token"))
            return jsonResponse(200, { access_token: "tok-" + clientIdOf(init), expires_in: 3600 });
          if (url.includes("/domain-search/domain-emails/start"))
            return jsonResponse(402, { errors: { success: false, message: "out of credits" } });
          throw new Error("unexpected snov url " + url);
        });
        const out = await enrichDomains(["acme.example"]);
        expect(out.exhausted).toBe(true);
        // Fail-closed per run: exactly 1 account touched, no cascade.
        const tokenCalls = fetchMock.mock.calls.filter(([u]) => (u as string).includes("/v1/oauth/access_token"));
        expect(tokenCalls).toHaveLength(1);
        startIds.push(clientIdOf(tokenCalls[0][1] as RequestInit));
        vi.unstubAllGlobals();
      }
      // Stateless rotation: consecutive days start on different pairs, so
      // one exhausted first account cannot permanently kill enrichment.
      expect(startIds[0]).not.toBe(startIds[1]);
    } finally {
      nowSpy.mockRestore();
    }
  });

  it("enforces OPEN_DISCOVERY_SPEND_CAP", async () => {
    expect(OPEN_DISCOVERY_SPEND_CAP).toBe(5);
    seedSinglePair();
    let n = 0;
    const fetchMock = stubFetch((url: string) => {
      if (url.includes("/v1/oauth/access_token"))
        return jsonResponse(200, { access_token: "tok-1", expires_in: 3600 });
      if (url.includes("/domain-search/domain-emails/start")) {
        const hash = "hash-" + n++;
        return jsonResponse(202, {
          data: [],
          meta: { task_hash: hash },
          links: { result: "https://api.snov.io/v2/domain-search/domain-emails/result/" + hash },
        });
      }
      const m = /\/domain-search\/domain-emails\/result\/(.+)$/.exec(url);
      if (m)
        return jsonResponse(200, {
          status: "completed",
          data: [{ email: "person-" + m[1] + "@example.com" }],
          meta: { total_count: 1 },
          links: {},
        });
      throw new Error("unexpected snov url " + url);
    });

    const out = await enrichDomains(["a.example", "b.example", "c.example", "d.example", "e.example", "f.example"]);

    expect(out.enriched.length).toBeLessThanOrEqual(OPEN_DISCOVERY_SPEND_CAP);
    expect(out.enriched).toHaveLength(OPEN_DISCOVERY_SPEND_CAP);
    expect(out.creditsUsed).toBeLessThanOrEqual(OPEN_DISCOVERY_SPEND_CAP);
    expect(out.exhausted).toBe(true);
    // The 6th domain is never requested — the cap stops the run.
    const startCalls = fetchMock.mock.calls.filter(([u]) => (u as string).includes("/domain-search/domain-emails/start"));
    expect(startCalls).toHaveLength(OPEN_DISCOVERY_SPEND_CAP);
  });

  it("stops after first empty result", async () => {
    seedSinglePair();
    let n = 0;
    const fetchMock = stubFetch((url: string) => {
      if (url.includes("/v1/oauth/access_token"))
        return jsonResponse(200, { access_token: "tok-1", expires_in: 3600 });
      if (url.includes("/domain-search/domain-emails/start")) {
        const hash = "hash-" + n++;
        return jsonResponse(202, {
          data: [],
          meta: { task_hash: hash },
          links: { result: "https://api.snov.io/v2/domain-search/domain-emails/result/" + hash },
        });
      }
      if (url.includes("/domain-search/domain-emails/result/"))
        return jsonResponse(200, { status: "completed", data: [], meta: { total_count: 0 }, links: {} });
      throw new Error("unexpected snov url " + url);
    });

    const out = await enrichDomains(["empty.example", "b.example", "c.example"]);

    expect(out.enriched).toEqual([]);
    expect(out.creditsUsed).toBe(0);
    expect(out.exhausted).toBe(true);
    // Remaining domains untouched after the empty-stop.
    const startCalls = fetchMock.mock.calls.filter(([u]) => (u as string).includes("/domain-search/domain-emails/start"));
    expect(startCalls).toHaveLength(1);
  });
});
