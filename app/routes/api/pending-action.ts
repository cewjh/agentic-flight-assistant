import { env } from "cloudflare:workers";
import { createDb } from "../../../server/db/client.ts";
import { handlePendingActionRequest } from "../../../server/session/http.ts";
import type { Route } from "./+types/pending-action";

export function loader({ request, params }: Route.LoaderArgs) {
  return handlePendingActionRequest(request, params.toolCallId, {
    db: createDb(env.DB),
    now: Date.now(),
  });
}
