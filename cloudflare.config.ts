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

export default defineConfig(({ mode }) => ({
  worker: {
    ...worker,
    env: {
      // `cf d1 migrations apply` accepts only an ID, so package.json and scripts/dev-isolated.ts
      // repeat it.
      DB: bindings.d1({ name: "flight-assistant", id: "d12d3a8f-098d-47ef-8f32-b69c084ffb72" }),
      // Knowledge base. AI Search has no local version, so `pnpm dev` queries the account.
      AI_SEARCH: bindings.aiSearchNamespace({ namespace: "default", dev: { remote: true } }),
      // Agent traces go here. They are stored only when agent tracing is on in the account.
      OTLP: bindings.otlp(),
      // The live model is called through AI Gateway, which holds the daily budget.
      AI: bindings.ai(),
      // Outside the live site, Cloudflare's test key, which always passes.
      TURNSTILE_SITE_KEY: bindings.text(
        mode === "production" ? "0x4AAAAAAHKIC0DafjfHOJta" : "1x00000000000000000000AA",
      ),
      TURNSTILE_SECRET_KEY: bindings.secret(),
      GEMINI_API_KEY: bindings.secret(),
      SESSION_SECRET: bindings.secret(),
      ADMIN_PASSWORD: bindings.secret(),
      FlightAgent: bindings.durableObject({ worker, exportName: "FlightAgent" }),
    },
    // 00:10 in Istanbul.
    triggers: [triggers.scheduled({ schedule: "10 21 * * *" })],
  },
}));
