import { bindings, defineConfig, triggers } from "cf/config";

import * as entrypoint from "./workers/app.ts" with { type: "cf-worker" };

export default defineConfig({
  worker: {
    name: "flight-assistant",
    entrypoint,
    compatibilityDate: "2026-12-17",
    compatibilityFlags: ["nodejs_compat"],
    observability: {
      enabled: true,
      logs: { enabled: true },
      traces: { enabled: true, headSamplingRate: 1 },
    },
    env: {
      // Placeholder ID until the database is created for the first deploy. `cf d1 migrations
      // apply --local` accepts only an ID, so `db:migrate:local` in package.json repeats it.
      DB: bindings.d1({ name: "flight-assistant", id: "00000000-0000-4000-8000-000000000000" }),
      // Cloudflare's test key, which always passes. The live key replaces it at the first deploy.
      TURNSTILE_SITE_KEY: bindings.text("1x00000000000000000000AA"),
      TURNSTILE_SECRET_KEY: bindings.secret(),
    },
    // 00:10 in Istanbul.
    triggers: [triggers.scheduled({ schedule: "10 21 * * *" })],
  },
});
