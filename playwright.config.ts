import { defineConfig, devices } from "@playwright/test";

const url = "http://localhost:5174";

export default defineConfig({
  testDir: "tests/e2e",
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  // One server with one database.
  workers: 1,
  reporter: "list",
  expect: { timeout: 15_000 },
  use: { baseURL: url, locale: "tr-TR", trace: "retain-on-failure" },
  projects: [
    { name: "desktop", use: { ...devices["Desktop Chrome"] } },
    { name: "phone", use: { ...devices["Pixel 7"] }, grep: /@phone/ },
  ],
  webServer: {
    command: "pnpm dev:fake",
    // `CI` keeps the server from connecting to the Cloudflare account.
    env: { CI: "true" },
    url,
    timeout: 90_000,
  },
});
