import { createRequestHandler } from "react-router";
import { deleteAgent, handleAgentRequest } from "../server/agent/route.ts";
import { createDb } from "../server/db/client.ts";
import { runDailyJob } from "../server/session/daily.ts";

export { FlightAgent } from "../server/agent/flight-agent.ts";

const requestHandler = createRequestHandler(
  () => import("virtual:react-router/server-build"),
  import.meta.env.MODE,
);

export default {
  async fetch(request, env) {
    if (new URL(request.url).pathname.startsWith("/agents/")) {
      return handleAgentRequest(request, env);
    }
    return requestHandler(request);
  },
  async scheduled(controller, env) {
    await runDailyJob(createDb(env.DB), controller.scheduledTime, (id) => deleteAgent(env, id));
  },
} satisfies ExportedHandler<Env>;
