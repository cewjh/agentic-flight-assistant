import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    projects: [
      {
        extends: true,
        test: { name: "unit", include: ["tests/unit/**/*.test.{ts,tsx}"], environment: "node" },
      },
      {
        extends: true,
        plugins: [
          cloudflareTest(async () => ({
            config: true,
            // AI Search has no local version. Tests use a fake and need no Cloudflare login.
            remoteBindings: false,
            miniflare: {
              bindings: {
                TEST_MIGRATIONS: await readD1Migrations("./migrations"),
                // Dummy values: tests never leave the machine and must not depend on .dev.vars.
                TURNSTILE_SECRET_KEY: "test-secret",
                GEMINI_API_KEY: "unused",
                SESSION_SECRET: "test-session-secret",
                ADMIN_PASSWORD: "test-admin-password",
              },
            },
          })),
        ],
        test: {
          name: "integration",
          include: ["tests/integration/**/*.test.ts"],
          testTimeout: 30_000,
        },
      },
      {
        extends: true,
        plugins: [cloudflareTest({ config: "./tests/contract/fixture/cloudflare.config.ts" })],
        test: { name: "contract", include: ["tests/contract/**/*.test.ts"], testTimeout: 30_000 },
      },
    ],
  },
  resolve: { tsconfigPaths: true },
});
