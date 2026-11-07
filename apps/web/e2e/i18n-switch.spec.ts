import { test, expect } from "@playwright/test";
test("switch keeps page and flips dir", async ({ page }) => {
  await page.goto("/en/dashboard");
  await expect(page.locator("html")).toHaveAttribute("dir", "ltr");
  await page.getByRole("button", { name: "العربية" }).click();
  // Logged-out dashboard visits are redirected to the localized login twin.
  await expect(page).toHaveURL(/\/ar\/(dashboard|login)/);
  await expect.poll(() => new URL(page.url()).searchParams.get("next")).toBe("/ar/dashboard");
  await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
});
