import { bindings, defineConfig, defineWorker, exports, triggers } from "cf/config";

import * as entrypoint from "./workers/app.ts" with { type: "cf-worker" };

const worker = defineWorker({
  name: "flight-assistant",
  entrypoint,
  compatibilityDate: "2026-12-17",
  compatibilityFlags: ["nodejs_compat"],
  observability: {
    enabled: true,
    logs: { enabled: true },
    traces: { enabled: true, headSamplingRate: 1 },
  },
  exports: { FlightAgent: exports.durableObject({ storage: "sqlite" }) },
});

export default defineConfig({
  worker: {
    ...worker,
    env: {
      // Placeholder ID until the database is created for the first deploy. `cf d1 migrations
      // apply --local` accepts only an ID, so `db:migrate:local` in package.json repeats it.
      DB: bindings.d1({ name: "flight-assistant", id: "00000000-0000-4000-8000-000000000000" }),
      // Knowledge base. AI Search has no local version, so `pnpm dev` queries the account.
      AI_SEARCH: bindings.aiSearchNamespace({ namespace: "default", dev: { remote: true } }),
      // Agent traces go here. They are stored only when agent tracing is on in the account.
      OTLP: bindings.otlp(),
      // Cloudflare's test key, which always passes. The live key replaces it at the first deploy.
      TURNSTILE_SITE_KEY: bindings.text("1x00000000000000000000AA"),
      TURNSTILE_SECRET_KEY: bindings.secret(),
      GEMINI_API_KEY: bindings.secret(),
      SESSION_SECRET: bindings.secret(),
      ADMIN_PASSWORD: bindings.secret(),
      FlightAgent: bindings.durableObject({ worker, exportName: "FlightAgent" }),
    },
    // 00:10 in Istanbul.
    triggers: [triggers.scheduled({ schedule: "10 21 * * *" })],
  },
});
