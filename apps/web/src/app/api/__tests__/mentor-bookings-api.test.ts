import { beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ user: null as { id: string } | null, rows: [] as unknown[], rpc: vi.fn(), calls: [] as Array<{ table: string; method: string; args: unknown[] }> }));
vi.mock("next/server", () => ({ NextResponse: { json: (body: unknown, init?: ResponseInit) => Response.json(body, init) } }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/server", () => ({ getRequestUserClient: vi.fn(async () => ({ auth: { getUser: async () => ({ data: { user: mocks.user } }) }, from: (table: string) => {
  const q: Record<string, unknown> = {};
  for (const method of ["select","eq","order"]) q[method] = (...args: unknown[]) => { mocks.calls.push({ table, method, args }); return q; };
  q.maybeSingle = async () => ({ data: mocks.rows[0] ?? null, error: null });
  q.then = (resolve: (value: unknown) => void) => resolve({ data: mocks.rows, error: null });
  return q;
}, rpc: mocks.rpc })) }));
import { GET as bookingGET } from "@/app/api/mentors/bookings/[bookingId]/route";
import { GET as detailsGET } from "@/app/api/mentors/bookings/[bookingId]/details/route";
import { POST as cancelPOST } from "@/app/api/mentors/bookings/[bookingId]/cancel/route";
import { POST as reschedulePOST } from "@/app/api/mentors/bookings/[bookingId]/reschedule/route";
const uuid = "11111111-1111-4111-8111-111111111111";
const request = (url: string, method = "GET", body?: unknown) => new Request(url, { method, ...(body ? { headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : {}) });
const context = (bookingId = uuid) => ({ params: Promise.resolve({ bookingId }) });
beforeEach(() => { mocks.user = { id: "user-1" }; mocks.rows = []; mocks.calls = []; mocks.rpc.mockReset(); });
describe("owner booking API", () => {
  it("scopes a booking read to the authenticated user", async () => {
    mocks.rows = [{ id: uuid, status: "confirmed", price_minor: 25000, currency: "EGP" }];
    const response = await bookingGET(request(`http://localhost/api/mentors/bookings/${uuid}`), context());
    expect(response.status).toBe(200);
    expect(mocks.calls).toContainEqual(expect.objectContaining({ table: "mentor_bookings", method: "eq", args: ["user_id", "user-1"] }));
    expect(JSON.stringify(await response.json())).not.toContain("meeting_url");
  });

  it("loads private meeting details only through the owner-checked RPC", async () => {
    mocks.rpc.mockResolvedValue({ data: [{ meeting_url: "https://meet.example.test/user-unique", instructions: null }], error: null });
    const response = await detailsGET(request(`http://localhost/api/mentors/bookings/${uuid}/details`), context());
    expect(response.status).toBe(200);
    expect(mocks.rpc).toHaveBeenCalledWith("get_mentor_booking_details", { p_booking_id: uuid });
    expect(await response.json()).toMatchObject({ details: { meeting_url: "https://meet.example.test/user-unique" } });
  });

  it("sends cancellation only through its transaction RPC with the client request key", async () => {
    mocks.rpc.mockResolvedValue({ data: { status: "cancelled_by_user" }, error: null });
    const response = await cancelPOST(request(`http://localhost/api/mentors/bookings/${uuid}/cancel`, "POST", { request_id: "11111111-1111-4111-8111-111111111112" }), context());
    expect(response.status).toBe(200);
    expect(mocks.rpc).toHaveBeenCalledWith("cancel_mentor_booking", { p_booking_id: uuid, p_request_id: "11111111-1111-4111-8111-111111111112" });
  });

  it("binds rescheduling to the path booking and sends target revision terms to SQL", async () => {
    const requestId = "11111111-1111-4111-8111-111111111113";
    const body = { booking_id: uuid, slot_id: "11111111-1111-4111-8111-111111111114", expected_slot_revision: 2, expected_offer_revision: 3, expected_price_minor: 40000, request_id: requestId };
    mocks.rpc.mockResolvedValue({ data: { booking_id: "new-booking" }, error: null });
    const mismatch = await reschedulePOST(request(`http://localhost/api/mentors/bookings/${requestId}/reschedule`, "POST", body), context(requestId));
    expect(mismatch.status).toBe(400);
    expect(mocks.rpc).not.toHaveBeenCalled();
    const response = await reschedulePOST(request(`http://localhost/api/mentors/bookings/${uuid}/reschedule`, "POST", body), context());
    expect(response.status).toBe(200);
    expect(mocks.rpc).toHaveBeenCalledWith("reschedule_mentor_booking", expect.objectContaining({ p_booking_id: uuid, p_new_slot_id: body.slot_id, p_expected_slot_revision: 2, p_expected_offer_revision: 3, p_expected_price_minor: 40000, p_request_id: requestId }));
  });
});
