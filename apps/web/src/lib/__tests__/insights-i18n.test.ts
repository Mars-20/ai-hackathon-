// apps/web/src/lib/__tests__/insights-i18n.test.ts
import { describe, it, expect } from "vitest";
import ar from "../../../messages/ar.json";
import en from "../../../messages/en.json";
import { INSIGHT_LABELS, insightLabel } from "@/lib/assistant/insights";

function get(msgs: unknown, key: string): string | undefined {
  const value = key.split(".").reduce<unknown>(
    (acc, part) =>
      typeof acc === "object" && acc !== null
        ? (acc as Record<string, unknown>)[part]
        : undefined,
    msgs
  );
  return typeof value === "string" ? value : undefined;
}

function leaves(node: unknown, prefix: string): string[] {
  if (typeof node !== "object" || node === null) return [prefix];
  return Object.entries(node as Record<string, unknown>).flatMap(([key, value]) =>
    leaves(value, prefix ? `${prefix}.${key}` : key)
  );
}

describe("insight label keys", () => {
  it("every label key is translatable in the English catalogue", () => {
    for (const [key, label] of Object.entries(INSIGHT_LABELS)) {
      expect(get(en, key), key).toBe(label);
    }
  });

  it("every label key is translatable in the Arabic catalogue", () => {
    for (const key of Object.keys(INSIGHT_LABELS)) {
      expect(get(ar, key), key).toEqual(expect.any(String));
    }
  });

  it("the catalogues hold no orphan label key", () => {
    const catalogue = [
      ...leaves(en.insights, "insights"),
      ...leaves(en.summary, "summary"),
    ];
    expect(catalogue.sort()).toEqual(Object.keys(INSIGHT_LABELS).sort());
  });

  it("an unknown label key is returned unchanged", () => {
    expect(insightLabel("insights.notAKnownKey")).toBe("insights.notAKnownKey");
  });
});
