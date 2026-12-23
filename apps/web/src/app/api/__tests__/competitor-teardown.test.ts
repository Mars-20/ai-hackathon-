import { describe, test, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const routeSrc = readFileSync(join(__dirname, "..", "agent", "route.ts"), "utf8");
// __tests__ -> api (..) -> app (../..); then app/[locale]/validate/page.tsx
const pageSrc = readFileSync(join(__dirname, "..", "..", "[locale]", "validate", "page.tsx"), "utf8");
// __tests__ -> api(1) -> app(2) -> src(3) -> web(4) -> apps(5) -> root(6)
const playbook = readFileSync(
  join(__dirname, "..", "..", "..", "..", "..", "..", "packages", "skills", "competitor-teardown", "playbook.md"),
  "utf8"
);

describe("competitor teardown (spec §5.2)", () => {
  test("playbook exists with hard-rule sections", () => {
    expect(playbook).toMatch(/## Hard Rules/);
    expect(playbook).toMatch(/insufficient_evidence/i);
    expect(playbook).toMatch(/free-only|no Crunchbase/i);
  });

  test("synthesis schema declares competitor OBJECTS, not string[]", () => {
    const competitorsIdx = routeSrc.indexOf("competitors:");
    expect(competitorsIdx).toBeGreaterThan(-1);
    const slice = routeSrc.slice(competitorsIdx, competitorsIdx + 600);
    expect(slice).toMatch(/SchemaType\.OBJECT/);
    expect(slice).toMatch(/positioning/);
    expect(slice).toMatch(/pricing_signal/);
    expect(slice).toMatch(/funding_signal/);
  });

  test("synthesis prompt states the URL-provenance rule", () => {
    expect(routeSrc).toMatch(/only URLs returned by this run/);
  });

  test("done event includes competitors field", () => {
    const doneBlock = routeSrc.slice(routeSrc.indexOf('type: "done"'));
    expect(doneBlock).toMatch(/competitors:/);
  });

  test("client cast + state + card wired", () => {
    expect(pageSrc).toMatch(/competitors\?:/);
    expect(pageSrc).toMatch(/setCompetitors/);
    expect(pageSrc).toMatch(/CompetitorTeardown/);
  });
});
