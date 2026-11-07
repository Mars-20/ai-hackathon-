// apps/web/src/lib/__tests__/private-noindex.test.ts
// Private app segments must never be indexed: each re-exports the shared
// noindex metadata from its server layout (belt and suspenders with the
// robots.txt Disallow).
import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { noindexMetadata } from "@/lib/seo-metadata";

const PRIVATE_SEGMENTS = [
  "validate",
  "dashboard",
  "admin",
  "assistant",
  "history",
  "memories",
  "plans",
  "reports",
  "invite",
  "interview",
  "s",
  "login",
];

describe("noindexMetadata", () => {
  it("disables indexing and following", () => {
    expect(noindexMetadata.robots).toMatchObject({ index: false, follow: false });
  });
});

describe("private segment layouts", () => {
  for (const segment of PRIVATE_SEGMENTS) {
    it(`${segment} layout re-exports the shared noindex metadata`, () => {
      const src = fs.readFileSync(
        path.join(process.cwd(), "src", "app", "[locale]", segment, "layout.tsx"),
        "utf8"
      );
      expect(src).toMatch(/noindexMetadata/);
    });
  }
});
