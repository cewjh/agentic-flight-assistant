import { env, exports } from "cloudflare:workers";
import type { UIMessage } from "ai";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { MAX_STEPS } from "../../server/agent/flight-agent.ts";
import { deleteAgent } from "../../server/agent/route.ts";
import { bookings, sessions, toolEvents } from "../../server/db/schema.ts";
import { createSampleBookings } from "../../server/domain/bookings.ts";
import { generateFlights } from "../../server/domain/flights.ts";
import { istanbulDate } from "../../server/domain/time.ts";
import { hashToken } from "../../server/session/guest.ts";
import { MESSAGE_LIMITS } from "../../server/session/quota.ts";
import { db, freshDatabase } from "./setup.ts";

const ORIGIN = "https://demo.test";
const worker = (exports as unknown as { default: Fetcher }).default;
const tokenOf = (session: string) => session.padEnd(43, "x");
const cookieOf = (session: string) => `__Host-session=${tokenOf(session)}`;

const open: WebSocket[] = [];
afterEach(() => {
  for (const socket of open.splice(0)) socket.close();
});

// The agent runs on the real clock, unlike the domain tests.
beforeEach(async () => {
  await freshDatabase();
  await db.delete(sessions);
  await generateFlights(db, Date.now());
  for (const id of ["alice", "bob"]) {
    const now = Date.now();
    const tokenHash = await hashToken(tokenOf(id));
    await db.insert(sessions).values({ id, tokenHash, createdAt: now, lastSeenAt: now });
    await createSampleBookings(db, id, now);
  }
});

const CHAT = `${ORIGIN}/agents/flight-agent/me`;

async function connect(session: string, url = CHAT) {
  const response = await worker.fetch(url, {
    headers: { Upgrade: "websocket", Origin: ORIGIN, Cookie: cookieOf(session) },
  });
  const socket = response.webSocket;
  if (!socket) throw new Error(`no websocket: ${response.status}`);
  const frames: string[] = [];
  socket.addEventListener("message", (event) => {
    frames.push(String(event.data));
  });
  socket.accept();
  open.push(socket);
  return { socket, frames };
}

async function history(session: string): Promise<UIMessage[]> {
  const response = await worker.fetch(`${CHAT}/get-messages`, {
    headers: { Cookie: cookieOf(session) },
  });
  expect(response.status).toBe(200);
  return response.json();
}

/** Sends one user message and waits until its turn has ended. */
async function ask(session: string, text: string) {
  const { socket, frames } = await connect(session);
  const id = crypto.randomUUID();
  const message = { id: crypto.randomUUID(), role: "user", parts: [{ type: "text", text }] };
  const body = JSON.stringify({
    messages: [...(await history(session)), message],
    trigger: "submit-message",
  });
  socket.send(
    JSON.stringify({ type: "cf_agent_use_chat_request", id, init: { method: "POST", body } }),
  );
  await expect
    .poll(() => frames.some((f) => f.includes(id) && f.includes('"done":true')), { timeout: 4000 })
    .toBe(true);
  const reply = (await history(session)).findLast((m) => m.role === "assistant");
  const parts = (reply?.parts ?? []) as { type: string; text?: string; output?: unknown }[];
  return {
    frames: frames.join("\n"),
    tools: parts.filter((part) => part.type.startsWith("tool-")),
    text: parts.map((part) => part.text ?? "").join(""),
  };
}

const events = () => db.select().from(toolEvents);

describe("a turn", () => {
  test("chains tools on the user's own data and streams the answer", async () => {
    const { tools, text, frames } = await ask("alice", "Yarınki uçuşum rötarlı mı?");

    expect(tools).toMatchObject([
      { type: "tool-list_my_bookings", output: { ok: true } },
      {
        type: "tool-get_flight_status",
        output: { ok: true, data: { flight: { flightNumber: "YLK 103", delayMinutes: 195 } } },
      },
    ]);
    const mine = await db.select().from(bookings).where(eq(bookings.sessionId, "alice"));
    const theirs = await db.select().from(bookings).where(eq(bookings.sessionId, "bob"));
    const listed = JSON.stringify(tools[0]?.output);
    expect(mine.some((booking) => listed.includes(booking.code))).toBe(true);
    expect(theirs.some((booking) => listed.includes(booking.code))).toBe(false);

    expect(text).toBe("Uçuşunuz rötarlı görünüyor.");
    expect(frames.match(/text-delta/g)?.length).toBeGreaterThan(1);
    expect(await events()).toMatchObject([
      { sessionId: "alice", tool: "list_my_bookings", ok: true },
      { sessionId: "alice", tool: "get_flight_status", ok: true },
    ]);
  });

  test("stops at the step limit and still answers", async () => {
    const { tools, text } = await ask("alice", "sonsuz döngü");
    expect(tools).toHaveLength(MAX_STEPS - 1);
    expect(text).toBe("Burada durup özetliyorum.");
  });

  test("goes on when a tool crashes", async () => {
    await env.DB.prepare("ALTER TABLE flight_schedules RENAME TO broken").run();
    const { tools, text } = await ask("alice", "biletlerim");
    expect(tools).toMatchObject([
      { output: { ok: false, code: "INTERNAL_ERROR", retryable: true } },
    ]);
    expect(JSON.stringify(tools)).not.toMatch(/sql|table/i);
    expect(text).toBe("Biletlerinize ulaşamadım.");
    expect(await events()).toMatchObject([{ ok: false, code: "INTERNAL_ERROR" }]);
  });

  test("reports a used-up model quota as a code", async () => {
    const { frames } = await ask("alice", "kota");
    expect(frames).toContain("MODEL_QUOTA_EXHAUSTED");
    expect(frames).not.toContain("PerDay");
  });

  test("does not reach the model when the session's limit is used up", async () => {
    await db
      .update(sessions)
      .set({ messageCount: MESSAGE_LIMITS.perSession, countDate: istanbulDate(Date.now()) })
      .where(eq(sessions.id, "alice"));
    const { frames, tools, text } = await ask("alice", "biletlerim");
    expect(frames).toContain("SESSION_LIMIT_REACHED");
    expect({ tools, text }).toEqual({ tools: [], text: "" });
    expect(await events()).toEqual([]);
  });

  test("counts one message, however many steps it takes", async () => {
    await ask("alice", "Yarınki uçuşum rötarlı mı?");
    const row = await db.select().from(sessions).where(eq(sessions.id, "alice")).get();
    expect(row?.messageCount).toBe(1);
  });
});

describe("the connection", () => {
  const status = async (headers: Record<string, string>, url = CHAT, method = "GET") =>
    (await worker.fetch(url, { method, headers })).status;
  const upgrade = { Upgrade: "websocket" };

  test("needs a valid session and the site's own origin", async () => {
    const cookie = { Cookie: cookieOf("alice") };
    expect(await status({ ...upgrade, Origin: ORIGIN })).toBe(401);
    expect(await status({ ...upgrade, Origin: ORIGIN, Cookie: cookieOf("mallory") })).toBe(401);
    expect(await status({ ...upgrade, ...cookie, Origin: "https://evil.test" })).toBe(403);
    expect(await status({ ...upgrade, ...cookie })).toBe(403);
  });

  test("reads the history only with a session and never for a foreign origin", async () => {
    const url = `${CHAT}/get-messages`;
    expect(await status({}, url)).toBe(401);
    expect(await status({ Cookie: cookieOf("alice"), Origin: "https://evil.test" }, url)).toBe(403);
  });

  test("exposes no other agent route", async () => {
    const headers = { Cookie: cookieOf("alice"), Origin: ORIGIN };
    expect(await status(headers)).toBe(404);
    expect(await status(headers, `${CHAT}/get-messages`, "POST")).toBe(404);
    expect(await status(headers, `${CHAT}/callback`)).toBe(404);
  });

  test("ignores the agent name in the URL and never reveals the session", async () => {
    await ask("alice", "biletlerim");
    const { frames } = await connect("bob", `${ORIGIN}/agents/flight-agent/alice`);
    await expect.poll(() => frames.length).toBeGreaterThan(0);
    expect(await history("bob")).toEqual([]);

    const { frames: own } = await ask("bob", "biletlerim");
    expect(own).not.toContain("alice");
    expect(own).not.toContain('"bob"');
  });
});

test("deleting an agent removes its conversation", async () => {
  await ask("alice", "biletlerim");
  expect(await history("alice")).not.toEqual([]);
  await deleteAgent(env, "alice");
  await expect.poll(() => history("alice").catch(() => "restarting")).toEqual([]);
});
