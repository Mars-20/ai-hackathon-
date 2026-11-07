// htmlLimitedBots pins. Regression guard (2026-10-13): Next.js streams
// metadata into <body> for unknown user agents, and its default bot list
// misses plain Googlebot plus all AI answer-engine crawlers. Crawlers
// that must receive head-placed metadata are pinned through the real
// next.config.js value, not a copy.
//
// Follow-up ruling: streaming metadata is disabled ENTIRELY (match-all),
// so regular browsers get head-placed tags too — crawlers that execute JS
// with a browser UA (and every future bot) can no longer receive
// body-streamed tags. Safe because every metadata resolver in the tree is
// synchronous or params-only; no request-time fetch blocks first-byte.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const config = require("../../../next.config.js") as {
  htmlLimitedBots?: RegExp;
};

import { describe, it, expect } from "vitest";

const UAS: Record<string, string> = {
  googlebot: "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)",
  gptbot: "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; GPTBot/1.2; +https://openai.com/gptbot",
  claudebot: "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; ClaudeBot/1.0; +https://claude.ai",
  perplexitybot: "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; PerplexityBot/1.0; +https://perplexity.ai",
  ccbot: "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; CCBot/1.0; +https://commoncrawl.org",
  bingbot: "Mozilla/5.0 (compatible; bingbot/2.0; +http://www.bing.com/bingbot.htm)",
  lighthouse: "Mozilla/5.0 Chrome/131.0 Chrome-Lighthouse Safari/537.36",
};

describe("htmlLimitedBots", () => {
  it("is set as a top-level RegExp", () => {
    expect(config.htmlLimitedBots).toBeInstanceOf(RegExp);
  });
  it("blocks streaming metadata for Google and answer-engine crawlers", () => {
    const re = config.htmlLimitedBots!;
    for (const [name, ua] of Object.entries(UAS)) {
      expect(re.test(ua), name).toBe(true);
    }
  });
  it("blocks streaming metadata for regular browsers (disabled entirely)", () => {
    expect(
      config.htmlLimitedBots!.test(
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36"
      )
    ).toBe(true);
  });
  it("blocks streaming metadata for every other browser UA too", () => {
    const re = config.htmlLimitedBots!;
    const browsers = [
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:132.0) Gecko/20100101 Firefox/132.0",
      "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1",
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0",
    ];
    for (const ua of browsers) expect(re.test(ua), ua).toBe(true);
  });
});
