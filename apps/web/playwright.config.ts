import { defineConfig } from "@playwright/test";

// Prefer the browser revision managed by the installed Playwright package.
// CI may provide a preinstalled browser explicitly through PW_CHROME_EXE.
const executablePath = process.env.PW_CHROME_EXE;
const port = Number(process.env.E2E_PORT ?? "3100");
if (!Number.isInteger(port) || port < 1024 || port > 65535) {
  throw new Error("E2E_PORT must be an integer between 1024 and 65535");
}
const baseURL = process.env.E2E_BASE_URL ?? `http://127.0.0.1:${port}`;

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: true,
  retries: process.env.CI ? 2 : 0,
  reporter: [["list"]],
  use: {
    baseURL,
    trace: "retain-on-failure",
    ...(executablePath ? { launchOptions: { executablePath } } : {}),
  },
  // Serves the production build (run `npm run build` first).
  // Set E2E_BASE_URL to point at an already-running server instead.
  webServer: process.env.E2E_BASE_URL
    ? undefined
    : {
        command: `npm run start -- --port ${port}`,
        url: baseURL,
        reuseExistingServer: process.env.E2E_REQUIRE_FRESH_SERVER !== "true",
        timeout: 180_000,
      },
});
