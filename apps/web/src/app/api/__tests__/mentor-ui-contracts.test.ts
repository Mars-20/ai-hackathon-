import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const appRoot = resolve(__dirname, "../../../../");
const readApp = (relativePath: string) => readFileSync(join(appRoot, relativePath), "utf8");
const en = JSON.parse(readApp("messages/en.json")) as Record<string, unknown>;
const ar = JSON.parse(readApp("messages/ar.json")) as Record<string, unknown>;

function keyPaths(value: unknown, prefix = ""): string[] {
  if (!value || typeof value !== "object" || Array.isArray(value)) return [prefix];
  return Object.entries(value).flatMap(([key, child]) =>
    keyPaths(child, prefix ? `${prefix}.${key}` : key),
  );
}

function nested(value: Record<string, unknown>, ...keys: string[]): unknown {
  return keys.reduce<unknown>((current, key) => {
    if (!current || typeof current !== "object") return undefined;
    return (current as Record<string, unknown>)[key];
  }, value);
}

describe("mentor dashboard UI contracts", () => {
  it("keeps user and admin copy structurally complete in Arabic and English", () => {
    expect(nested(en, "mentors")).toBeTruthy();
    expect(nested(en, "admin", "mentors")).toBeTruthy();
    expect(keyPaths(nested(en, "mentors"))).toEqual(keyPaths(nested(ar, "mentors")));
    expect(keyPaths(nested(en, "admin", "mentors"))).toEqual(
      keyPaths(nested(ar, "admin", "mentors")),
    );
  });

  it("keeps mentor pages private from search indexing and gates admin UI to platform admins", () => {
    const directoryPage = readApp("src/app/[locale]/dashboard/mentors/page.tsx");
    const adminPage = readApp("src/app/[locale]/admin/mentors/page.tsx");
    const dashboard = readApp("src/app/[locale]/dashboard/page.tsx");

    expect(directoryPage).toContain('index: false, follow: false');
    expect(adminPage).toContain('index: false, follow: false');
    expect(adminPage).toContain('context.tier !== "platform"');
    expect(dashboard).toContain('withLocale("/dashboard/mentors", locale)');
  });

  it("exposes localized search, availability, loading, empty, and error states", () => {
    const directory = readApp("src/app/[locale]/dashboard/mentors/MentorDirectory.tsx");
    const profile = readApp("src/app/[locale]/dashboard/mentors/MentorProfile.tsx");

    expect(directory).toContain('useTranslations("mentors")');
    expect(directory).toContain('t("searchPlaceholder")');
    expect(directory).toContain('"emptyTitle"');
    expect(directory).toContain('"catalogEmptyTitle"');
    expect(directory).toContain('role="alert"');
    expect(profile).toContain('/slots?offering_id=');
    expect(profile).toContain('request_id: intentId');
    expect(profile).toContain('t("timezoneNotice"');
    expect(profile).toContain('role="alert"');
    expect(profile).toContain('t("noPaymentNotice")');
  });

  it("loads private meeting details on demand and supports booking follow-up actions", () => {
    const bookings = readApp("src/app/[locale]/dashboard/mentors/MyMentorBookings.tsx");
    const admin = readApp("src/app/[locale]/admin/mentors/MentorManagement.tsx");

    expect(bookings).toContain('kind === "details" ? "details"');
    expect(bookings).toContain('action(booking.id, "details")');
    expect(bookings).toContain('action(booking.id, "cancel")');
    expect(bookings).toContain('confirmReschedule');
    expect(bookings).toContain('role="alert"');
    expect(admin).toContain('/api/admin/mentors/actions');
    expect(admin).toContain('/api/admin/mentors/bookings');
    expect(admin).toContain('/api/admin/mentors/revocations');
    expect(admin).toContain('role="alert"');
    expect(admin).toContain('local_start');
  });
});
