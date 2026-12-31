// Anonymous guest sessions. The browser holds a random token, the database only its hash,
// and the session ID never leaves the server.
import { and, eq, gte } from "drizzle-orm";
import type { Db } from "../db/client.ts";
import { conversations, sessions } from "../db/schema.ts";
import { createSampleBookings } from "../domain/bookings.ts";
import { generateFlights } from "../domain/flights.ts";
import { fail, ok, type Result } from "../domain/result.ts";

export const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
/** `last_seen_at` is written at most this often. */
const TOUCH_INTERVAL_MS = 60 * 60 * 1000;

const COOKIE_NAME = "__Host-session";
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

export type Session = { id: string };

function newToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...bytes))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", "");
}

export async function hashToken(token: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

export function sessionCookie(token: string): string {
  return `${COOKIE_NAME}=${token}; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=${SESSION_TTL_MS / 1000}`;
}

export function readToken(request: Request): string | undefined {
  for (const part of request.headers.get("Cookie")?.split(";") ?? []) {
    const [name, value] = part.trim().split("=");
    if (name === COOKIE_NAME && value && TOKEN_PATTERN.test(value)) return value;
  }
}

/** The session of the request's cookie, unless it is unknown or unused for SESSION_TTL_MS. */
export async function getSession(
  request: Request,
  db: Db,
  now: number,
): Promise<Session | undefined> {
  const token = readToken(request);
  if (!token) return;
  const row = await db
    .select({ id: sessions.id, lastSeenAt: sessions.lastSeenAt })
    .from(sessions)
    .where(
      and(
        eq(sessions.tokenHash, await hashToken(token)),
        gte(sessions.lastSeenAt, now - SESSION_TTL_MS),
      ),
    )
    .get();
  if (!row) return;
  if (now - row.lastSeenAt >= TOUCH_INTERVAL_MS) {
    await db.update(sessions).set({ lastSeenAt: now }).where(eq(sessions.id, row.id));
  }
  return { id: row.id };
}

/** A new session with its sample bookings, or nothing at all. */
export async function createGuestSession(
  db: Db,
  now: number,
): Promise<Result<{ token: string; sessionId: string }>> {
  const token = newToken();
  const sessionId = crypto.randomUUID();
  await db.batch([
    db.insert(sessions).values({
      id: sessionId,
      tokenHash: await hashToken(token),
      activeConversationId: sessionId,
      createdAt: now,
      lastSeenAt: now,
    }),
    db.insert(conversations).values({
      id: sessionId,
      sessionId,
      messageCount: 0,
      createdAt: now,
      lastSeenAt: now,
    }),
  ]);
  let created = false;
  try {
    let samples = await createSampleBookings(db, sessionId, now);
    if (!samples.ok && samples.code === "FLIGHT_NOT_FOUND") {
      // A fresh database before the first cron run.
      await generateFlights(db, now);
      samples = await createSampleBookings(db, sessionId, now);
    }
    if (!samples.ok) {
      return fail(samples.code, samples.message, { retryable: samples.retryable });
    }
    created = true;
    return ok({ token, sessionId });
  } finally {
    if (!created) await db.delete(sessions).where(eq(sessions.id, sessionId));
  }
}

/** Browsers send `Origin` on every POST and WebSocket request, so a missing one is refused. */
export function isSameOrigin(request: Request): boolean {
  return request.headers.get("Origin") === new URL(request.url).origin;
}

/**
 * Guard for the chat: returns the session, or the response that refuses it. Browsers send no
 * `Origin` when a page reads from its own site, so only plain reads may lack it.
 */
export async function authorizeAgentRequest(
  request: Request,
  db: Db,
  now: number,
): Promise<Session | Response> {
  const isRead = request.method === "GET" && !request.headers.has("Upgrade");
  if (!(isRead && !request.headers.has("Origin")) && !isSameOrigin(request)) {
    return new Response("Forbidden", { status: 403 });
  }
  return (await getSession(request, db, now)) ?? new Response("Unauthorized", { status: 401 });
}
