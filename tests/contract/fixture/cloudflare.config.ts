import { bindings, defineConfig, defineWorker, exports } from "cf/config";

import * as entrypoint from "./worker.ts" with { type: "cf-worker" };

const worker = defineWorker({
  name: "approval-contract",
  entrypoint,
  compatibilityDate: "2026-12-17",
  compatibilityFlags: ["nodejs_compat"],
  exports: { ProbeAgent: exports.durableObject({ storage: "sqlite" }) },
});

export default defineConfig({
  worker: {
    ...worker,
    env: { ProbeAgent: bindings.durableObject({ worker, exportName: "ProbeAgent" }) },
  },
});
