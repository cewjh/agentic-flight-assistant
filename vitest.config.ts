import { cloudflareTest } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    projects: [
      {
        extends: true,
        test: { name: "unit", include: ["tests/unit/**/*.test.ts"], environment: "node" },
      },
      {
        extends: true,
        plugins: [cloudflareTest({ config: true })],
        test: { name: "integration", include: ["tests/integration/**/*.test.ts"] },
      },
      {
        extends: true,
        plugins: [cloudflareTest({ config: "./tests/contract/fixture/cloudflare.config.ts" })],
        test: { name: "contract", include: ["tests/contract/**/*.test.ts"] },
      },
    ],
  },
  resolve: { tsconfigPaths: true },
});
