import { env } from "cloudflare:workers";
import { createDb } from "../../../server/db/client.ts";
import { handleSessionRequest, handleSessionState } from "../../../server/session/http.ts";
import type { Route } from "./+types/session";

export function loader({ request }: Route.LoaderArgs) {
  return handleSessionState(request, {
    db: createDb(env.DB),
    now: Date.now(),
    siteKey: env.TURNSTILE_SITE_KEY,
  });
}

export function action({ request }: Route.ActionArgs) {
  return handleSessionRequest(request, {
    db: createDb(env.DB),
    now: Date.now(),
    turnstileSecret: env.TURNSTILE_SECRET_KEY,
    // Called through an arrow because the Workers `fetch` must not be detached from its scope.
    fetch: (input, init) => fetch(input, init),
  });
}
