/**
 * Data-retention range validation (Req 11.2).
 *
 * Deliberately free of database and session imports: the rule must stay
 * unit-testable and property-testable without a live Supabase project.
 * `tenant-customization.ts` re-exports this API for the public surface.
 */

/** Shortest retention window a tenant may configure: 6 months. */
export const MIN_RETENTION_MONTHS = 6;

/** Longest retention window a tenant may configure: 84 months (7 years). */
export const MAX_RETENTION_MONTHS = 84;

export interface RetentionValidationResult {
  valid: boolean;
  error?: string;
}

/**
 * Validates a tenant data-retention window.
 *
 * The accepted range mirrors the database constraint
 * `check (data_retention_months between 6 and 84)` on
 * `tenant_customizations` — the two must never drift apart.
 */
export function validateRetentionMonths(
  months: number
): RetentionValidationResult {
  if (typeof months !== "number" || !Number.isInteger(months)) {
    return {
      valid: false,
      error:
        `Data retention must be a whole number of months, got ` +
        `${String(months)}.`,
    };
  }
  if (months < MIN_RETENTION_MONTHS || months > MAX_RETENTION_MONTHS) {
    return {
      valid: false,
      error:
        `Data retention must be between ${MIN_RETENTION_MONTHS} and ` +
        `${MAX_RETENTION_MONTHS} months, got ${months}.`,
    };
  }
  return { valid: true };
}
