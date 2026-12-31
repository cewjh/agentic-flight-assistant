// HTTP handlers of the /api routes. The route files only hand them the bindings and the clock.
import type { Db } from "../db/client.ts";
import { getPendingAction } from "../domain/pending-actions.ts";
import { type ErrorCode, type Failure, fail } from "../domain/result.ts";
import { startNewConversation } from "./conversations.ts";
import { createGuestSession, getSession, isSameOrigin, readToken, sessionCookie } from "./guest.ts";
import { verifyTurnstile } from "./turnstile.ts";

const NO_STORE = { "Cache-Control": "no-store" };

function failure(status: number, result: Failure): Response {
  return Response.json(result, { status, headers: NO_STORE });
}

function success(data: object, status = 200, headers: Record<string, string> = {}): Response {
  return Response.json({ ok: true, data }, { status, headers: { ...NO_STORE, ...headers } });
}

const statusOf: Partial<Record<ErrorCode, number>> = {
  TURNSTILE_REJECTED: 403,
  TURNSTILE_UNAVAILABLE: 503,
};

export type SessionDeps = {
  db: Db;
  now: number;
  turnstileSecret: string;
  fetch: typeof fetch;
  timeoutMs?: number;
};

/** GET /api/session: whether the browser has a session, and the key it needs to get one. */
export async function handleSessionState(
  request: Request,
  { db, now, siteKey }: { db: Db; now: number; siteKey: string },
): Promise<Response> {
  return success({ active: Boolean(await getSession(request, db, now)), siteKey });
}

/** POST /api/session with `{ turnstileToken }`. The token is not needed for a valid session. */
export async function handleSessionRequest(
  request: Request,
  { db, now, turnstileSecret, fetch, timeoutMs }: SessionDeps,
): Promise<Response> {
  if (request.method !== "POST") {
    return new Response(null, { status: 405, headers: { Allow: "POST" } });
  }
  if (!isSameOrigin(request)) {
    return failure(403, fail("FORBIDDEN_ORIGIN", "Cross-origin requests are not allowed."));
  }

  const token = readToken(request);
  if (token && (await getSession(request, db, now))) {
    return success({}, 200, { "Set-Cookie": sessionCookie(token) });
  }

  const body = (await request.json().catch(() => null)) as { turnstileToken?: unknown } | null;
  if (typeof body?.turnstileToken !== "string") {
    return failure(400, fail("INVALID_INPUT", "Send JSON with a turnstileToken string."));
  }
  const verified = await verifyTurnstile(body.turnstileToken, {
    secret: turnstileSecret,
    remoteIp: request.headers.get("CF-Connecting-IP"),
    fetch,
    timeoutMs,
  });
  if (!verified.ok) return failure(statusOf[verified.code] ?? 403, verified);

  const created = await createGuestSession(db, now);
  if (!created.ok) return failure(503, created);
  return success({}, 201, { "Set-Cookie": sessionCookie(created.data.token) });
}

/** POST /api/conversations: starts a fresh conversation without clearing prior history or quota. */
export async function handleNewConversationRequest(
  request: Request,
  { db, now }: { db: Db; now: number },
): Promise<Response> {
  if (request.method !== "POST") {
    return new Response(null, { status: 405, headers: { Allow: "POST", ...NO_STORE } });
  }
  if (!isSameOrigin(request)) {
    return failure(403, fail("FORBIDDEN_ORIGIN", "Cross-origin requests are not allowed."));
  }
  const session = await getSession(request, db, now);
  if (!session) return failure(401, fail("UNAUTHENTICATED", "There is no valid session."));

  const result = await startNewConversation(db, session.id, now);
  if (!result.ok) return failure(401, result);
  return success({}, result.data.created ? 201 : 200);
}

/** GET /api/pending-actions/:toolCallId: what the approval card shows. */
export async function handlePendingActionRequest(
  request: Request,
  toolCallId: string,
  { db, now }: { db: Db; now: number },
): Promise<Response> {
  const session = await getSession(request, db, now);
  if (!session) return failure(401, fail("UNAUTHENTICATED", "There is no valid session."));
  const result = await getPendingAction(db, { sessionId: session.id, toolCallId }, now);
  if (!result.ok) return failure(404, result);
  const { flight, newFlight, ...card } = result.data;
  // The card shows flights by number, route and time; it needs no row IDs or seat counts.
  const shown = ({ id, seatsLeft, ...rest }: typeof flight) => rest;
  return success({ ...card, flight: shown(flight), newFlight: newFlight && shown(newFlight) });
}
