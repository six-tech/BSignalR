import { defineConfig, devices } from "@playwright/test";

process.env.PLAYWRIGHT_BROWSERS_PATH ??= "0";

export default defineConfig({
  testDir: "./tests",
  testMatch: ["signalr-*.spec.ts"],
  timeout: 55_000,
  expect: { timeout: 15_000 },
  outputDir: "../artifacts-temp/e2e/playwright-results",
  reporter: [["list"]],
  use: {
    baseURL: process.env.BSIGNALR_E2E_FIXTURE_URL,
    trace: "retain-on-failure",
    video: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  projects: [
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"] },
    },
    {
      name: "firefox",
      use: { ...devices["Desktop Firefox"] },
      testIgnore: [
        "signalr-soak.spec.ts",
        "signalr-stress.spec.ts",
        "signalr-suspend.spec.ts",
      ],
    },
    {
      name: "webkit",
      use: { ...devices["Desktop Safari"] },
      testIgnore: [
        "signalr-soak.spec.ts",
        "signalr-stress.spec.ts",
        "signalr-suspend.spec.ts",
      ],
    },
  ],
});
