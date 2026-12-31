import { env } from "cloudflare:workers";
import { createDb } from "../../../server/db/client.ts";
import { handleNewConversationRequest } from "../../../server/session/http.ts";
import type { Route } from "./+types/conversations";

export function loader({ request }: Route.LoaderArgs) {
  return handleNewConversationRequest(request, { db: createDb(env.DB), now: Date.now() });
}

export function action({ request }: Route.ActionArgs) {
  return handleNewConversationRequest(request, { db: createDb(env.DB), now: Date.now() });
}
