import { defineConfig } from "@playwright/test";

// Prefer the browser revision managed by the installed Playwright package.
// CI may provide a preinstalled browser explicitly through PW_CHROME_EXE.
const executablePath = process.env.PW_CHROME_EXE;

export default defineConfig({
  globalSetup: process.env.MENTORS_E2E_MOCK_AUTH === "1" ? "./e2e/mentor-auth-stub.mjs" : undefined,
  testDir: "./e2e",
  fullyParallel: true,
  retries: process.env.CI ? 2 : 0,
  reporter: [["list"]],
  use: {
    baseURL: process.env.E2E_BASE_URL ?? "http://127.0.0.1:3100",
    trace: "retain-on-failure",
    ...(executablePath ? { launchOptions: { executablePath } } : {}),
  },
  // Serves the production build (run `npm run build` first).
  // Set E2E_BASE_URL to point at an already-running server instead.
  webServer: process.env.E2E_BASE_URL
    ? undefined
    : {
        command: "npm run start -- --port 3100",
        url: "http://127.0.0.1:3100",
        reuseExistingServer: true,
        timeout: 180_000,
      },
});
