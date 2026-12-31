import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import {
  action as conversationsAction,
  loader as conversationsLoader,
} from "../../app/routes/api/conversations.ts";
import { loader as pendingActionLoader } from "../../app/routes/api/pending-action.ts";
import { action as sessionAction } from "../../app/routes/api/session.ts";
import { bookings, conversations, flights, sessions } from "../../server/db/schema.ts";
import { listBookings } from "../../server/domain/bookings.ts";
import { preparePendingAction } from "../../server/domain/pending-actions.ts";
import { DAY_MS } from "../../server/domain/time.ts";
import { recordConversationMessage } from "../../server/session/conversations.ts";
import {
  authorizeAgentRequest,
  getSession,
  hashToken,
  SESSION_TTL_MS,
} from "../../server/session/guest.ts";
import {
  handleNewConversationRequest,
  handlePendingActionRequest,
  handleSessionRequest,
  handleSessionState,
} from "../../server/session/http.ts";
import { db, freshDatabase, NOW } from "./setup.ts";

const ORIGIN = "https://demo.test";
const HOUR = 60 * 60 * 1000;

beforeEach(async () => {
  await freshDatabase();
  // Only the sessions made by the tests themselves.
  await db.delete(sessions);
});
afterEach(() => {
  vi.useRealTimers();
});

const passing = () => vi.fn<typeof fetch>(async () => Response.json({ success: true }));

function post(options: { cookie?: string; origin?: string | null; body?: string } = {}) {
  const { cookie, origin = ORIGIN, body = JSON.stringify({ turnstileToken: "t" }) } = options;
  const headers = new Headers({ "Content-Type": "application/json" });
  if (origin !== null) headers.set("Origin", origin);
  if (cookie) headers.set("Cookie", cookie);
  return new Request(`${ORIGIN}/api/session`, { method: "POST", headers, body });
}

const create = (request: Request, fetch = passing(), now = NOW) =>
  handleSessionRequest(request, { db, now, turnstileSecret: "secret", fetch, timeoutMs: 20 });

const get = (cookie?: string, origin?: string) => {
  const headers = new Headers();
  if (cookie) headers.set("Cookie", cookie);
  if (origin) headers.set("Origin", origin);
  return new Request(`${ORIGIN}/agents/chat`, { headers });
};

/** The `name=value` part of the response's cookie. */
const cookieOf = (response: Response) => response.headers.get("Set-Cookie")?.split(";")[0] ?? "";

async function newSession(now = NOW) {
  const response = await create(post(), passing(), now);
  expect(response.status).toBe(201);
  const cookie = cookieOf(response);
  const session = await getSession(get(cookie), db, now);
  if (!session) throw new Error("no session");
  return { cookie, id: session.id };
}

const everything = async (response: Response) =>
  `${await response.clone().text()} ${JSON.stringify([...response.headers])}`;

describe("POST /api/session", () => {
  test("creates a session with three sample bookings and sets the cookie", async () => {
    const response = await create(post());

    expect(response.status).toBe(201);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(response.headers.get("Set-Cookie")).toMatch(
      /^__Host-session=[\w-]{43}; HttpOnly; Secure; SameSite=Lax; Path=\/; Max-Age=604800$/,
    );
    const token = cookieOf(response).split("=")[1] as string;
    const [row] = await db.select().from(sessions);
    expect(row).toMatchObject({
      tokenHash: await hashToken(token),
      createdAt: NOW,
      lastSeenAt: NOW,
      messageCount: 0,
    });
    expect(JSON.stringify(row)).not.toContain(token);
    expect(await db.$count(bookings, eq(bookings.sessionId, row?.id as string))).toBe(3);
    expect(await everything(response)).not.toContain(row?.id);
    expect(await response.json()).toEqual({ ok: true, data: {} });
  });

  test("reuses a valid session without asking Turnstile again", async () => {
    const { cookie, id } = await newSession();
    const fetch = passing();

    const response = await create(post({ cookie, body: "" }), fetch, NOW + DAY_MS);

    expect(response.status).toBe(200);
    expect(fetch).not.toHaveBeenCalled();
    expect(cookieOf(response)).toBe(cookie);
    expect(response.headers.get("Set-Cookie")).toContain("Max-Age=604800");
    expect(await everything(response)).not.toContain(id);
    expect(await db.select().from(sessions)).toMatchObject([{ id, lastSeenAt: NOW + DAY_MS }]);
    expect(await db.$count(bookings)).toBe(3);
  });

  test("generates the flights first on a fresh database", async () => {
    await db.delete(flights);
    expect((await create(post())).status).toBe(201);
    expect(await db.$count(bookings)).toBe(3);
    expect(await db.$count(flights)).toBeGreaterThan(500);
  });

  test("leaves no session behind when the sample bookings fail", async () => {
    // Makes the insert of the sample bookings fail.
    await db.$client
      .prepare(
        `CREATE TRIGGER no_samples BEFORE INSERT ON bookings BEGIN SELECT RAISE(ABORT, 'boom'); END`,
      )
      .run();

    await expect(create(post())).rejects.toThrow();

    expect(await db.select().from(sessions)).toEqual([]);
    expect(await db.$count(bookings)).toBe(0);
  });

  test("leaves no session behind when the flights cannot be generated", async () => {
    await db.delete(flights);
    await db.$client
      .prepare(`CREATE TRIGGER no_flights BEFORE INSERT ON flights BEGIN SELECT RAISE(IGNORE); END`)
      .run();

    const response = await create(post());

    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({ code: "FLIGHT_NOT_FOUND", retryable: true });
    expect(response.headers.get("Set-Cookie")).toBeNull();
    expect(await db.select().from(sessions)).toEqual([]);
  });

  test.each([
    ["refused", async () => Response.json({ success: false }), 403, "TURNSTILE_REJECTED"],
    ["malformed", async () => new Response("oops"), 503, "TURNSTILE_UNAVAILABLE"],
    [
      "timed out",
      (_: unknown, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => reject(init.signal?.reason));
        }),
      503,
      "TURNSTILE_UNAVAILABLE",
    ],
  ])("creates nothing when Siteverify is %s", async (_, siteverify, status, code) => {
    const response = await create(post(), vi.fn<typeof fetch>(siteverify));

    expect(response.status).toBe(status);
    expect(await response.json()).toMatchObject({ ok: false, code });
    expect(response.headers.get("Set-Cookie")).toBeNull();
    expect(await db.select().from(sessions)).toEqual([]);
    expect(await db.$count(bookings)).toBe(0);
  });

  test("passes the client address on", async () => {
    const fetch = passing();
    const request = post();
    request.headers.set("CF-Connecting-IP", "203.0.113.7");
    await create(request, fetch);
    const sent = fetch.mock.calls[0]?.[1]?.body;
    expect(sent).toBeInstanceOf(URLSearchParams);
    expect(String(sent)).toContain("remoteip=203.0.113.7");
  });

  test.each(["", "not json", "null", '{"turnstileToken":5}'])(
    "rejects the body %s",
    async (body) => {
      const fetch = passing();
      const response = await create(post({ body }), fetch);
      expect(response.status).toBe(400);
      expect(await response.json()).toMatchObject({ code: "INVALID_INPUT" });
      expect(fetch).not.toHaveBeenCalled();
      expect(await db.select().from(sessions)).toEqual([]);
    },
  );

  test.each([["https://evil.test"], [null]])("refuses the origin %s", async (origin) => {
    const fetch = passing();
    const response = await create(post({ origin }), fetch);
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ code: "FORBIDDEN_ORIGIN" });
    expect(fetch).not.toHaveBeenCalled();
    expect(await db.select().from(sessions)).toEqual([]);
  });

  test("the route answers other methods with 405", async () => {
    const request = new Request(`${ORIGIN}/api/session`, { method: "PUT" });
    const response = await sessionAction({ request } as Parameters<typeof sessionAction>[0]);
    expect(response.status).toBe(405);
    expect(response.headers.get("Allow")).toBe("POST");
  });

  test("the state tells whether the browser has a session", async () => {
    const { cookie } = await newSession();
    const state = async (request: Request) =>
      (await handleSessionState(request, { db, now: NOW, siteKey: "key" })).json();
    expect(await state(get(cookie))).toEqual({ ok: true, data: { active: true, siteKey: "key" } });
    expect(await state(get())).toEqual({ ok: true, data: { active: false, siteKey: "key" } });
  });

  test("the route verifies with the configured secret", async () => {
    const siteverify = passing();
    vi.stubGlobal("fetch", siteverify);
    const request = post();
    const response = await sessionAction({ request } as Parameters<typeof sessionAction>[0]);
    vi.unstubAllGlobals();
    expect(response.status).toBe(201);
    const body = siteverify.mock.calls[0]?.[1]?.body as URLSearchParams;
    expect(body.get("secret")).toBe("test-secret");
  });
});

describe("cookies", () => {
  test("tampered, unknown and expired cookies give no session", async () => {
    const { cookie, id } = await newSession();
    const last = cookie.at(-1) === "A" ? "B" : "A";

    expect(await getSession(get(`${cookie.slice(0, -1)}${last}`), db, NOW)).toBeUndefined();
    expect(await getSession(get(`__Host-session=${"z".repeat(43)}`), db, NOW)).toBeUndefined();
    expect(await getSession(get(), db, NOW)).toBeUndefined();
    expect(await getSession(get(cookie), db, NOW + SESSION_TTL_MS + 1)).toBeUndefined();
    expect(await getSession(get(cookie), db, NOW + SESSION_TTL_MS)).toEqual({ id });
  });

  test("an expired cookie needs Turnstile again and gets a new session", async () => {
    const { cookie } = await newSession();
    const fetch = passing();

    const response = await create(post({ cookie }), fetch, NOW + SESSION_TTL_MS + 1);

    expect(response.status).toBe(201);
    expect(fetch).toHaveBeenCalledOnce();
    expect(cookieOf(response)).not.toBe(cookie);
    expect(await db.$count(sessions)).toBe(2);
  });

  test("last_seen_at is written at most once an hour", async () => {
    const { cookie } = await newSession();
    const lastSeen = async () => (await db.select().from(sessions).get())?.lastSeenAt;

    await getSession(get(cookie), db, NOW + HOUR - 1);
    expect(await lastSeen()).toBe(NOW);
    await getSession(get(cookie), db, NOW + HOUR);
    expect(await lastSeen()).toBe(NOW + HOUR);
  });
});

describe("authorizeAgentRequest", () => {
  test("needs the own origin and a session", async () => {
    const { cookie, id } = await newSession();
    const status = async (request: Request) => {
      const result = await authorizeAgentRequest(request, db, NOW);
      return result instanceof Response ? result.status : result;
    };

    const upgrade = (request: Request) => {
      request.headers.set("Upgrade", "websocket");
      return request;
    };

    expect(await status(upgrade(get(cookie, ORIGIN)))).toEqual({ id });
    expect(await status(upgrade(get(cookie)))).toBe(403);
    expect(await status(upgrade(get(cookie, "https://evil.test")))).toBe(403);
    expect(await status(upgrade(get(cookie, "null")))).toBe(403);
    expect(await status(upgrade(get(undefined, ORIGIN)))).toBe(401);
    // Browsers send no Origin when a page reads from its own site.
    expect(await status(get(cookie))).toEqual({ id });
    expect(await status(get(cookie, "https://evil.test"))).toBe(403);
  });
});

describe("GET /api/pending-actions/:toolCallId", () => {
  async function setup() {
    const alice = await newSession();
    const bob = await newSession();
    const [booking] = await db.select().from(bookings).where(eq(bookings.sessionId, alice.id));
    const prepared = await preparePendingAction(
      db,
      {
        sessionId: alice.id,
        toolCallId: "call-1",
        action: { kind: "cancel", bookingCode: booking?.code as string },
      },
      NOW,
    );
    expect(prepared.ok).toBe(true);
    return { alice, bob, code: booking?.code as string };
  }

  const read = (toolCallId: string, cookie?: string) =>
    handlePendingActionRequest(get(cookie), toolCallId, { db, now: NOW });

  test("shows the card to its own session, without internal IDs", async () => {
    const { alice, code } = await setup();

    const response = await read("call-1", alice.cookie);

    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    const all = await everything(response);
    const { data } = (await response.json()) as { data: Record<string, object> };
    expect(data).toMatchObject({ kind: "cancel", status: "pending", bookingCode: code });
    expect(data.flight).toHaveProperty("flightNumber");
    expect(data.flight).not.toHaveProperty("id");
    expect(data.flight).not.toHaveProperty("seatsLeft");
    for (const table of ["sessions", "bookings", "pending_actions"]) {
      const { results } = await db.$client.prepare(`SELECT id FROM ${table}`).all<{ id: string }>();
      for (const { id } of results) expect(all).not.toContain(id);
    }
  });

  test("gives the same 404 for a missing action and for somebody else's", async () => {
    const { bob } = await setup();

    const theirs = await read("call-1", bob.cookie);
    const missing = await read("call-2", bob.cookie);

    expect([theirs.status, missing.status]).toEqual([404, 404]);
    expect(await everything(theirs)).toBe(await everything(missing));
  });

  test("gives 401 without a session", async () => {
    await setup();
    const response = await read("call-1");
    expect(response.status).toBe(401);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(await response.json()).toMatchObject({ code: "UNAUTHENTICATED" });
  });

  test("the route uses the cookie's session", async () => {
    const { alice, bob } = await setup();
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOW);
    const route = (cookie: string) =>
      pendingActionLoader({
        request: get(cookie),
        params: { toolCallId: "call-1" },
      } as unknown as Parameters<typeof pendingActionLoader>[0]);

    expect((await route(alice.cookie)).status).toBe(200);
    expect((await route(bob.cookie)).status).toBe(404);
  });

  test("one session cannot read another's bookings", async () => {
    const { alice, bob, code } = await setup();
    const codes = async (sessionId: string) => {
      const result = await listBookings(db, { sessionId, includePast: true }, NOW);
      return result.ok ? result.data.map((b) => b.code) : [];
    };
    expect(await codes(alice.id)).toContain(code);
    expect(await codes(bob.id)).toHaveLength(3);
    expect(await codes(bob.id)).not.toContain(code);
  });
});

describe("POST /api/conversations", () => {
  function postConversation(options: { cookie?: string; origin?: string | null } = {}) {
    const { cookie, origin = ORIGIN } = options;
    const headers = new Headers();
    if (origin !== null) headers.set("Origin", origin);
    if (cookie) headers.set("Cookie", cookie);
    return new Request(`${ORIGIN}/api/conversations`, { method: "POST", headers });
  }

  test("refuses missing session, foreign origin, and non-POST methods", async () => {
    const { cookie } = await newSession();
    expect((await handleNewConversationRequest(postConversation(), { db, now: NOW })).status).toBe(
      401,
    );
    expect(
      (
        await handleNewConversationRequest(
          postConversation({ cookie, origin: "https://evil.test" }),
          {
            db,
            now: NOW,
          },
        )
      ).status,
    ).toBe(403);
    expect(
      (
        await handleNewConversationRequest(postConversation({ cookie, origin: null }), {
          db,
          now: NOW,
        })
      ).status,
    ).toBe(403);
    const getReq = new Request(`${ORIGIN}/api/conversations`, { method: "GET" });
    const getRes = await conversationsLoader({ request: getReq } as Parameters<
      typeof conversationsLoader
    >[0]);
    expect(getRes.status).toBe(405);
    expect(getRes.headers.get("Allow")).toBe("POST");
    const putReq = new Request(`${ORIGIN}/api/conversations`, { method: "PUT" });
    const putRes = await conversationsAction({ request: putReq } as Parameters<
      typeof conversationsAction
    >[0]);
    expect(putRes.status).toBe(405);
  });

  test("creates the initial conversation with the session and is idempotent while empty", async () => {
    const { cookie, id } = await newSession();
    expect(await db.$count(conversations, eq(conversations.sessionId, id))).toBe(1);

    const response = await handleNewConversationRequest(postConversation({ cookie }), {
      db,
      now: NOW,
    });
    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(await db.$count(conversations, eq(conversations.sessionId, id))).toBe(1);
    expect(await everything(response)).not.toContain(id);
  });

  test("rotates once after a message, even under parallel requests, without leaking IDs", async () => {
    const { cookie, id } = await newSession();
    await recordConversationMessage(db, id, id, NOW);

    const results = await Promise.all(
      Array.from({ length: 4 }, () =>
        handleNewConversationRequest(postConversation({ cookie }), { db, now: NOW + 1000 }),
      ),
    );
    const statuses = results.map((r) => r.status).sort();
    expect(statuses).toEqual([200, 200, 200, 201]);

    const rows = await db.select().from(conversations).where(eq(conversations.sessionId, id));
    expect(rows).toHaveLength(2);
    const session = await db.select().from(sessions).where(eq(sessions.id, id)).get();
    expect(session?.activeConversationId).not.toBe(id);
    for (const response of results) {
      const text = await everything(response);
      expect(text).not.toContain(id);
      expect(text).not.toContain(session?.activeConversationId as string);
    }
  });

  test("rotates a legacy pre-migration session and rejects an expired session", async () => {
    const token = "l".repeat(43);
    await db.insert(sessions).values({
      id: "legacy",
      tokenHash: await hashToken(token),
      activeConversationId: null,
      messageCount: 3,
      countDate: "2027-01-10",
      createdAt: NOW,
      lastSeenAt: NOW,
    });
    const cookie = `__Host-session=${token}`;

    const rotated = await handleNewConversationRequest(postConversation({ cookie }), {
      db,
      now: NOW + 1000,
    });
    expect(rotated.status).toBe(201);
    const rows = await db.select().from(conversations).where(eq(conversations.sessionId, "legacy"));
    expect(rows).toHaveLength(2);
    expect(rows.find((r) => r.id === "legacy")).toMatchObject({
      messageCount: 3,
      createdAt: NOW,
      lastSeenAt: NOW,
    });

    const expired = await handleNewConversationRequest(postConversation({ cookie }), {
      db,
      now: NOW + SESSION_TTL_MS + 2000,
    });
    expect(expired.status).toBe(401);
  });
});
