import { beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ tier: "platform" as "platform" | "workspace", userRows: {} as Record<string, unknown>, serviceRows: {} as Record<string, unknown>, rpc: vi.fn(), rpcCalls: [] as Array<{ name: string; args: unknown }>, serviceCalls: [] as string[], uploads: [] as string[] }));
vi.mock("next/server", () => ({ NextResponse: { json: (body: unknown, init?: ResponseInit) => Response.json(body, init) } }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/admin", () => ({ requireAdminFromSupabase: vi.fn(async () => ({ user: { id: "admin-1" }, tier: mocks.tier, workspaceIds: [] })), toEnvelope: (error: unknown) => ({ status: 500, body: { error: error instanceof Error ? error.message : "failed" } }) }));
function builder(table: string, source: Record<string, unknown>, service = false) {
  const q: Record<string, unknown> = {};
  for (const method of ["select","eq","order","range","limit"]) q[method] = () => q;
  q.maybeSingle = async () => ({ data: (source[table] as unknown[] | undefined)?.[0] ?? null, error: null });
  q.then = (resolve: (value: unknown) => void) => resolve({ data: source[table] ?? [], error: null });
  return q;
}
vi.mock("@/lib/supabase/server", () => ({ getRequestUserClient: vi.fn(async () => ({ from: (table: string) => builder(table, mocks.userRows), rpc: async (name: string, args: unknown) => { mocks.rpcCalls.push({ name, args }); return mocks.rpc(name, args); } })), getRequestServiceClient: vi.fn(async () => ({ auth: { admin: { getUserById: async (id: string) => ({ data: { user: { id, email: "founder@example.test", user_metadata: { full_name: "Founder" } } }, error: null }) } }, from: (table: string) => { mocks.serviceCalls.push(table); return builder(table, mocks.serviceRows, true); }, storage: { from: () => ({ upload: async (path: string) => { mocks.uploads.push(path); return { data: { path }, error: null }; }, remove: async () => ({ data: [], error: null }), createSignedUrl: async (path: string) => ({ data: { signedUrl: `https://storage.test/${path}` }, error: null }) }) } })) }));
import { GET as mentorsGET } from "@/app/api/admin/mentors/route";
import { GET as taxonomyGET } from "@/app/api/admin/mentors/categories/route";
import { POST as actionsPOST } from "@/app/api/admin/mentors/actions/route";
import { GET as revocationsGET } from "@/app/api/admin/mentors/revocations/route";
import { GET as bookingsGET } from "@/app/api/admin/mentors/bookings/route";
import { GET as revocationGET, POST as revocationPOST } from "@/app/api/admin/mentors/revocations/[taskId]/route";
import { POST as photoPOST } from "@/app/api/admin/mentors/[mentorId]/photo/route";
const request = (url: string, method = "GET", body?: unknown) => new Request(url, { method, ...(body ? { headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : {}) });
const context = (mentorId: string) => ({ params: Promise.resolve({ mentorId }) });
beforeEach(() => { mocks.tier = "platform"; mocks.userRows = {}; mocks.serviceRows = {}; mocks.rpc.mockReset(); mocks.rpc.mockResolvedValue({ data: { saved: true }, error: null }); mocks.rpcCalls = []; mocks.serviceCalls = []; mocks.uploads = []; });
describe("platform mentor administration API", () => {
  it("denies a workspace admin before any service-role read", async () => {
    mocks.tier = "workspace";
    const response = await mentorsGET();
    expect(response.status).toBe(403);
    expect(mocks.serviceCalls).toHaveLength(0);
  });

  it("returns mentor catalog rows only to platform admins", async () => {
    mocks.serviceRows.mentor_profiles = [{ id: "mentor-1", display_name: "Mentor", status: "published", bio: "Operations", mentor_offerings: [{ id: "offer-1", price_minor: 25000, currency: "EGP" }], mentor_private_contacts: [{ email: "private@example.test" }] }];
    const response = await mentorsGET();
    expect(response.status).toBe(200);
    expect(JSON.stringify(await response.json())).toContain("private@example.test");
  });

  it("shows requester contact only in the platform-admin coordination queue", async () => {
    mocks.serviceRows.mentor_bookings = [{ id: "booking-1", user_id: "user-1", status: "confirmed", mentor_profiles: { display_name: "Mentor" } }];
    const response = await bookingsGET();
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ bookings: [{ id: "booking-1", user_contact: { email: "founder@example.test", name: "Founder" } }] });
    mocks.tier = "workspace";
    const denied = await bookingsGET();
    expect(denied.status).toBe(403);
  });

  it("returns all category and specialty records for platform-only catalog management", async () => {
    mocks.serviceRows.mentor_categories = [{ id: "cat-1", slug: "finance", name_en: "Finance", name_ar: "المالية", archived_at: null }];
    mocks.serviceRows.mentor_specialties = [{ id: "spec-1", category_id: "cat-1", slug: "cash-flow", name_en: "Cash flow", name_ar: "التدفق النقدي", archived_at: null }];
    const response = await taxonomyGET(request("http://localhost/api/admin/mentors/categories") as never);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ categories: [{ id: "cat-1", slug: "finance", name_en: "Finance", name_ar: "المالية", archived_at: null, specialties: [{ id: "spec-1", category_id: "cat-1", slug: "cash-flow", name_en: "Cash flow", name_ar: "التدفق النقدي", archived_at: null }] }] });
  });

  it("routes only validated platform-admin actions through the authenticated audit RPC", async () => {
    const response = await actionsPOST(request("http://localhost/api/admin/mentors/actions", "POST", { action: "upsert_category", payload: { slug: "finance", name_en: "Finance", name_ar: "المالية" }, reason: "initial setup" }) as never);
    expect(response.status).toBe(200);
    expect(mocks.rpcCalls[0]?.name).toBe("mentor_admin_action");
    expect(mocks.rpcCalls[0]?.args).toMatchObject({ p_action: "upsert_category", p_reason: "initial setup" });
    const invalid = await actionsPOST(request("http://localhost/api/admin/mentors/actions", "POST", { action: "run_arbitrary_sql", payload: {} }) as never);
    expect(invalid.status).toBe(400);
    expect(mocks.rpcCalls).toHaveLength(1);
    mocks.tier = "workspace";
    const denied = await actionsPOST(request("http://localhost/api/admin/mentors/actions", "POST", { action: "upsert_category", payload: { slug: "ops", name_en: "Ops", name_ar: "التشغيل" } }) as never);
    expect(denied.status).toBe(403);
    expect(mocks.rpcCalls).toHaveLength(1);
  });

  it("rejects DST gaps and requires an explicit offset to create a folded local slot", async () => {
    const offeringId = "11111111-1111-4111-8111-111111111113";
    const gap = await actionsPOST(request("http://localhost/api/admin/mentors/actions", "POST", { action: "create_slot", payload: { offering_id: offeringId, local_start: "2026-03-08T02:30", timezone: "America/New_York" } }) as never);
    expect(await gap.json()).toMatchObject({ code: "NONEXISTENT_LOCAL_TIME" });
    const folded = await actionsPOST(request("http://localhost/api/admin/mentors/actions", "POST", { action: "create_slot", payload: { offering_id: offeringId, local_start: "2026-11-01T01:30", timezone: "America/New_York" } }) as never);
    expect(await folded.json()).toMatchObject({ code: "AMBIGUOUS_LOCAL_TIME", choices: [-300, -240] });
    expect(mocks.rpcCalls).toHaveLength(0);
    const selected = await actionsPOST(request("http://localhost/api/admin/mentors/actions", "POST", { action: "create_slot", payload: { offering_id: offeringId, local_start: "2026-11-01T01:30", timezone: "America/New_York", utc_offset_minutes: -300 } }) as never);
    expect(selected.status).toBe(200);
    expect(mocks.rpcCalls.at(-1)?.args).toMatchObject({ p_payload: { offering_id: offeringId, timezone: "America/New_York", start_at: "2026-11-01T06:30:00.000Z" } });
  });

  it("keeps revocation secrets out of the operations queue response", async () => {
    mocks.serviceRows.mentor_link_revocations = [{ id: "task-1", task_kind: "link_revoke", status: "open", mentor_id: "mentor-1", secret_to_revoke: "https://meet.test/secret" }];
    const response = await revocationsGET(request("http://localhost/api/admin/mentors/revocations") as never);
    expect(response.status).toBe(200);
    expect(JSON.stringify(await response.json())).not.toContain("https://meet.test/secret");
  });

  it("reveals a revocation credential only on its platform-admin task detail and can confirm completion", async () => {
    mocks.userRows.mentor_link_revocations = [{ id: "11111111-1111-4111-8111-111111111111", task_kind: "link_revoke", status: "open", secret_to_revoke: "https://meet.test/secret" }];
    const taskId = "11111111-1111-4111-8111-111111111111";
    const detail = await revocationGET(request(`http://localhost/api/admin/mentors/revocations/${taskId}`) as never, { params: Promise.resolve({ taskId }) });
    expect(detail.status).toBe(200);
    expect(JSON.stringify(await detail.json())).toContain("https://meet.test/secret");
    const confirmed = await revocationPOST(request(`http://localhost/api/admin/mentors/revocations/${taskId}`, "POST") as never, { params: Promise.resolve({ taskId }) });
    expect(confirmed.status).toBe(200);
    expect(mocks.rpcCalls.at(-1)?.args).toMatchObject({ p_action: "confirm_revocation", p_payload: { task_id: taskId } });
  });

  it("rejects SVG and mismatched image bytes before uploading a mentor photo", async () => {
    const mentorId = "11111111-1111-4111-8111-111111111111";
    const svg = new FormData();
    svg.append("file", new File(["<svg/>"] , "photo.svg", { type: "image/svg+xml" }));
    const response = await photoPOST(new Request(`http://localhost/api/admin/mentors/${mentorId}/photo`, { method: "POST", body: svg }) as never, context(mentorId));
    expect(response.status).toBe(400);
    const spoofed = new FormData();
    spoofed.append("file", new File(["<svg/>"] , "photo.png", { type: "image/png" }));
    const invalidBytes = await photoPOST(new Request(`http://localhost/api/admin/mentors/${mentorId}/photo`, { method: "POST", body: spoofed }) as never, context(mentorId));
    expect(invalidBytes.status).toBe(400);
    expect(mocks.uploads).toHaveLength(0);
  });

  it("uploads a verified raster image and stores only its generated private object path", async () => {
    const mentorId = "11111111-1111-4111-8111-111111111111";
    mocks.serviceRows.mentor_profiles = [{ id: mentorId }];
    const form = new FormData();
    form.append("file", new File([Uint8Array.from([137,80,78,71,13,10,26,10])], "photo.png", { type: "image/png" }));
    const response = await photoPOST(new Request(`http://localhost/api/admin/mentors/${mentorId}/photo`, { method: "POST", body: form }) as never, context(mentorId));
    expect(response.status).toBe(200);
    expect(mocks.uploads[0]).toMatch(new RegExp(`^${mentorId}/[0-9a-f-]+\\.png$`));
    expect(mocks.rpcCalls.at(-1)?.args).toMatchObject({ p_action: "upsert_contact", p_payload: { mentor_id: mentorId, photo_path: mocks.uploads[0] } });
  });

  it("does not inspect storage for a workspace admin photo upload", async () => {
    mocks.tier = "workspace";
    const mentorId = "11111111-1111-4111-8111-111111111111";
    const form = new FormData();
    form.append("file", new File([Uint8Array.from([137,80,78,71,13,10,26,10])], "photo.png", { type: "image/png" }));
    const response = await photoPOST(new Request(`http://localhost/api/admin/mentors/${mentorId}/photo`, { method: "POST", body: form }) as never, context(mentorId));
    expect(response.status).toBe(403);
    expect(mocks.serviceCalls).toHaveLength(0);
    expect(mocks.uploads).toHaveLength(0);
  });
});
