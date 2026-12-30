import { createRequestHandler } from "react-router";
import { createDb } from "../server/db/client.ts";
import { runDailyJob } from "../server/session/daily.ts";

const requestHandler = createRequestHandler(
  () => import("virtual:react-router/server-build"),
  import.meta.env.MODE,
);

export default {
  async fetch(request) {
    return requestHandler(request);
  },
  async scheduled(controller, env) {
    await runDailyJob(createDb(env.DB), controller.scheduledTime);
  },
} satisfies ExportedHandler<Env>;
