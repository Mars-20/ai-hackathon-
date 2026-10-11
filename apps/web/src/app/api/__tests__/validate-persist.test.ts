import { describe, expect, test } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
// Path resolved via __dirname (vitest cwd is apps/web); assertions verbatim from brief.
const src = readFileSync(join(__dirname, "..", "..", "[locale]", "validate", "page.tsx"), "utf8");
describe("persistence single truth", () => {
  test("no secondary POST to /api/startups/save on done", () => {
    expect(src).not.toContain("/api/startups/save");
  });
  test("done path confirms via /api/history?startup_id=", () => {
    expect(src).toContain("/api/history?startup_id=");
  });
});
