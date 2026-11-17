import { describe, it, expect, vi, beforeEach } from "vitest";
import { createSseConnection } from "@/lib/sse-client";

function makeStream(chunks: string[]): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  return new ReadableStream({
    start(controller) {
      for (const chunk of chunks) {
        controller.enqueue(encoder.encode(chunk));
      }
      controller.close();
    },
  });
}

function makeResponse(chunks: string[], status = 200): Response {
  return new Response(makeStream(chunks), {
    status,
    headers: { "Content-Type": "text/event-stream" },
  });
}

describe("createSseConnection", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("calls onEvent for each SSE frame", async () => {
    const events: unknown[] = [];
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      makeResponse(['data: {"type":"phase","phase":"intake"}\n\ndata: {"type":"done"}\n\n'])
    );
    await createSseConnection("/api/agent", { idea: "test" }, {
      onEvent: (e) => events.push(e),
    });
    expect(events).toHaveLength(2);
    expect((events[0] as { type: string }).type).toBe("phase");
  });

  it("calls onTerminal after done event", async () => {
    let terminal = false;
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      makeResponse(['data: {"type":"done"}\n\n'])
    );
    await createSseConnection("/api/agent", {}, { onTerminal: () => { terminal = true; } });
    expect(terminal).toBe(true);
  });

  it("sends Last-Event-ID header on reconnect", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    // First call: returns id frame then drops
    fetchSpy.mockResolvedValueOnce(
      makeResponse(["id: 42\ndata: {\"type\":\"phase\"}\n\n"])
    );
    // Second call: terminal
    fetchSpy.mockResolvedValueOnce(
      makeResponse(['data: {"type":"done"}\n\n'])
    );
    await createSseConnection("/api/agent", {}, { baseDelayMs: 0 });
    const secondCallHeaders = (fetchSpy.mock.calls[1][1] as RequestInit).headers as Record<string, string>;
    expect(secondCallHeaders["Last-Event-ID"]).toBe("42");
  });

  it("stops after maxRetries exceeded", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    fetchSpy.mockRejectedValue(new Error("network error"));
    const reconnects: number[] = [];
    await createSseConnection("/api/agent", {}, {
      maxRetries: 2,
      baseDelayMs: 0,
      onReconnect: (attempt) => reconnects.push(attempt),
    });
    // maxRetries=2: attempt 0 fails, attempt 1 (reconnect 1) fails, attempt 2 (reconnect 2) fails → done
    expect(reconnects.length).toBeLessThanOrEqual(2);
  });

  it("respects AbortSignal", async () => {
    const ctrl = new AbortController();
    vi.spyOn(globalThis, "fetch").mockImplementation(async (_url, init) => {
      const signal = init?.signal as AbortSignal | undefined;
      await new Promise((_r, reject) => signal?.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError"))));
      return makeResponse([]);
    });
    setTimeout(() => ctrl.abort(), 10);
    await expect(
      createSseConnection("/api/agent", {}, { signal: ctrl.signal, baseDelayMs: 0 })
    ).resolves.toBeUndefined();
  });

  it("does not reconnect after terminal error event", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    fetchSpy.mockResolvedValueOnce(
      makeResponse(['data: {"type":"error","message":"bad"}\n\n'])
    );
    const reconnects: number[] = [];
    await createSseConnection("/api/agent", {}, {
      onReconnect: (a) => reconnects.push(a),
    });
    expect(reconnects).toHaveLength(0);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });
});
