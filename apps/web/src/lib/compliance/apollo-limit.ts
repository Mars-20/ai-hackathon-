// Apollo hard limit (Req 11.4, Property 18).
//
// Apollo research data is search-only. It may be persisted in `prospects` and
// nowhere else. A lead may only carry Apollo provenance through an explicit
// manual conversion, and a message may never be attached to a lead that still
// carries Apollo provenance.
//
// This module is pure. It owns the rule; the database enforces the same rule
// through the triggers in
// `supabase/migrations/20261021000001_compliance_privacy.sql`.

/** The only table an Apollo operation may write to. */
export const APOLLO_PROSPECT_TABLE = "prospects";

/** Tables an Apollo operation must never reach. */
export const APOLLO_FORBIDDEN_TABLES: readonly string[] = ["leads", "messages"];

/** The write scope pinned for an Apollo transaction. */
export const APOLLO_WRITE_SCOPE = "prospects";

/** The only lead source that may carry a converted prospect. */
export const PROSPECT_MANUAL_CONVERT_SOURCE = "prospect_manual_convert";

/** The lead source Apollo research must never claim. */
export const APOLLO_LEAD_SOURCE = "apollo";

export class ApolloLimitViolation extends Error {
  readonly code = "apollo_hard_limit";
  readonly table: string;

  constructor(table: string) {
    super(
      `Apollo hard limit (403): an Apollo operation may not write to ${table}. Write to ${APOLLO_PROSPECT_TABLE} instead.`,
    );
    this.name = "ApolloLimitViolation";
    this.table = table;
  }
}

/** True when the table is a legal target of an Apollo write. */
export function isApolloWriteTargetAllowed(table: string): boolean {
  return table === APOLLO_PROSPECT_TABLE;
}

/** Throws `ApolloLimitViolation` when the table is not `prospects`. */
export function assertApolloWriteTarget(table: string): void {
  if (!isApolloWriteTargetAllowed(table)) throw new ApolloLimitViolation(table);
}

export interface ApolloWriteResult {
  error: { message: string } | null;
}

export interface ApolloWritableTable {
  insert(rows: unknown): Promise<ApolloWriteResult>;
  update(rows: unknown): Promise<ApolloWriteResult>;
  upsert(rows: unknown): Promise<ApolloWriteResult>;
  delete?(): Promise<ApolloWriteResult>;
}

export interface ApolloWritableClient {
  from(table: string): ApolloWritableTable;
}

/**
 * Wraps a Supabase client so every write it performs is limited to the
 * `prospects` table. Any attempt to write to `leads` or `messages` throws
 * before it reaches the database.
 */
export function scopeWritesToProspects(client: ApolloWritableClient): ApolloWritableClient {
  return {
    from(table: string): ApolloWritableTable {
      assertApolloWriteTarget(table);
      const target = client.from(table);
      return {
        insert: (rows: unknown) => target.insert(rows),
        update: (rows: unknown) => target.update(rows),
        upsert: (rows: unknown) => target.upsert(rows),
        ...(target.delete ? { delete: () => target.delete!() } : {}),
      };
    },
  };
}

/**
 * Simulates the database trigger `public.leads_reject_apollo_provenance`.
 * Returns the rejection reason, or `null` when the write is allowed.
 */
export function simulateLeadWrite(
  row: { source?: string | null; sourceProspectId?: string | null },
): string | null {
  if (row.source === APOLLO_LEAD_SOURCE) {
    return "Apollo hard limit (403): Apollo research data must never be written to leads. Write to prospects instead.";
  }
  if (
    row.sourceProspectId !== undefined &&
    row.sourceProspectId !== null &&
    row.source !== PROSPECT_MANUAL_CONVERT_SOURCE
  ) {
    return "Apollo hard limit (403): a lead may only carry a converted prospect through a manual conversion.";
  }
  return null;
}

/**
 * Simulates the database trigger `public.messages_reject_apollo_provenance`.
 * Returns the rejection reason, or `null` when the write is allowed.
 */
export function simulateMessageWrite(
  lead: { source?: string | null; sourceProspectId?: string | null } | null,
): string | null {
  if (!lead) return null;
  if (lead.source === APOLLO_LEAD_SOURCE) {
    return "Apollo hard limit (403): this lead carries Apollo provenance; a message may only be attached to a manually converted lead.";
  }
  if (lead.sourceProspectId !== undefined && lead.sourceProspectId !== null) {
    return "Apollo hard limit (403): this lead carries Apollo provenance; a message may only be attached to a manually converted lead.";
  }
  return null;
}
