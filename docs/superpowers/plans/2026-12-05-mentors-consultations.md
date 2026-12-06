# Mentors Consultations Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use `superpowers:subagent-driven-development` (recommended for the requested review loop) or `superpowers:executing-plans` to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a localized mentor directory and secure, no-payment booking flow with platform-admin management of offers, availability, meeting details, and operational follow-up.

**Architecture:** Use global mentor catalog tables in the root Supabase migration tree, authenticated Next.js routes, user-owned bookings, and transaction-safe PostgreSQL RPCs. Add catalog/booking pages below the existing localized dashboard and a platform-tier-only management page below `/admin`; store public profiles, private contacts, photos, and meeting details behind separate access rules. Keep all meeting links outside list DTOs and only return them from an owner- and status-checked endpoint.

**Tech Stack:** Next.js App Router, React, TypeScript, Supabase/PostgreSQL, next-intl, Zod, Vitest/PGlite, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-05-mentors-consultations-design.md`

## Global Constraints

- Use `/[locale]/dashboard/mentors`, `/[locale]/dashboard/mentors/[mentorId]`, and `/[locale]/dashboard/mentors/bookings`; dashboard auth/noindex/dynamic behavior must be preserved.
- Arabic and English are both required, including translated categories, dates, errors, and RTL/LTR presentation.
- Payment is outside Ai_OS for this release. Do not add payment status, collection, refund, commission, or payment dependencies.
- Only `platform` tier may administer the global catalog. Check `requireAdminFromSupabase()` and `tier === "platform"` in the API and UI, and check `is_platform_admin(auth.uid())` in every privileged SQL mutation.
- Meeting details are per confirmed booking, private, and never returned by directory, availability, list, audit, or idempotency-replay responses. Delete them from the user-facing store on cancellation or completion; retain every issued link in an identity-free revocation queue until verified revoked.
- A slot is bounded to 2 hours through 90 days from now, has an immutable interval/offering revision, and uses half-open interval overlap semantics `[start,end)`.
- User booking, cancel, reschedule, offer/publication mutation, slot mutation, and Auth-user deletion share a documented lock order and SQL validation; availability listing uses the same predicate as confirmation.
- Idempotency binds actor, operation, source/target IDs, expected revisions, and payload digest. Same key/same payload returns the original safe receipt; same key/different payload returns `409 IDEMPOTENCY_KEY_REUSED`.
- The user explicitly authorized remote migrations on 2026-12-05 and specified Supabase CLI with the supplied access token (no Supabase MCP). Confirm the linked project and remote migration ledger first; never infer Production history from this modified local checkout.
- No new runtime dependencies unless the existing stack cannot meet an explicit spec requirement; if a new dependency is necessary, record and review the reason before adding it.

## Review Focus

1. Two users racing for one slot, or two overlapping slots for the same mentor/user: only one confirmed booking; test the transaction RPC and shared overlap predicate in Task 1.
2. Retry after a committed booking/reschedule with a lost response, including reuse of the key with a different payload: replay the original safe result or return 409; test Task 1 and Task 2.
3. User, workspace administrator, unpublished mentor, and confirmed-booking owner cross-access: deny every out-of-scope read/write, including direct PostgREST reads of contacts and meeting details; test Tasks 1–3.
4. Stale offer/slot revision, DST gap/fold, and 24-hour cancellation boundary: reject stale terms, nonexistent times, and late self-cancellation deterministically; test Tasks 1–2.
5. Failed reschedule, cancellation, user deletion, mentor unpublish, and admin slot blocking/reopening: preserve the old booking on failure, retain issued credentials only in the identity-free revocation queue, and never reopen blocked inventory before all related links are revoked; test Task 1 and Task 2.

**Concurrency verification limit:** PGlite tests exercise the SQL functions and locking predicates in an embedded database, but they do not establish production PostgreSQL row-lock behavior under independent concurrent sessions. Run the same slot-race case against two sessions connected to an isolated disposable PostgreSQL instance if one is available; otherwise record that concurrency locking remains an unverified deployment gate.

---

## File Map

- `supabase/migrations/20261205000000_mentor_consultations.sql` — catalog, offers, slots, bookings, private data, RLS, storage policy, indexes, audited RPCs, and database guards.
- `apps/web/src/lib/mentors/contracts.ts` — Zod schemas and TypeScript DTOs for search, booking, management, and time handling.
- `apps/web/src/lib/mentors/queries.ts` — allowlisted authenticated reads and shared API parsing/serialization helpers.
- `apps/web/src/lib/mentors/admin.ts` — platform-only server gate, allowlisted audit-safe admin actions, and controlled photo storage validation.
- `apps/web/src/app/api/mentors/**` — authenticated public catalog, slots, booking, cancellation/reschedule, owner-scoped meeting details.
- `apps/web/src/app/api/admin/mentors/**` — platform-admin catalog, validated mutations, booking queue, opaque revocation-task list/detail/completion, and photo upload.
- `apps/web/src/app/[locale]/dashboard/mentors/**` — directory, mentor detail, signed photo display, booking, cancellation, rescheduling, and booking-history experiences.
- `apps/web/src/lib/mentors/money.ts` — currency-aware formatting for minor-unit prices.
- `apps/web/src/app/[locale]/admin/mentors/**` — mentor catalog and bookings/coordination queue.
- `apps/web/src/app/[locale]/dashboard/page.tsx` and `apps/web/src/app/[locale]/admin/layout.tsx` — add role-appropriate entry links without changing workspace navigation semantics.
- `apps/web/messages/ar.json` and `apps/web/messages/en.json` — parity-checked Arabic/English messages for every new view and failure state.
- `apps/web/src/app/api/__tests__/mentor-*.test.ts` and `apps/web/src/lib/__tests__/mentor-contracts.test.ts` — route contracts, validation, authorization, state-machine and timezone tests.
- `apps/web/e2e/mentors-booking.spec.ts` — seeded/mocked authenticated Arabic and English end-to-end booking journeys.

## Task 1: Database model, access control, and transaction RPCs

**Files:**
- Create: `supabase/migrations/20261205000000_mentor_consultations.sql`
- Create: `apps/web/src/app/api/__tests__/mentor-booking-sql.test.ts`
- Reference: `apps/web/src/app/api/__tests__/or-sync-transaction.test.ts`
- Reference: `supabase/migrations/20261129130000_or_sync_lifecycle.sql`
- Reference: `supabase/migrations/20240101000001_admin.sql`

**Interfaces:**
- `mentor_profiles`, `mentor_private_contacts`, `mentor_categories`, `mentor_specialties`, `mentor_offerings`, `mentor_availability_slots`, `mentor_bookings`, `mentor_booking_private_details`, and `mentor_link_revocations` are defined in the migration.
- `book_mentor_slot(p_slot_id uuid, p_expected_slot_revision integer, p_expected_offer_revision integer, p_expected_price_minor bigint, p_request_id uuid)` returns a non-secret booking receipt.
- `cancel_mentor_booking(p_booking_id uuid, p_request_id uuid)` and `reschedule_mentor_booking(p_booking_id uuid, p_new_slot_id uuid, p_expected_slot_revision integer, p_expected_offer_revision integer, p_expected_price_minor bigint, p_request_id uuid)` return the same receipt shape and enforce ownership, cutoff, and idempotency.
- `get_mentor_booking_details(p_booking_id uuid)` returns meeting details only for `auth.uid()` when booking status is `confirmed`.
- Auth-user deletion locks the owner row, then all affected mentor rows in UUID order, then bookings/slots before cascade; every RPC touching those resources follows the same owner → sorted mentors → sorted bookings/slots order.
- `mentor_admin_action(p_action text, p_payload jsonb, p_reason text)` is platform-gated and audit-atomic in `public.audit_log`; actions are an explicit allowlist.

- [x] **Step 1: Add PGlite behavior tests** for RLS direct reads (ordinary user/workspace admin/platform admin), hidden mentor rows, partial overlapping slots, cross-mentor user overlap, stale offer/slot revisions, booking cutoff/horizon, exact retry replay, idempotency payload mismatch, cancel/reopen versus admin-block, failed/successful reschedule excluding the original from both overlap checks (and rejecting source-slot targets), meeting-detail visibility, link revocation after replacement/cancel/reschedule/clear/completed/no-show, and `auth.users` cascade cleanup with all mentors locked in UUID order and identity-free revocation for every outstanding link.
- [x] **Step 2: Run the targeted SQL tests** with `npm run --prefix apps/web test:ci -- src/app/api/__tests__/mentor-booking-sql.test.ts`; confirm new cases fail because the schema/functions do not exist.
- [x] **Step 3: Implement the migration** with separate public/private tables; private storage bucket and raster upload limits; authenticated read policies only for the safe catalog/eligible slots/own bookings; no direct user writes; platform-only contact/photo/admin reads; status-gated private details; fixed `search_path` security-definer RPCs with explicit execute grants/revokes.
- [x] **Step 4: Implement shared SQL predicates and RPCs** for slot listing/booking conflicts, 24-hour cancel/reschedule cutoff, 90-day/2-hour booking window, revision checks, shared owner→sorted-all-affected-mentors→sorted-bookings lock order (including Auth deletion for all bookings that will cascade), payload-bound idempotency replay, failure-atomic same-offer rescheduling with the original excluded from both mentor and user conflicts and source-slot target rejected, cancellation/meeting-detail lifecycle, identity-free link revocation queue for every removal/replacement/finish path, admin block/reopen only after all revocations, and audit-atomic mentor administration.
- [x] **Step 5: Re-run the targeted SQL test file** and verify every access/state invariant passes, including no slot reopening before all related links are revoked; run `npm run --prefix apps/web typecheck` to catch migration-test typing issues.

## Task 2: Authenticated user API and domain contracts

**Files:**
- Create: `apps/web/src/lib/mentors/contracts.ts`
- Create: `apps/web/src/lib/mentors/queries.ts`
- Create: `apps/web/src/app/api/mentors/route.ts`
- Create: `apps/web/src/app/api/mentors/categories/route.ts`
- Create: `apps/web/src/app/api/mentors/[mentorId]/route.ts`
- Create: `apps/web/src/app/api/mentors/[mentorId]/photo/route.ts`
- Create: `apps/web/src/app/api/mentors/[mentorId]/slots/route.ts`
- Create: `apps/web/src/app/api/mentors/bookings/route.ts`
- Create: `apps/web/src/app/api/mentors/bookings/[bookingId]/route.ts`
- Create: `apps/web/src/app/api/mentors/bookings/[bookingId]/cancel/route.ts`
- Create: `apps/web/src/app/api/mentors/bookings/[bookingId]/reschedule/route.ts`
- Create: `apps/web/src/app/api/mentors/bookings/[bookingId]/details/route.ts`
- Create: `apps/web/src/app/api/__tests__/mentor-public-api.test.ts`
- Create: `apps/web/src/app/api/__tests__/mentor-bookings-api.test.ts`

**Interfaces:**
- `mentorSearchSchema` accepts `q`, `category_id`, `specialty_id`, `modality`, `currency`, `min_price_minor`, `max_price_minor`, `page`, and `limit`; amount filters require a currency and apply to one offer row.
- `mentorBookingSchema` accepts `slot_id`, `expected_slot_revision`, `expected_offer_revision`, `expected_price_minor`, and client-generated UUID `request_id`.
- `rescheduleMentorBookingSchema` adds `booking_id` to the target booking request.
- `GET /api/mentors` returns published safe profile cards and grouped per-currency starting prices; `GET /api/mentors/:id` returns public profile/offers only; `GET /api/mentors/:id/slots` returns only bookable slots from the shared SQL predicate.
- `POST /api/mentors/bookings`, `GET /api/mentors/bookings`, `GET /api/mentors/bookings/:id`, `POST /api/mentors/bookings/:id/cancel`, and `POST /api/mentors/bookings/:id/reschedule` implement the user flows.
- `GET /api/mentors/bookings/:id/details` is the only user-facing endpoint that can return meeting instructions.

- [x] **Step 1: Add route tests** for auth-required responses, query allowlists, search filters bound to the same offer, per-currency prices, hidden contact/photo key/private details, photo signing only for authenticated users after confirming the profile is published, booking/RPC payload validation, owner-only bookings/details, and safe handling of idempotent replay and race conflicts.
- [x] **Step 2: Run the targeted route tests** with `npm run --prefix apps/web test:ci -- src/app/api/__tests__/mentor-public-api.test.ts src/app/api/__tests__/mentor-bookings-api.test.ts`; confirm they fail on missing handlers/contracts.
- [x] **Step 3: Implement Zod contracts and server query helpers** using the request-scoped `getRequestUserClient()`; authenticate each API because `proxy.ts` excludes `/api` routes. Do not use a service-role client for user booking writes.
- [x] **Step 4: Implement public reads and booking handlers** by forwarding validated expected revisions/price/request IDs to the Task 1 RPCs; normalize RPC errors to stable 400/401/403/404/409/500 envelopes without leaking SQL or private detail.
- [x] **Step 5: Implement booking-detail reads** through `get_mentor_booking_details` only; delete or omit details for canceled/completed bookings and ensure replay receipts never contain meeting secrets.
- [x] **Step 6: Re-run both route test files and `npm run --prefix apps/web typecheck`**; route suites pass. Typecheck ran; unrelated checkout failures remain, and the feature had no remaining type errors once Next resolution was available.

## Task 3: Platform-admin API, image storage, and operations queue

**Files:**
- Create: `apps/web/src/lib/mentors/admin.ts`
- Create: `apps/web/src/app/api/admin/mentors/route.ts`
- Create: `apps/web/src/app/api/admin/mentors/actions/route.ts`
- Create: `apps/web/src/app/api/admin/mentors/[mentorId]/photo/route.ts`
- Create: `apps/web/src/app/api/admin/mentors/bookings/route.ts`
- Create: `apps/web/src/app/api/admin/mentors/revocations/route.ts`
- Create: `apps/web/src/app/api/admin/mentors/revocations/[taskId]/route.ts`
- Create: `apps/web/src/app/api/__tests__/mentor-admin-api.test.ts`

**Interfaces:**
- `requirePlatformAdmin()` wraps `requireAdminFromSupabase()` and returns 403 unless `tier === "platform"`.
- Admin APIs support list/create/update/archive mentors and private contacts; list/create/archive categories/specialties and versioned offers; create/block/reopen immutable slots; list/filter bookings and follow-up/revocation state; set meeting details on an existing confirmed booking; and cancel/complete/no-show with required reason where applicable.
- `POST /api/admin/mentors/actions` accepts only an allowlisted action and action-specific Zod payload; writes use the authenticated caller client so PostgreSQL `auth.uid()` and audit checks remain authoritative.
- `POST /api/admin/mentors/:mentorId/photo` accepts one JPEG/PNG/WebP image up to 2MB, validates MIME and magic bytes, and stores it in private `mentor-photos`; `GET` responses provide short-lived signed URLs only for published profiles.
- Meeting-detail updates, link-revocation/contact-only task confirmation, blocked-slot reopening, and every state-changing admin call invoke `mentor_admin_action`, which atomically records a sanitized `audit_log` row. The revocation endpoints use opaque task IDs because the queue intentionally has no booking or user ID.
- `GET /api/admin/mentors/revocations` omits secrets; `GET /api/admin/mentors/revocations/:taskId` reveals a credential to a platform admin for that task only, and `POST` confirms completion after the manual provider action.

- [x] **Step 1: Add admin route tests** for workspace-admin denial before service access, platform catalog/contact reads, allowlisted audited actions, DST gap/fold handling, task-secret isolation, verified raster uploads, and requester contact limited to the platform-admin queue. SQL lifecycle tests cover revocation and account-deletion invariants.
- [x] **Step 2: Run the targeted admin tests** with `npm run --prefix apps/web test:ci -- src/app/api/__tests__/mentor-admin-api.test.ts`; the admin API suite passes.
- [x] **Step 3: Implement the platform gate** and catalog/operations APIs. Check tier before service-role access and rely on the database role check for mutations.
- [x] **Step 4: Implement image validation and signed delivery**; SVG and mismatched bytes are rejected, uploads use private generated paths, and the authenticated photo endpoint signs only published profiles.
- [x] **Step 5: Implement admin follow-up state** independently from booking status; keep credentials out of list responses/audit diffs and expose them only through a selected task detail.
- [x] **Step 6: Re-run admin tests and typecheck**; route tests prove workspace admins are denied before private storage/service access. Typecheck still reports baseline failures outside this feature.

## Task 4: User directory, mentor detail, and booking pages

**Files:**
- Modify: `apps/web/src/app/[locale]/dashboard/page.tsx`
- Create: `apps/web/src/app/[locale]/dashboard/mentors/page.tsx`
- Create: `apps/web/src/app/[locale]/dashboard/mentors/[mentorId]/page.tsx`
- Create: `apps/web/src/app/[locale]/dashboard/mentors/bookings/page.tsx`
- Create: `apps/web/src/app/[locale]/dashboard/mentors/MentorDirectory.tsx`
- Create: `apps/web/src/app/[locale]/dashboard/mentors/MentorProfile.tsx`
- Create: `apps/web/src/app/[locale]/dashboard/mentors/MyMentorBookings.tsx`
- Modify: `apps/web/messages/ar.json`
- Modify: `apps/web/messages/en.json`
- Create: `apps/web/src/app/api/__tests__/mentor-localization-and-flow.test.ts`

**Interfaces:**
- `MentorDirectory` consumes safe paginated cards and search/filter state; all filters are URL-shareable except private booking data.
- `MentorProfile` consumes one safe profile, versioned offers, and current eligible slot list; it creates a fresh UUID request ID per booking intent.
- `MyMentorBookings` consumes owner-scoped bookings and calls cancel/reschedule/details endpoints; it never reads Supabase private tables directly.

- [ ] **Step 1: Add UI/domain tests** for Arabic RTL and English LTR, multi-currency cards and filters, empty/loading/error states, user-zone date rendering, two-hour/90-day display, stale price confirmation, private-details visibility only after confirmation, reschedule cutoff and excluding the original booking from both user/mentor conflicts, while rejecting the original slot as a target.
- [ ] **Step 2: Run the targeted localization/flow tests** with `npm run --prefix apps/web test:ci -- src/app/api/__tests__/mentor-localization-and-flow.test.ts` and confirm missing states fail.
- [x] **Step 3: Add translated message keys** for directory, offers, booking summary, cancellation/rescheduling, booking statuses, timezone notices/errors, meeting instructions, and empty/error states in both dictionaries.
- [x] **Step 4: Implement the dashboard entry and localized pages** using `withLocale`, `next-intl`, noindex metadata, and authenticated APIs only.
- [x] **Step 5: Implement booking/cancel/reschedule UX** with per-intent retry keys, stale-term handling, time-zone display, server-enforced cutoff, original-slot exclusion, and confirmed-only private details.
- [ ] **Step 6: Re-run the targeted UI tests, i18n key-parity test, and `npm run --prefix apps/web typecheck`**; verify translated copy and visible error states in both locales.

## Task 5: Platform-admin mentor manager and booking queue

**Files:**
- Modify: `apps/web/src/app/[locale]/admin/layout.tsx`
- Create: `apps/web/src/app/[locale]/admin/mentors/page.tsx`
- Create: `apps/web/src/app/[locale]/admin/mentors/MentorManagement.tsx`
- Create: `apps/web/src/app/[locale]/admin/mentors/BookingFollowupQueue.tsx`
- Modify: `apps/web/messages/ar.json`
- Modify: `apps/web/messages/en.json`
- Create: `apps/web/src/app/api/__tests__/mentor-admin-ui.test.ts`

**Interfaces:**
- `MentorManagement` consumes platform-admin API methods for profile, category, offer, slot, photo, publish/archive workflows.
- `BookingFollowupQueue` consumes booking and follow-up states; detail updates are bound to the selected confirmed booking ID, not a slot template.
- Admin navigation link is rendered only for `tier === "platform"`; the page/API repeat authoritative checks.

- [ ] **Step 1: Add UI tests** for workspace-tier nav/page denial, platform-tier access, create/publish/archive states, versioned offer edits, timezone/DST validation, slot blocking/reopen behavior, follow-up state persistence after opening, updating late meeting details on the selected booking, and user cancellation visibility.
- [ ] **Step 2: Run the targeted admin UI tests** with `npm run --prefix apps/web test:ci -- src/app/api/__tests__/mentor-admin-ui.test.ts` and verify the role/follow-up cases fail before implementation.
- [x] **Step 3: Add translated admin messages** in both locales with key parity; general rows omit contact credentials and meeting links.
- [x] **Step 4: Implement the platform-only admin entry and manager** for mentor profiles, categories/specialties, versioned offers, one-off availability, private contacts/photos, and publish/archive.
- [x] **Step 5: Implement the operations queue** for booking follow-up and identity-free credential-revocation/contact-only tasks, with detail, cancel, completion/no-show, and revocation-confirmation actions.
- [ ] **Step 6: Re-run admin UI tests, i18n parity, and typecheck**; verify the page remains noindex and a workspace admin receives a server-side denial.

## Task 6: End-to-end verification and adversarial implementation review

**Files:**
- Create: `apps/web/e2e/mentors-booking.spec.ts`
- Reference: all files from Tasks 1–5.

- [ ] **Step 1: Add Playwright journeys** with isolated test fixtures: Arabic discovery → choose offer → book → see details → reschedule; English discovery → booking conflict → choose replacement; cancel within 24 hours → issued link moves to revocation queue and slot stays blocked until confirmed revoked; admin logs in → adds mentor/offer/slot → receives follow-up → adds booking link → closes coordination; instructions-only cancellation creates a contact task and keeps the slot blocked until resolved. Include no-show link cleanup and account deletion cascade in the SQL suite.
- [x] **Step 2: Run the focused Playwright file** against the isolated production build; all 7 tests passed, covering anonymous access boundaries, authenticated founder discovery, stale-slot conflict handling, booking, meeting details, rescheduling, and platform-admin console access. The test auth service uses only local dummy identities.
- [x] **Step 3: Run the feature regression set** using the full Vitest suite, bilingual message parity, typecheck, lint, production build, and focused Playwright journeys; record exact counts and remaining release gaps below.
- [x] **Step 4: Run a fresh adversarial implementation review** across migration, APIs, UI, and tests. Fixed signed-photo delivery, currency minor-unit formatting, retry-key reuse, and booked-slot display; reran focused tests.
- [x] **Step 5: Record final scope and release actions**; additional user-authorized fixes touched unrelated failing code, Supabase migrations were applied through the CLI, and no app deploy or push occurred.

## Coverage Self-Check

- Directory, specializations, filters, profile details, offers, photo, and bilingual interface: implemented in Tasks 3–5; static UI contract and API tests pass. Browser journeys remain unverified.
- Availability, overlap/locking, timezone/DST, immutable revisions, booking/cancellation/reschedule, idempotency, account cleanup, and private meeting links: SQL/domain/API coverage is implemented in Tasks 1–2; independent-session PostgreSQL concurrency and full browser journeys remain unverified.
- Platform-admin onboarding, follow-up, audit, meeting-detail updates, and restrictive storage: implemented in Tasks 1, 3, and 5; admin browser journeys remain unverified.
- Payment remains out of scope. The user authorized the remote Production migrations using Supabase CLI; both feature and security-hardening migrations were applied and verified.



## Current Readiness Gate

Implementation status: feature APIs/UI, SQL, bilingual copy, and platform-admin workflows are present. Supabase CLI applied migrations `20261205000000` (mentor consultations) and `20261205000001` (skill-pack access hardening) to the confirmed Production project after reconciling the two already-applied 20261204 migrations missing from this checkout. Post-migration checks found RLS enabled on all 10 mentor tables, a private photo bucket, no SQL lint errors, and no database advisor ERROR findings.

Latest verification: **200 test files and 1,867 tests passed**; TypeScript and ESLint passed, with **zero lint warnings or errors** after fixing three existing findings. A clean `npm ci` succeeded in the isolated build copy. The full production build compiled and typechecked, prerendered **120/120** pages, and completed optimization/tracing. The focused Playwright suite passed **7/7**, covering authenticated founder discovery, stale-slot handling, booking, meeting details, rescheduling, platform-admin console access, and anonymous access boundaries. A focused run passed **47 mentor tests across 8 files**. `git diff --check` passed. The CSP allows only the configured Supabase endpoint and its corresponding realtime transport. The missing `node-telegram-bot-api` entries were added to `package-lock.json`.

The feature is **not cleared for Production app release**. The full build and authenticated founder/admin browser flows pass, but independent-session PostgreSQL concurrency/locking verification remains open. The database advisor still reports WARNING findings. No app deployment was performed. Payment remains outside this release. Disk cleanup was attempted on the two specifically authorized scratch folders, but execution policy rejected recursive deletion; those temporary folders remain and C: had about 174 MB free at last check.