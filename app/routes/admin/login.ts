import { env } from "cloudflare:workers";
import { data, redirect } from "react-router";
import { logIn } from "../../../server/admin/auth.ts";
import { createDb } from "../../../server/db/client.ts";
import { isSameOrigin } from "../../../server/session/guest.ts";
import type { Route } from "./+types/login";

export async function action({ request }: Route.ActionArgs) {
  if (!isSameOrigin(request)) throw new Response("Forbidden", { status: 403 });
  const password = String((await request.formData()).get("password") ?? "");
  const ip = request.headers.get("CF-Connecting-IP");
  const result = await logIn(createDb(env.DB), { password, ip }, env, Date.now());
  if (!result.ok) {
    return data({ reason: result.reason }, { status: result.reason === "limited" ? 429 : 401 });
  }
  throw redirect("/admin", { headers: { "Set-Cookie": result.cookie } });
}

export const loader = () => redirect("/admin");
