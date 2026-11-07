// Metadata placement pins. Regression guard for the Lighthouse finding
// (2026-10-13): async root generateMetadata awaiting request data streams
// <title>/<meta>/<link> tags into <body>, where crawlers ignore them.
// Rule: root metadata is a static export; locale metadata resolves from
// route params (never getLocale()/getMessages(), both request-scoped).
import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";

const src = (p: string) =>
  fs.readFileSync(path.join(process.cwd(), "src", ...p.split("/")), "utf8");

describe("metadata placement (head, not body)", () => {
  it("root layout uses a static metadata export, never async generateMetadata", () => {
    const root = src("app/layout.tsx");
    expect(root).not.toMatch(/function generateMetadata|const generateMetadata/);
    expect(root).toMatch(/export const metadata/);
  });
  it("[locale] layout resolves metadata locale from params", () => {
    const layout = src("app/[locale]/layout.tsx");
    expect(layout).toMatch(/export async function generateMetadata/);
    expect(layout).toMatch(/params/);
  });
  it("guides index metadata avoids request-scoped next-intl", () => {
    const index = src("app/[locale]/guides/page.tsx");
    expect(index).not.toMatch(/next-intl\/server/);
  });
});
