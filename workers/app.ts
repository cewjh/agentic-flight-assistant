import { createRequestHandler } from "react-router";
import { createDb } from "../server/db/client.ts";
import { generateFlights } from "../server/domain/flights.ts";

const requestHandler = createRequestHandler(
  () => import("virtual:react-router/server-build"),
  import.meta.env.MODE,
);

export default {
  async fetch(request) {
    return requestHandler(request);
  },
  async scheduled(controller, env) {
    await generateFlights(createDb(env.DB), controller.scheduledTime);
  },
} satisfies ExportedHandler<Env>;
