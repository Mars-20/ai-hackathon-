// Feature: professional-ai-harness, Property 18: Apollo writes target prospects only
//
// Property 18 (design.md):
//   For any `prospect_search` operation the write MUST go to the `prospects`
//   table only. Any attempt to write to `leads` or `messages` (from app code or
//   any Skill Pack) MUST be rejected at the database level.
//
// No live database is available in this workspace, so the rule is proven twice:
//   1. against the pure rule module (`@/lib/compliance/apollo-limit`), which is
//      the single source of truth the database triggers mirror, and
//   2. against the database trigger simulation exported by the same module.
//
// The static proof that the database itself enforces the same rule lives in
// `src/app/api/__tests__/apollo-hard-limit.test.ts`.

import * as fc from "fast-check";
import { describe, expect, it } from "vitest";

import {
  APOLLO_FORBIDDEN_TABLES,
  APOLLO_LEAD_SOURCE,
  APOLLO_PROSPECT_TABLE,
  APOLLO_WRITE_SCOPE,
  ApolloLimitViolation,
  assertApolloWriteTarget,
  isApolloWriteTargetAllowed,
  scopeWritesToProspects,
  simulateLeadWrite,
  simulateMessageWrite,
  type ApolloWritableClient,
} from "@/lib/compliance/apollo-limit";

const FC_SEED = 20261021;
const NUM_RUNS = 300;

/** Every table a Skill Pack could plausibly try to write Apollo data into. */
const TABLE_ALPHABET = fc.constantFrom(
  "prospects",
  "leads",
  "messages",
  "lead_messages",
  "message_queue",
  "apollo_cache",
  "prospect_search_results",
  "Leads",
  "MESSAGES",
);

const LEAD_SOURCE_ALPHABET = fc.constantFrom(
  "founder_list",
  "signup_form",
  "community",
  "prospect_manual_convert",
  APOLLO_LEAD_SOURCE,
);

const WRITE_KINDS = ["insert", "update", "upsert", "delete"] as const;
type WriteKind = (typeof WRITE_KINDS)[number];

interface ProspectRow {
  startupId: string;
  apolloId: string;
  companyName: string;
  email: string;
}

const rowArb: fc.Arbitrary<ProspectRow> = fc.record({
  startupId: fc.uuid(),
  apolloId: fc.stringMatching(/^[0-9a-f]{8}$/),
  companyName: fc.string({ minLength: 1, maxLength: 30 }),
  email: fc.emailAddress(),
});

interface RecordingClient extends ApolloWritableClient {
  calls: Array<{ table: string; kind: WriteKind }>;
}

function createRecordingClient(): RecordingClient {
  const calls: Array<{ table: string; kind: WriteKind }> = [];
  const client: RecordingClient = {
    calls,
    from(table: string) {
      return {
        insert: async () => {
          calls.push({ table, kind: "insert" });
          return { error: null };
        },
        update: async () => {
          calls.push({ table, kind: "update" });
          return { error: null };
        },
        upsert: async () => {
          calls.push({ table, kind: "upsert" });
          return { error: null };
        },
        delete: async () => {
          calls.push({ table, kind: "delete" });
          return { error: null };
        },
      };
    },
  };
  return client;
}

describe("Property 18: Apollo hard limit", () => {
  it("permits every write only when the target table is prospects", () => {
    fc.assert(
      fc.property(
        TABLE_ALPHABET,
        fc.constantFrom(...WRITE_KINDS),
        rowArb,
        (table: string, kind: WriteKind, row: ProspectRow) => {
          const client = createRecordingClient();
          const scoped = scopeWritesToProspects(client);
          const payload = [row];

          let rejected = false;
          try {
            if (kind === "insert") void scoped.from(table).insert(payload);
            else if (kind === "update") void scoped.from(table).update(payload);
            else if (kind === "upsert") void scoped.from(table).upsert(payload);
            else void scoped.from(table).delete?.();
          } catch (error) {
            rejected = error instanceof ApolloLimitViolation;
          }

          if (table === APOLLO_PROSPECT_TABLE) {
            expect(rejected).toBe(false);
            expect(isApolloWriteTargetAllowed(table)).toBe(true);
          } else {
            expect(rejected).toBe(true);
            expect(isApolloWriteTargetAllowed(table)).toBe(false);
            // A rejected write never reaches the database.
            expect(client.calls).toHaveLength(0);
          }
        },
      ),
      { numRuns: NUM_RUNS, seed: FC_SEED },
    );
  });

  it("never lets an Apollo write reach leads or messages", () => {
    fc.assert(
      fc.property(
        fc.array(fc.constantFrom(...APOLLO_FORBIDDEN_TABLES), { minLength: 1, maxLength: 4 }),
        rowArb,
        (tables: string[], row: ProspectRow) => {
          const client = createRecordingClient();
          const scoped = scopeWritesToProspects(client);

          for (const table of tables) {
            expect(() => assertApolloWriteTarget(table)).toThrow(ApolloLimitViolation);
            expect(() => scoped.from(table).insert([row])).toThrow(ApolloLimitViolation);
          }
          expect(client.calls).toHaveLength(0);
        },
      ),
      { numRuns: NUM_RUNS, seed: FC_SEED },
    );
  });

  it("rejects every lead row that claims the apollo source", () => {
    fc.assert(
      fc.property(
        LEAD_SOURCE_ALPHABET,
        fc.option(fc.uuid(), { nil: undefined }),
        (source: string, sourceProspectId: string | undefined) => {
          const rejection = simulateLeadWrite({ source, sourceProspectId });
          if (source === APOLLO_LEAD_SOURCE) {
            expect(rejection).toMatch(/Apollo hard limit \(403\)/);
            expect(rejection).toMatch(/never be written to leads/);
          } else if (
            sourceProspectId !== undefined &&
            source !== "prospect_manual_convert"
          ) {
            expect(rejection).toMatch(/Apollo hard limit \(403\)/);
            expect(rejection).toMatch(/manual conversion/);
          } else {
            expect(rejection).toBeNull();
          }
        },
      ),
      { numRuns: NUM_RUNS, seed: FC_SEED },
    );
  });

  it("rejects every message attached to a lead that carries Apollo provenance", () => {
    fc.assert(
      fc.property(
        fc.option(LEAD_SOURCE_ALPHABET, { nil: undefined }),
        fc.option(fc.uuid(), { nil: undefined }),
        (source: string | undefined, sourceProspectId: string | undefined) => {
          const rejection = simulateMessageWrite({ source, sourceProspectId });
          if (source === APOLLO_LEAD_SOURCE || sourceProspectId !== undefined) {
            expect(rejection).toMatch(/Apollo hard limit \(403\)/);
            expect(rejection).toMatch(/Apollo provenance/);
          } else {
            expect(rejection).toBeNull();
          }
        },
      ),
      { numRuns: NUM_RUNS, seed: FC_SEED },
    );
  });

  it("pins the write scope to prospects", () => {
    expect(APOLLO_WRITE_SCOPE).toBe(APOLLO_PROSPECT_TABLE);
    expect(APOLLO_FORBIDDEN_TABLES).toEqual(["leads", "messages"]);
  });
});
