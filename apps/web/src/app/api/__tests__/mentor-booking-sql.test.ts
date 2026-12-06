import { PGlite } from "@electric-sql/pglite";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";
import { readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

let db: PGlite;
let slotHour = 4;
const userId = randomUUID();
const otherUserId = randomUUID();
const adminId = randomUUID();
const migrationPath = fileURLToPath(
  new URL("../../../../../../supabase/migrations/20261205000000_mentor_consultations.sql", import.meta.url),
);

async function asUser<T>(id: string, query: () => Promise<T>): Promise<T> {
  await db.query("select set_config('request.jwt.claim.sub',$1,false)", [id]);
  return query();
}

async function asAuthenticatedRole<T>(id: string, query: () => Promise<T>): Promise<T> {
  await db.query("select set_config('request.jwt.claim.sub',$1,false)", [id]);
  await db.exec("set role authenticated");
  try { return await query(); } finally { await db.exec("reset role"); }
}

async function seedMentor(startHours = slotHour) {
  slotHour += 3;
  const mentorId = randomUUID();
  const categoryId = randomUUID();
  const specialtyId = randomUUID();
  const offerId = randomUUID();
  const slotId = randomUUID();
  await db.query("insert into mentor_categories(id,name_en,name_ar,slug) values($1,'Finance','المالية',$2)", [categoryId, randomUUID()]);
  await db.query("insert into mentor_specialties(id,category_id,name_en,name_ar,slug) values($1,$2,'Planning','التخطيط',$3)", [specialtyId, categoryId, randomUUID()]);
  await db.query("insert into mentor_profiles(id,display_name,slug,bio,timezone,status) values($1,'Finance mentor',$2,'Founder and CFO','Africa/Cairo','published')", [mentorId, randomUUID()]);
  await db.query("insert into mentor_offerings(id,mentor_id,category_id,specialty_id,title_en,title_ar,duration_minutes,price_minor,currency,modality,revision,is_active) values($1,$2,$3,$4,'Session','جلسة',60,10000,'EGP','platform_coordinated',1,true)", [offerId, mentorId, categoryId, specialtyId]);
  await db.query("insert into mentor_availability_slots(id,mentor_id,offering_id,start_at,end_at,timezone,status,revision) values($1,$2,$3,now()+($4||' hours')::interval,now()+($4||' hours')::interval+interval '60 minutes','Africa/Cairo','open',1)", [slotId, mentorId, offerId, String(startHours)]);
  return { mentorId, categoryId, specialtyId, offerId, slotId };
}

beforeAll(async () => {
  db = await PGlite.create({ extensions: { pgcrypto } });
  await db.exec(`
    create role authenticated; create role anon; create role service_role;
    create schema auth; create schema storage;
    create table auth.users(id uuid primary key, email text);
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
    create table public.platform_admins(user_id uuid primary key references auth.users(id) on delete cascade);
    create function public.is_platform_admin(p_id uuid) returns boolean language sql stable security definer set search_path='' as $$ select exists(select 1 from public.platform_admins where user_id=p_id) $$;
    create table public.audit_log(id uuid primary key default gen_random_uuid(), actor uuid, action text, target jsonb default '{}', reason text, diff jsonb default '{}', workspace_id uuid, result text default 'ok', created_at timestamptz default now());
    create table storage.buckets(id text primary key, name text, public boolean default false, file_size_limit bigint, allowed_mime_types text[]);
    create table storage.objects(id uuid primary key default gen_random_uuid(), bucket_id text, name text);
    insert into auth.users(id,email) values ('${userId}','user@example.test'),('${otherUserId}','other@example.test'),('${adminId}','admin@example.test');
    insert into platform_admins(user_id) values ('${adminId}');
  `);
  await db.exec(await readFile(migrationPath, "utf8"));
}, 60000);

afterAll(async () => {
  await db?.close();
});

describe("mentor consultation booking migration", () => {
  it("keeps meeting links and revocation tasks separate from the user booking identity", async () => {
    const revocationColumns = await db.query<{ column_name: string }>(
      "select column_name from information_schema.columns where table_schema='public' and table_name='mentor_link_revocations'",
    );
    const columns = revocationColumns.rows.map((row) => row.column_name);
    expect(columns).toContain("task_kind");
    expect(columns).toContain("secret_to_revoke");
    expect(columns).not.toContain("booking_id");
    expect(columns).not.toContain("user_id");
    const bucket = await db.query<{ public: boolean }>("select public from storage.buckets where id='mentor-photos'");
    expect(bucket.rows[0]?.public).toBe(false);
    const profileColumns = await db.query<{ column_name: string }>("select column_name from information_schema.columns where table_schema='public' and table_name='mentor_profiles'");
    expect(profileColumns.rows.map((row) => row.column_name)).not.toContain("photo_path");
    const privatePredicate = await db.query<{ can_execute: boolean }>("select has_function_privilege('authenticated','public.mentor_time_is_available(uuid,uuid,timestamptz,timestamptz,uuid)','execute') as can_execute");
    expect(privatePredicate.rows[0]?.can_execute).toBe(false);
  });

  it("keeps mentor contact rows hidden from users while permitting platform-admin reads", async () => {
    const { mentorId } = await seedMentor();
    await db.query("insert into mentor_private_contacts(mentor_id,email,phone) values($1,'mentor@example.test','+201000000000')", [mentorId]);
    const userRows = await asAuthenticatedRole(userId, () => db.query("select * from mentor_private_contacts"));
    const adminRows = await asAuthenticatedRole(adminId, () => db.query("select * from mentor_private_contacts"));
    expect(userRows.rows).toHaveLength(0);
    expect(adminRows.rows).toHaveLength(1);
  });

  it("archives a mentor by canceling open inventory and offers that must not reappear on republish", async () => {
    const { mentorId, offerId, slotId } = await seedMentor(80);
    await asUser(adminId, () => db.query("select public.mentor_admin_action('archive_mentor',$1::jsonb,'mentor paused')", [JSON.stringify({ mentor_id: mentorId })]));
    const mentor = await db.query<{ status: string }>("select status from mentor_profiles where id=$1", [mentorId]);
    const slot = await db.query<{ status: string }>("select status from mentor_availability_slots where id=$1", [slotId]);
    const offer = await db.query<{ is_active: boolean }>("select is_active from mentor_offerings where id=$1", [offerId]);
    expect(mentor.rows[0]?.status).toBe("archived");
    expect(slot.rows[0]?.status).toBe("cancelled");
    expect(offer.rows[0]?.is_active).toBe(false);
  });

  it("allows one owner booking, rejects overlap, and replays an identical request safely", async () => {
    const { slotId } = await seedMentor();
    const requestId = randomUUID();
    const book = () => db.query<{ result: { booking_id: string; status: string } }>(
      "select public.book_mentor_slot($1,1,1,10000,$2) as result",
      [slotId, requestId],
    );
    const first = await asUser(userId, book);
    const replay = await asUser(userId, book);
    expect(replay.rows[0]?.result).toEqual(first.rows[0]?.result);
    expect(first.rows[0]?.result.status).toBe("confirmed");
    await expect(asUser(otherUserId, () => db.query("select public.book_mentor_slot($1,1,1,10000,$2)", [slotId, randomUUID()]))).rejects.toThrow();
  });

  it("rejects payload reuse and prevents a user from directly writing bookings", async () => {
    const { slotId } = await seedMentor();
    const requestId = randomUUID();
    await asUser(userId, () => db.query("select public.book_mentor_slot($1,1,1,10000,$2)", [slotId, requestId]));
    await expect(asUser(userId, () => db.query("select public.book_mentor_slot($1,1,1,9900,$2)", [slotId, requestId]))).rejects.toMatchObject({ message: expect.stringContaining("IDEMPOTENCY_KEY_REUSED") });
    const grants = await db.query<{ can_insert: boolean }>("select has_table_privilege('authenticated','public.mentor_bookings','insert') as can_insert");
    expect(grants.rows[0]?.can_insert).toBe(false);
  });

  it("rejects stale slot revisions, the cancellation cutoff, and bookings beyond the horizon", async () => {
    const { slotId } = await seedMentor(100);
    await expect(asUser(userId, () => db.query("select public.book_mentor_slot($1,2,1,10000,$2)", [slotId, randomUUID()]))).rejects.toMatchObject({ message: expect.stringContaining("SLOT_UNAVAILABLE") });
    const { slotId: lateSlotId } = await seedMentor(20);
    const booked = await asUser(userId, () => db.query<{ result: { booking_id: string } }>("select public.book_mentor_slot($1,1,1,10000,$2) as result", [lateSlotId, randomUUID()]));
    await expect(asUser(userId, () => db.query("select public.cancel_mentor_booking($1,$2)", [booked.rows[0]!.result.booking_id, randomUUID()]))).rejects.toMatchObject({ message: expect.stringContaining("CANCELLATION_CUTOFF") });
    const { slotId: horizonSlotId } = await seedMentor(2200);
    await expect(asUser(otherUserId, () => db.query("select public.book_mentor_slot($1,1,1,10000,$2)", [horizonSlotId, randomUUID()]))).rejects.toMatchObject({ message: expect.stringContaining("BOOKING_WINDOW") });
  });

  it("reveals meeting details only to the confirmed booking owner", async () => {
    const { slotId } = await seedMentor();
    const booked = await asUser(userId, () => db.query<{ result: { booking_id: string } }>("select public.book_mentor_slot($1,1,1,10000,$2) as result", [slotId, randomUUID()]));
    const bookingId = booked.rows[0]!.result.booking_id;
    await asUser(adminId, () => db.query("select public.mentor_admin_action('set_meeting_details',$1::jsonb,'setup')", [JSON.stringify({ booking_id: bookingId, url: "https://meet.example.test/room/a" })]));
    const owner = await asUser(userId, () => db.query("select * from public.get_mentor_booking_details($1)", [bookingId]));
    expect(owner.rows).toHaveLength(1);
    await expect(asUser(otherUserId, () => db.query("select public.mentor_admin_action('set_meeting_details',$1::jsonb,'intrusion')", [JSON.stringify({ booking_id: bookingId, url: "https://meet.example.test/room/hijack" })]))).rejects.toMatchObject({ message: expect.stringContaining("PLATFORM_ADMIN_REQUIRED") });
    const other = await asUser(otherUserId, () => db.query("select * from public.get_mentor_booking_details($1)", [bookingId]));
    expect(other.rows).toHaveLength(0);
    await expect(asAuthenticatedRole(userId, () => db.query("select * from public.mentor_booking_private_details"))).rejects.toMatchObject({ message: expect.stringContaining("permission denied") });
  });

  it("reschedules atomically and rejects the original slot as its own target", async () => {
    const { mentorId, offerId, slotId } = await seedMentor(36);
    const booked = await asUser(otherUserId, () => db.query<{ result: { booking_id: string } }>("select public.book_mentor_slot($1,1,1,10000,$2) as result", [slotId, randomUUID()]));
    const originalId = booked.rows[0]!.result.booking_id;
    await expect(asUser(otherUserId, () => db.query("select public.reschedule_mentor_booking($1,$2,1,1,10000,$3)", [originalId, slotId, randomUUID()]))).rejects.toMatchObject({ message: expect.stringContaining("SOURCE_SLOT_TARGET") });
    const unchanged = await db.query<{ status: string }>("select status from mentor_bookings where id=$1", [originalId]);
    expect(unchanged.rows[0]?.status).toBe("confirmed");
    const targetSlot = randomUUID();
    await db.query("insert into mentor_availability_slots(id,mentor_id,offering_id,start_at,end_at,timezone,status,revision) values($1,$2,$3,now()+interval '48 hours',now()+interval '49 hours','Africa/Cairo','open',1)", [targetSlot, mentorId, offerId]);
    const result = await asUser(otherUserId, () => db.query<{ result: { booking_id: string; previous_booking_id: string } }>("select public.reschedule_mentor_booking($1,$2,1,1,10000,$3) as result", [originalId, targetSlot, randomUUID()]));
    expect(result.rows[0]?.result.previous_booking_id).toBe(originalId);
    const states = await db.query<{ status: string }>("select status from mentor_availability_slots where id in ($1,$2) order by id", [slotId, targetSlot]);
    expect(states.rows.map((row) => row.status).sort()).toEqual(["open", "open"]);
    const bookings = await db.query<{ status: string; admin_followup_status: string }>("select status,admin_followup_status from mentor_bookings where user_id=$1 order by created_at", [otherUserId]);
    expect(bookings.rows.map((row) => row.status)).toEqual(["cancelled_by_user", "confirmed"]);
    expect(bookings.rows[0]?.admin_followup_status).toBe("needs_contact");
  });

  it("rejects overlapping time for the same mentor and for the same user across mentors", async () => {
    const { mentorId, offerId, slotId } = await seedMentor(70);
    const original = await asUser(userId, () => db.query<{ result: { booking_id: string } }>("select public.book_mentor_slot($1,1,1,10000,$2) as result", [slotId, randomUUID()]));
    const nowTaken = await asAuthenticatedRole(otherUserId, () => db.query("select id from mentor_availability_slots where id=$1", [slotId]));
    expect(nowTaken.rows).toHaveLength(0);
    const time = await db.query<{ start_at: string; end_at: string }>("select start_at,end_at from mentor_availability_slots where id=$1", [slotId]);
    const overlappingSlot = randomUUID();
    await db.query("insert into mentor_availability_slots(id,mentor_id,offering_id,start_at,end_at,timezone,status,revision) values($1,$2,$3,$4::timestamptz+interval '30 minutes',$5::timestamptz+interval '30 minutes','Africa/Cairo','open',1)", [overlappingSlot, mentorId, offerId, time.rows[0]!.start_at, time.rows[0]!.end_at]);
    await expect(asUser(otherUserId, () => db.query("select public.book_mentor_slot($1,1,1,10000,$2)", [overlappingSlot, randomUUID()]))).rejects.toMatchObject({ message: expect.stringContaining("SLOT_CONFLICT") });
    expect(original.rows[0]?.result.booking_id).toBeTruthy();
    const otherMentor = await seedMentor(70);
    await expect(asUser(userId, () => db.query("select public.book_mentor_slot($1,1,1,10000,$2)", [otherMentor.slotId, randomUUID()]))).rejects.toMatchObject({ message: expect.stringContaining("SLOT_CONFLICT") });
  });

  it("queues an issued link before cancellation and keeps the slot blocked until revocation is confirmed", async () => {
    const { slotId } = await seedMentor(30);
    const booked = await asUser(userId, () => db.query<{ result: { booking_id: string } }>("select public.book_mentor_slot($1,1,1,10000,$2) as result", [slotId, randomUUID()]));
    const bookingId = booked.rows[0]!.result.booking_id;
    await asUser(adminId, () => db.query("select public.mentor_admin_action('set_meeting_details',$1::jsonb,'setup')", [JSON.stringify({ booking_id: bookingId, url: "https://meet.example.test/room/b" })]));
    await asUser(userId, () => db.query("select public.cancel_mentor_booking($1,$2)", [bookingId, randomUUID()]));
    const state = await db.query<{ status: string }>("select status from mentor_availability_slots where id=$1", [slotId]);
    const tasks = await db.query<{ task_kind: string; status: string }>("select task_kind,status from mentor_link_revocations where mentor_id=(select mentor_id from mentor_bookings where id=$1)", [bookingId]);
    expect(state.rows[0]?.status).toBe("blocked");
    const task = tasks.rows.find((row) => row.task_kind === "link_revoke" && row.status === "open");
    expect(task).toBeTruthy();
    const id = await db.query<{ id: string }>("select id from mentor_link_revocations where slot_id=$1 and status='open'", [slotId]);
    await asUser(adminId, () => db.query("select public.mentor_admin_action('confirm_revocation',$1::jsonb,'disabled at provider')", [JSON.stringify({ task_id: id.rows[0]?.id })]));
    const stillBlocked = await db.query<{ status: string }>("select status from mentor_availability_slots where id=$1", [slotId]);
    expect(stillBlocked.rows[0]?.status).toBe("blocked");
    await asUser(adminId, () => db.query("select public.mentor_admin_action('reopen_slot',$1::jsonb,'reviewed')", [JSON.stringify({ slot_id: slotId })]));
    const reopened = await db.query<{ status: string }>("select status from mentor_availability_slots where id=$1", [slotId]);
    expect(reopened.rows[0]?.status).toBe("open");
  });

  it("retains an identity-free revocation task when Auth deletion cascades a confirmed booking", async () => {
    const deletingUser = randomUUID();
    await db.query("insert into auth.users(id,email) values($1,'erase@example.test')", [deletingUser]);
    const { slotId } = await seedMentor(55);
    const { slotId: noDetailsSlotId } = await seedMentor(60);
    const booked = await asUser(deletingUser, () => db.query<{ result: { booking_id: string } }>("select public.book_mentor_slot($1,1,1,10000,$2) as result", [slotId, randomUUID()]));
    await asUser(deletingUser, () => db.query("select public.book_mentor_slot($1,1,1,10000,$2)", [noDetailsSlotId, randomUUID()]));
    const bookingId = booked.rows[0]!.result.booking_id;
    await asUser(adminId, () => db.query("select public.mentor_admin_action('set_meeting_details',$1::jsonb,'setup')", [JSON.stringify({ booking_id: bookingId, url: "https://meet.example.test/room/delete" })]));
    await db.query("delete from auth.users where id=$1", [deletingUser]);
    const task = await db.query<{ task_kind: string; status: string; secret_to_revoke: string | null; user_id?: string; booking_id?: string }>("select * from mentor_link_revocations where slot_id in ($1,$2)", [slotId,noDetailsSlotId]);
    const booking = await db.query("select id from mentor_bookings where id=$1", [bookingId]);
    const slot = await db.query<{ status: string }>("select status from mentor_availability_slots where id=$1", [slotId]);
    expect(task.rows).toHaveLength(2);
    expect(task.rows).toContainEqual(expect.objectContaining({ task_kind: "link_revoke", status: "open", secret_to_revoke: "https://meet.example.test/room/delete" }));
    expect(task.rows).toContainEqual(expect.objectContaining({ task_kind: "contact_only", status: "open", secret_to_revoke: null }));
    expect(task.fields.some((field) => field.name === "user_id" || field.name === "booking_id")).toBe(false);
    expect(booking.rows).toHaveLength(0);
    expect(slot.rows[0]?.status).toBe("blocked");
    const noDetailsSlot = await db.query<{ status: string }>("select status from mentor_availability_slots where id=$1", [noDetailsSlotId]);
    expect(noDetailsSlot.rows[0]?.status).toBe("blocked");
  });

  it("moves a no-show booking link into the revocation queue and deletes user-facing details", async () => {
    const { slotId } = await seedMentor(100);
    const booked = await asUser(userId, () => db.query<{ result: { booking_id: string } }>("select public.book_mentor_slot($1,1,1,10000,$2) as result", [slotId, randomUUID()]));
    const bookingId = booked.rows[0]!.result.booking_id;
    await asUser(adminId, () => db.query("select public.mentor_admin_action('set_meeting_details',$1::jsonb,'set for session')", [JSON.stringify({ booking_id: bookingId, url: "https://meet.example.test/room/no-show" })]));
    await db.query("update mentor_bookings set start_at=now()-interval '2 hours',end_at=now()-interval '1 hour' where id=$1", [bookingId]);
    await asUser(adminId, () => db.query("select public.mentor_admin_action('no_show',$1::jsonb,null)", [JSON.stringify({ booking_id: bookingId })]));
    const booking = await db.query<{ status: string }>("select status from mentor_bookings where id=$1", [bookingId]);
    const details = await db.query("select * from mentor_booking_private_details where booking_id=$1", [bookingId]);
    const task = await db.query<{ task_kind: string; status: string; secret_to_revoke: string }>("select task_kind,status,secret_to_revoke from mentor_link_revocations where slot_id=$1 and status='open'", [slotId]);
    expect(booking.rows[0]?.status).toBe("no_show");
    expect(details.rows).toHaveLength(0);
    expect(task.rows[0]).toMatchObject({ task_kind: "link_revoke", status: "open", secret_to_revoke: "https://meet.example.test/room/no-show" });
  });
});
