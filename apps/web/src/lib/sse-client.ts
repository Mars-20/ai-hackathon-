// Buffered SSE frame parser for the validate page (client-safe: no
// server-only imports — this module ships to the browser).
//
// Root cause (prod 2026-10-05): the page decoded each TCP chunk standalone
// (`decoder.decode(value)`) and split on single "\n". An SSE event
// straddling two chunks produced half-JSON, threw in JSON.parse, and died
// in a silent `catch {}`. If the lost event was `done`, the stream then
// ended with no verdict and no error — frozen UI.
//
// Frames from /api/agent are `data: {...}\n\n`, so the parser buffers
// text and only emits complete `\n\n`-terminated frames. It also tracks
// whether a terminal event (`done`/`error`/`clarification_needed`) arrived, letting the caller
// distinguish "stream ended cleanly" from "stream died mid-run".

export interface SseEvent {
  type?: string;
  [key: string]: unknown;
}

export interface SseParser {
  /** Feed a decoded text chunk; returns only complete events. */
  push(text: string): SseEvent[];
  /** True once a `done`, `error`, or deliberate clarification pause has been emitted. */
  hasTerminalEvent(): boolean;
  /** Malformed data-lines skipped so far (diagnostic counter). */
  droppedCount(): number;
}

export function createSseParser(): SseParser {
  let buf = "";
  let terminal = false;
  let dropped = 0;

  return {
    push(text: string): SseEvent[] {
      buf += text.replace(/\r\n/g, "\n");
      const events: SseEvent[] = [];
      let idx = buf.indexOf("\n\n");
      while (idx !== -1) {
        const frame = buf.slice(0, idx);
        buf = buf.slice(idx + 2);
        const lines = frame.split("\n").filter((l) => l.startsWith("data: "));
        for (const line of lines) {
          try {
            const data = JSON.parse(line.slice(6)) as SseEvent;
            events.push(data);
            if (data?.type === "done" || data?.type === "error" || data?.type === "clarification_needed") terminal = true;
          } catch {
            dropped += 1;
          }
        }
        idx = buf.indexOf("\n\n");
      }
      return events;
    },
    hasTerminalEvent(): boolean {
      return terminal;
    },
    droppedCount(): number {
      return dropped;
    },
  };
}


// ── Reconnecting SSE connection ────────────────────────────────────────────────

export interface SseConnectionOptions {
  signal?: AbortSignal;
  maxRetries?: number;       // default 5
  baseDelayMs?: number;      // default 100
  maxDelayMs?: number;       // default 30_000
  onEvent?: (event: SseEvent) => void;
  onReconnect?: (attempt: number, delayMs: number) => void;
  onTerminal?: () => void;
}

/**
 * POST to `url` with `body` as JSON, stream SSE events, and reconnect with
 * exponential backoff on network failure. Tracks `id:` fields for
 * Last-Event-ID resumption. Resolves when terminal event received or
 * maxRetries exceeded. Rejects only on AbortError.
 */
export async function createSseConnection(
  url: string,
  body: Record<string, unknown>,
  options: SseConnectionOptions = {}
): Promise<void> {
  const {
    signal,
    maxRetries = 5,
    baseDelayMs = 100,
    maxDelayMs = 30_000,
    onEvent,
    onReconnect,
    onTerminal,
  } = options;

  let attempt = 0;
  let lastEventId: string | null = null;

  while (attempt <= maxRetries) {
    if (signal?.aborted) return;

    try {
      const headers: Record<string, string> = {
        "Content-Type": "application/json",
        Accept: "text/event-stream",
      };
      if (lastEventId !== null) {
        headers["Last-Event-ID"] = lastEventId;
      }

      const res = await fetch(url, {
        method: "POST",
        headers,
        body: JSON.stringify(body),
        signal,
      });

      if (!res.ok || !res.body) {
        throw new Error(`HTTP ${res.status}`);
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      const parser = createSseParser();
      // Also parse raw `id:` lines for Last-Event-ID tracking
      let rawBuf = "";

      let gotTerminal = false;

      while (true) {
        if (signal?.aborted) return;
        const { done, value } = await reader.read();
        if (done) break;

        const chunk = decoder.decode(value, { stream: true });
        rawBuf += chunk.replace(/\r\n/g, "\n");

        // Extract id: lines before passing to parser
        const idMatches = rawBuf.match(/(?:^|\n)id: (.+)/g);
        if (idMatches) {
          lastEventId = idMatches[idMatches.length - 1].replace(/^(\n)?id: /, "").trim();
        }

        const events = parser.push(chunk);
        for (const event of events) {
          onEvent?.(event);
          if (parser.hasTerminalEvent()) {
            gotTerminal = true;
          }
        }

        if (gotTerminal) {
          onTerminal?.();
          return; // clean exit — no retry
        }
      }

      // Stream ended without terminal event
      if (parser.hasTerminalEvent()) {
        onTerminal?.();
        return;
      }
      // Non-terminal EOF — treat as network drop, fall through to retry
      throw new Error("Stream ended without terminal event");
    } catch (err) {
      if ((err as Error).name === "AbortError") return;
      if (attempt >= maxRetries) return; // exhausted — resolve quietly
    }

    attempt += 1;
    const jitter = Math.random() * baseDelayMs;
    const delay = Math.min(baseDelayMs * Math.pow(2, attempt - 1) + jitter, maxDelayMs);
    onReconnect?.(attempt, delay);

    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(resolve, delay);
      signal?.addEventListener("abort", () => {
        clearTimeout(timer);
        reject(new DOMException("Aborted", "AbortError"));
      }, { once: true });
    }).catch((err) => {
      if ((err as Error).name === "AbortError") return;
    });

    if (signal?.aborted) return;
  }
}
