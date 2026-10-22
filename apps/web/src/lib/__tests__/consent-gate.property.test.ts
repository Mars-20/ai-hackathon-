// Feature: professional-ai-harness, Property 19: consent gate rejects every unconsented send
//
// Property 19 (design.md):
//   For any attempt to send an external message to a lead, `consent_given = true`
//   MUST be verified in `leads`. Any send attempt to a lead without explicit
//   consent MUST be rejected immediately.
//
// The property is checked against randomly generated lead records: the send is
// attempted for every combination of consent flag, unsubscribed flag and lead
// existence, and the outcome must always agree with the stored consent.

import * as fc from "fast-check";
import { describe, expect, it } from "vitest";

import {
  ConsentDeniedError,
  sendWithConsentGate,
  type LeadConsentRecord,
  type LeadConsentStore,
} from "@/lib/compliance/consent-gate";

const FC_SEED = 20261021;
const NUM_RUNS = 300;

const WORKSPACE_ID = "11111111-1111-4111-8111-111111111111";
const OTHER_WORKSPACE_ID = "22222222-2222-4222-8222-222222222222";

interface LeadState {
  exists: boolean;
  consentGiven: boolean;
  unsubscribed: boolean;
  sameWorkspace: boolean;
}

const leadStateArb: fc.Arbitrary<LeadState> = fc.record({
  exists: fc.boolean(),
  consentGiven: fc.boolean(),
  unsubscribed: fc.boolean(),
  sameWorkspace: fc.boolean(),
});

function buildStore(state: LeadState, leadId: string): LeadConsentStore {
  const record: LeadConsentRecord = {
    id: leadId,
    workspaceId: state.sameWorkspace ? WORKSPACE_ID : OTHER_WORKSPACE_ID,
    consentGiven: state.consentGiven,
    unsubscribed: state.unsubscribed,
    consentTimestamp: state.consentGiven ? "2026-01-01T00:00:00.000Z" : null,
    consentText: state.consentGiven ? "I agree to be contacted." : null,
  };

  return {
    async findById(id: string) {
      if (!state.exists || id !== leadId) return null;
      return record;
    },
  };
}

/** The send must only be attempted when consent is present and not revoked. */
function sendMustBeAllowed(state: LeadState): boolean {
  if (!state.exists) return false;
  if (!state.sameWorkspace) return false;
  if (state.unsubscribed) return false;
  return state.consentGiven;
}

describe("Property 19: consent gate", () => {
  it("rejects every send that is not backed by explicit consent", async () => {
    await fc.assert(
      fc.asyncProperty(fc.uuid(), leadStateArb, async (leadId: string, state: LeadState) => {
        let sendAttempted = false;
        let rejected = false;

        try {
          await sendWithConsentGate(
            leadId,
            async () => {
              sendAttempted = true;
              return "sent";
            },
            {
              workspaceId: WORKSPACE_ID,
              requestedBy: "55555555-5555-4555-8555-555555555555",
              store: buildStore(state, leadId),
            },
          );
        } catch (error) {
          rejected = error instanceof ConsentDeniedError;
        }

        if (sendMustBeAllowed(state)) {
          expect(rejected).toBe(false);
          expect(sendAttempted).toBe(true);
        } else {
          expect(rejected).toBe(true);
          // The send is never attempted for a lead without consent.
          expect(sendAttempted).toBe(false);
        }
      }),
      { numRuns: NUM_RUNS, seed: FC_SEED },
    );
  });

  it("rejects immediately, before any side effect, when consent is absent", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.uuid(),
        fc.boolean(),
        fc.boolean(),
        async (leadId: string, consentGiven: boolean, unsubscribed: boolean) => {
          const store = buildStore(
            { exists: true, consentGiven, unsubscribed, sameWorkspace: true },
            leadId,
          );

          let outcome: "sent" | "rejected" = "sent";
          try {
            await sendWithConsentGate(leadId, async () => "sent", {
              workspaceId: WORKSPACE_ID,
              requestedBy: "55555555-5555-4555-8555-555555555555",
              store,
            });
          } catch (error) {
            outcome = error instanceof ConsentDeniedError ? "rejected" : "sent";
          }

          if (consentGiven && !unsubscribed) {
            expect(outcome).toBe("sent");
          } else {
            expect(outcome).toBe("rejected");
          }
        },
      ),
      { numRuns: NUM_RUNS, seed: FC_SEED },
    );
  });
});
