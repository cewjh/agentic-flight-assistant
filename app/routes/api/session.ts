import { env } from "cloudflare:workers";
import { createDb } from "../../../server/db/client.ts";
import { handleSessionRequest } from "../../../server/session/http.ts";
import type { Route } from "./+types/session";

function handle({ request }: Route.ActionArgs | Route.LoaderArgs) {
  return handleSessionRequest(request, {
    db: createDb(env.DB),
    now: Date.now(),
    turnstileSecret: env.TURNSTILE_SECRET_KEY,
    // Called through an arrow because the Workers `fetch` must not be detached from its scope.
    fetch: (input, init) => fetch(input, init),
  });
}

// The loader only answers 405 to other methods.
export { handle as action, handle as loader };
