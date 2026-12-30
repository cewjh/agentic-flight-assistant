import { redirect } from "react-router";
import { adminLogoutCookie } from "../../../server/admin/auth.ts";
import { isSameOrigin } from "../../../server/session/guest.ts";
import type { Route } from "./+types/logout";

export function action({ request }: Route.ActionArgs) {
  if (!isSameOrigin(request)) throw new Response("Forbidden", { status: 403 });
  return redirect("/admin", { headers: { "Set-Cookie": adminLogoutCookie() } });
}

export const loader = () => redirect("/admin");
