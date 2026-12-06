import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ user: null as { id: string } | null, rows: {} as Record<string, unknown>, rpc: vi.fn(), calls: [] as Array<{ table: string; method: string; args: unknown[] }>, signedUrl: "https://storage.example.test/signed" }));
vi.mock("next/server", () => ({ NextResponse: { json: (body: unknown, init?: ResponseInit) => Response.json(body, init) } }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/server", () => ({ getRequestUserClient: vi.fn(async () => ({ auth: { getUser: async () => ({ data: { user: mocks.user } }) }, from: (table: string) => {
  const q: Record<string, unknown> = {};
  for (const method of ["select","eq","neq","in","gte","lte","ilike","or","order","range","limit"]) q[method] = (...args: unknown[]) => { mocks.calls.push({ table, method, args }); return q; };
  q.maybeSingle = async () => ({ data: (mocks.rows[table] as unknown[] | undefined)?.[0] ?? null, error: null });
  q.single = async () => ({ data: (mocks.rows[table] as unknown[] | undefined)?.[0] ?? null, error: null });
  q.then = (resolve: (value: unknown) => void) => resolve({ data: mocks.rows[table] ?? [], error: null });
  return q;
}, rpc: mocks.rpc })), getRequestServiceClient: vi.fn(async () => ({ from: (table: string) => {
  const q: Record<string, unknown> = {};
  for (const method of ["select","eq","maybeSingle"]) q[method] = () => q;
  q.maybeSingle = async () => ({ data: (mocks.rows[table] as unknown[] | undefined)?.[0] ?? null, error: null });
  q.then = (resolve: (value: unknown) => void) => resolve({ data: mocks.rows[table] ?? [], error: null });
  return q;
}, storage: { from: () => ({ createSignedUrl: async () => ({ data: { signedUrl: mocks.signedUrl }, error: null }) }) } })) }));

import { GET as mentorsGET } from "@/app/api/mentors/route";
import { GET as categoriesGET } from "@/app/api/mentors/categories/route";
import { GET as mentorGET } from "@/app/api/mentors/[mentorId]/route";
import { GET as slotsGET } from "@/app/api/mentors/[mentorId]/slots/route";
import { GET as photoGET } from "@/app/api/mentors/[mentorId]/photo/route";
import { POST as bookingsPOST } from "@/app/api/mentors/bookings/route";

const request = (url: string, init?: RequestInit) => new Request(url, init);
const context = (mentorId: string) => ({ params: Promise.resolve({ mentorId }) });

beforeEach(() => { mocks.user = { id: "user-1" }; mocks.rows = {}; mocks.calls = []; mocks.rpc.mockReset(); });

describe("mentor public and booking APIs", () => {
  it("requires an authenticated user before reading the directory", async () => {
    mocks.user = null;
    const response = await mentorsGET(request("http://localhost/api/mentors") as never);
    expect(response.status).toBe(401);
  });

  it("returns published mentors without private contacts or storage object paths", async () => {
    mocks.rows.mentor_profiles = [{ id: "mentor-1", slug: "finance", display_name: "Finance mentor", bio: "CFO", status: "published", timezone: "Africa/Cairo", photo_path: "private/path.jpg", mentor_offerings: [{ id: "offer-1", price_minor: 120000, currency: "EGP", duration_minutes: 60, modality: "platform_coordinated" }] }];
    const response = await mentorsGET(request("http://localhost/api/mentors?q=finance") as never);
    const body = await response.json();
    expect(response.status).toBe(200);
    expect(JSON.stringify(body)).not.toContain("private/path.jpg");
    expect(JSON.stringify(body)).not.toContain("mentor_private_contacts");
    expect(JSON.stringify(body)).not.toContain("email");
    expect(JSON.stringify(body)).toContain("120000");
  });

  it("applies category and price filters to the same nested offering query", async () => {
    const response = await mentorsGET(request("http://localhost/api/mentors?category_id=11111111-1111-4111-8111-111111111111&specialty_id=11111111-1111-4111-8111-111111111112&currency=EGP&min_price_minor=100&max_price_minor=500") as never);
    expect(response.status).toBe(200);
    expect(mocks.calls.some((call) => call.method === "select" && String(call.args[0]).includes("mentor_offerings!inner"))).toBe(true);
    expect(mocks.calls).toContainEqual(expect.objectContaining({ method: "eq", args: ["mentor_offerings.category_id", "11111111-1111-4111-8111-111111111111"] }));
    expect(mocks.calls).toContainEqual(expect.objectContaining({ method: "eq", args: ["mentor_offerings.specialty_id", "11111111-1111-4111-8111-111111111112"] }));
    expect(mocks.calls).toContainEqual(expect.objectContaining({ method: "gte", args: ["mentor_offerings.price_minor", 100] }));
    expect(mocks.calls).toContainEqual(expect.objectContaining({ method: "lte", args: ["mentor_offerings.price_minor", 500] }));
  });

  it("does not return an unpublished mentor profile", async () => {
    mocks.rows.mentor_profiles = [];
    const response = await mentorGET(request("http://localhost/api/mentors/hidden") as never, context("hidden"));
    expect(response.status).toBe(404);
  });

  it("returns the available category and specialty taxonomy", async () => {
    mocks.rows.mentor_categories = [{ id: "cat-1", slug: "finance", name_en: "Finance", name_ar: "المالية" }];
    mocks.rows.mentor_specialties = [{ id: "spec-1", category_id: "cat-1", slug: "cash-flow", name_en: "Cash flow", name_ar: "التدفق النقدي" }];
    const response = await categoriesGET(request("http://localhost/api/mentors/categories") as never);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ categories: [{ id: "cat-1", slug: "finance", name_en: "Finance", name_ar: "المالية", specialties: [{ id: "spec-1", slug: "cash-flow", name_en: "Cash flow", name_ar: "التدفق النقدي" }] }] });
  });

  it("lists only safe future slots for the selected mentor", async () => {
    mocks.rows.mentor_availability_slots = [{ id: "slot-1", mentor_id: "mentor-1", start_at: "2027-01-03T10:00:00Z", end_at: "2027-01-03T11:00:00Z", timezone: "Africa/Cairo", status: "open", revision: 1 }];
    const response = await slotsGET(request("http://localhost/api/mentors/mentor-1/slots") as never, context("mentor-1"));
    expect(response.status).toBe(200);
    expect(JSON.stringify(await response.json())).not.toContain("meeting_url");
  });

  it("signs a private photo only after confirming the mentor is published", async () => {
    mocks.rows.mentor_profiles = [{ id: "mentor-1", status: "published" }];
    mocks.rows.mentor_private_contacts = [{ photo_path: "random/mentor.webp" }];
    const response = await photoGET(request("http://localhost/api/mentors/mentor-1/photo") as never, context("mentor-1"));
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ url: mocks.signedUrl, expires_in_seconds: 300 });
    mocks.rows.mentor_profiles = [];
    const hidden = await photoGET(request("http://localhost/api/mentors/hidden/photo") as never, context("hidden"));
    expect(hidden.status).toBe(404);
  });

  it("passes an authenticated booking request to the atomic SQL RPC", async () => {
    mocks.rpc.mockResolvedValue({ data: { booking_id: "booking-1", status: "confirmed" }, error: null });
    const response = await bookingsPOST(request("http://localhost/api/mentors/bookings", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ slot_id: "11111111-1111-4111-8111-111111111113", expected_slot_revision: 1, expected_offer_revision: 2, expected_price_minor: 120000, request_id: "11111111-1111-4111-8111-111111111111" }) }) as never);
    expect(response.status).toBe(201);
    expect(mocks.rpc).toHaveBeenCalledWith("book_mentor_slot", expect.objectContaining({ p_slot_id: "11111111-1111-4111-8111-111111111113", p_expected_offer_revision: 2, p_expected_price_minor: 120000 }));
    expect(JSON.stringify(await response.json())).not.toContain("meeting_url");
  });

  it("normalizes slot race conflicts without leaking database messages", async () => {
    mocks.rpc.mockResolvedValue({ data: null, error: { message: "SLOT_CONFLICT; private sql detail", code: "P0001" } });
    const response = await bookingsPOST(request("http://localhost/api/mentors/bookings", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ slot_id: "11111111-1111-4111-8111-111111111113", expected_slot_revision: 1, expected_offer_revision: 1, expected_price_minor: 120000, request_id: "11111111-1111-4111-8111-111111111112" }) }) as never);
    expect(response.status).toBe(409);
    expect(JSON.stringify(await response.json())).not.toContain("private sql detail");
  });
});
