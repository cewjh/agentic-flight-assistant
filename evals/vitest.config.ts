import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["evals/**/*.eval.ts"],
    // The score table is the point of the run, so it is shown for a pass too.
    silent: false,
    reporters: [["default", { summary: false }]],
    disableConsoleIntercept: true,
    globalSetup: "./evals/server.ts",
    // The whole experiment is one test, paced for the free model quota.
    testTimeout: 60 * 60_000,
    hookTimeout: 60_000,
  },
});
