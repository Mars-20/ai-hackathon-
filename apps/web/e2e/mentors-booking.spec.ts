import { expect, test } from "@playwright/test";

const founderEmail = process.env.E2E_MENTOR_FOUNDER_EMAIL;
const founderPassword = process.env.E2E_MENTOR_FOUNDER_PASSWORD;
const platformAdminEmail = process.env.E2E_PLATFORM_ADMIN_EMAIL;
const platformAdminPassword = process.env.E2E_PLATFORM_ADMIN_PASSWORD;

test.describe("mentor consultation access boundaries", () => {
  test.setTimeout(90_000);

  for (const path of [
    "/en/dashboard/mentors",
    "/en/dashboard/mentors/bookings",
    "/ar/dashboard/mentors",
  ]) {
    test(`${path} requires an authenticated session`, async ({ page }) => {
      await page.goto(path, { waitUntil: "domcontentloaded" });
      await expect(page).toHaveURL(/\/(en|ar)\/login\?next=/);
    });
  }

  test("mentor directory API does not disclose catalog data to anonymous callers", async ({ request }) => {
    const response = await request.get("/api/mentors");
    expect(response.status()).toBe(401);
    expect(response.headers()["cache-control"]).toContain("no-store");
  });

  test("mentor booking API rejects anonymous callers", async ({ request }) => {
    const response = await request.post("/api/mentors/bookings", {
      data: { slot_id: "00000000-0000-4000-8000-000000000001" },
    });
    expect(response.status()).toBe(401);
    expect(response.headers()["cache-control"]).toContain("no-store");
  });

  test("authenticated founder discovers, books after a stale-slot conflict, sees details, and reschedules", async ({ page }) => {
    test.skip(!founderEmail || !founderPassword, "Requires a seeded E2E founder account; CI runs the unauthenticated smoke suite.");
    const mentorId = "11111111-1111-4111-8111-111111111111";
    const offerId = "22222222-2222-4222-8222-222222222222";
    const staleSlotId = "33333333-3333-4333-8333-333333333333";
    const bookedSlotId = "44444444-4444-4444-8444-444444444444";
    const rescheduleSlotId = "66666666-6666-4666-8666-666666666666";
    const bookingId = "55555555-5555-4555-8555-555555555555";
    const start = new Date(Date.now() + 5 * 24 * 60 * 60 * 1000);
    const end = new Date(start.getTime() + 45 * 60 * 1000);
    const bookedStart = new Date(start.getTime() + 24 * 60 * 60 * 1000);
    const bookedEnd = new Date(bookedStart.getTime() + 45 * 60 * 1000);
    const rescheduledStart = new Date(start.getTime() + 48 * 60 * 60 * 1000);
    const rescheduledEnd = new Date(rescheduledStart.getTime() + 45 * 60 * 1000);
    const mentor = {
      id: mentorId,
      slug: "strategy-mentor",
      display_name: "Test Mentor",
      bio: "Practical strategy support for growing teams.",
      timezone: "Africa/Cairo",
      photo_url: `/api/mentors/${mentorId}/photo`,
      offerings: [{
        id: offerId,
        title_en: "Growth strategy session",
        title_ar: "جلسة استراتيجية للنمو",
        description_en: "A focused 45-minute session.",
        description_ar: "جلسة مركزة لمدة 45 دقيقة.",
        duration_minutes: 45,
        price_minor: 250000,
        currency: "EGP",
        modality: "platform_coordinated",
        revision: 2,
        category: { id: "77777777-7777-4777-8777-777777777777", name_en: "Strategy", name_ar: "الاستراتيجية" },
        specialty: { id: "88888888-8888-4888-8888-888888888888", name_en: "Growth", name_ar: "النمو" },
      }],
      starting_prices: [{ currency: "EGP", price_minor: 250000 }],
    };
    const slots = [
      { id: staleSlotId, offering_id: offerId, start_at: start.toISOString(), end_at: end.toISOString(), timezone: "Africa/Cairo", revision: 3 },
      { id: bookedSlotId, offering_id: offerId, start_at: bookedStart.toISOString(), end_at: bookedEnd.toISOString(), timezone: "Africa/Cairo", revision: 1 },
      { id: rescheduleSlotId, offering_id: offerId, start_at: rescheduledStart.toISOString(), end_at: rescheduledEnd.toISOString(), timezone: "Africa/Cairo", revision: 1 },
    ];
    const categories = [{ id: "77777777-7777-4777-8777-777777777777", name_en: "Strategy", name_ar: "الاستراتيجية", specialties: [] }];
    let bookingAttempts = 0;
    let currentBooking = {
      id: bookingId, mentor_id: mentorId, offering_id: offerId, slot_id: bookedSlotId,
      price_minor: 250000, currency: "EGP", duration_minutes: 45,
      start_at: bookedStart.toISOString(), end_at: bookedEnd.toISOString(), status: "confirmed",
    };

    await page.route("**/api/mentors/categories", (route) => route.fulfill({ json: { categories } }));
    await page.route(/\/api\/mentors(?:\?.*)?$/, (route) => route.fulfill({ json: { mentors: [mentor], page: 1, limit: 20, total: 1 } }));
    await page.route(new RegExp(`/api/mentors/${mentorId}$`), (route) => route.fulfill({ json: { mentor } }));
    await page.route(new RegExp(`/api/mentors/${mentorId}/slots\\?.*`), (route) => route.fulfill({ json: { slots } }));
    await page.route("**/api/mentors/*/photo", (route) => route.fulfill({ status: 404, body: "" }));
    await page.route(/\/api\/mentors\/bookings$/, async (route) => {
      if (route.request().method() === "GET") return route.fulfill({ json: { bookings: [currentBooking] } });
      bookingAttempts += 1;
      if (bookingAttempts === 1) return route.fulfill({ status: 409, json: { code: "SLOT_TAKEN", error: "This time is no longer available." } });
      return route.fulfill({ status: 201, json: { booking: currentBooking } });
    });
    await page.route(new RegExp(`/api/mentors/bookings/${bookingId}/details$`), (route) => route.fulfill({ json: { details: { url: "https://meet.example.test/session", instructions: "Join at the scheduled time." } } }));
    await page.route(new RegExp(`/api/mentors/bookings/${bookingId}/reschedule$`), async (route) => {
      currentBooking = { ...currentBooking, slot_id: rescheduleSlotId, start_at: rescheduledStart.toISOString(), end_at: rescheduledEnd.toISOString() };
      return route.fulfill({ json: { booking: currentBooking } });
    });

    await page.goto("/en/login?next=%2Fen%2Fdashboard%2Fmentors", { waitUntil: "domcontentloaded" });
    await page.locator("#auth-email-input").fill(founderEmail!);
    await page.locator("#auth-password-input").fill(founderPassword!);
    await page.locator("#auth-submit-btn").click();
    await expect(page).toHaveURL(/\/en\/dashboard\/mentors$/);
    await expect(page.getByText("Test Mentor")).toBeVisible();
    await page.getByRole("link", { name: "View profile and availability" }).click();
    await page.getByLabel("Available times").selectOption(staleSlotId);
    await page.getByRole("button", { name: "Confirm booking request" }).click();
    await expect(page.locator("p[role=alert]")).toContainText("This time or price has changed");
    await page.getByLabel("Available times").selectOption(bookedSlotId);
    await page.getByRole("button", { name: "Confirm booking request" }).click();
    await expect(page.getByRole("status")).toContainText("Your consultation is booked");
    await page.getByRole("link", { name: "My consultations" }).last().click();
    await expect(page.getByRole("heading", { name: "Test Mentor" })).toBeVisible();
    await page.getByRole("button", { name: "Show meeting details" }).click();
    await expect(page.getByRole("link", { name: "Open meeting" })).toHaveAttribute("href", "https://meet.example.test/session");
    await page.getByRole("button", { name: "Reschedule" }).click();
    const newTime = page.getByLabel("Choose a time");
    await expect(newTime.locator(`option[value="${bookedSlotId}"]`)).toHaveCount(0);
    await newTime.selectOption(rescheduleSlotId);
    await page.getByRole("button", { name: "Confirm new time" }).click();
    await expect(page.getByText(new Intl.DateTimeFormat("en", { dateStyle: "medium", timeStyle: "short" }).format(rescheduledStart))).toBeVisible();
  });
  test("platform administrator can open the mentor operations console", async ({ page }) => {
    test.skip(!platformAdminEmail || !platformAdminPassword, "Requires a seeded E2E platform administrator account; CI runs the unauthenticated smoke suite.");
    await page.route("**/api/admin/mentors", (route) => route.fulfill({ json: { mentors: [] } }));
    await page.route("**/api/mentors/categories", (route) => route.fulfill({ json: { categories: [] } }));
    await page.route("**/api/admin/mentors/bookings", (route) => route.fulfill({ json: { bookings: [] } }));
    await page.route("**/api/admin/mentors/revocations", (route) => route.fulfill({ json: { tasks: [] } }));
    await page.goto("/en/login?next=%2Fen%2Fadmin%2Fmentors", { waitUntil: "domcontentloaded" });
    await page.locator("#auth-email-input").fill(platformAdminEmail!);
    await page.locator("#auth-password-input").fill(platformAdminPassword!);
    await page.locator("#auth-submit-btn").click();
    await expect(page).toHaveURL(/\/en\/admin\/mentors$/);
    await expect(page.getByRole("heading", { name: "Mentor operations" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Mentors and inventory" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Booking coordination" })).toBeVisible();
  });
});
