// apps/web/src/lib/__tests__/landing-server.test.ts
// The landing route must stay a server component (metadata + JSON-LD emit
// at request time) with interactivity isolated in a client child.
import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";

const pageSrc = () =>
  fs.readFileSync(path.join(process.cwd(), "src", "app", "[locale]", "page.tsx"), "utf8");

describe("landing server wrapper", () => {
  it("is a server component so head tags and JSON-LD emit at request time", () => {
    expect(pageSrc()).not.toMatch(/["']use client["']/);
  });
  it("emits JSON-LD structured data for answer engines", () => {
    expect(pageSrc()).toMatch(/application\/ld\+json/);
  });
  it("keeps interactivity in a dedicated client component", () => {
    expect(pageSrc()).toMatch(/LandingClient/);
    const clientSrc = fs.readFileSync(
      path.join(process.cwd(), "src", "app", "[locale]", "landing-client.tsx"),
      "utf8"
    );
    expect(clientSrc).toMatch(/["']use client["']/);
  });
});
