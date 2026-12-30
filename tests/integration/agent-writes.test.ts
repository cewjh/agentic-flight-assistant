import { env } from "cloudflare:workers";
import { and, eq } from "drizzle-orm";
import { expect, test } from "vitest";
import { formatMoney } from "../../server/agent/format.ts";
import { bookings, flights, pendingActions, sessions } from "../../server/db/schema.ts";
import { getPendingAction } from "../../server/domain/pending-actions.ts";
import { DAY_MS, istanbulDate } from "../../server/domain/time.ts";
import { ask, connect, history } from "./chat.ts";
import { db } from "./setup.ts";

type Part = { type: string; state?: string; toolCallId?: string; text?: string; output?: unknown };

const partsOf = async (session: string) =>
  (await history(session))
    .filter((message) => message.role === "assistant")
    .flatMap((message) => message.parts as Part[]);
const writePart = async (session: string) =>
  (await partsOf(session)).findLast((part) =>
    /^tool-(book_flight|cancel_booking|change_booking_date)$/.test(part.type),
  );
const said = async (session: string) =>
  (await partsOf(session)).map((part) => part.text ?? "").join("");

/** Asks for a write and returns the tool call that waits for approval. */
async function askForCard(session: string, text: string) {
  await ask(session, text);
  const part = await writePart(session);
  expect(part?.state).toBe("approval-requested");
  return part?.toolCallId ?? "";
}

async function answer(session: string, toolCallId: string, approved: boolean) {
  const { socket } = await connect(session);
  socket.send(
    JSON.stringify({ type: "cf_agent_tool_approval", toolCallId, approved, autoContinue: true }),
  );
}

const active = (session: string) =>
  db
    .select()
    .from(bookings)
    .where(and(eq(bookings.sessionId, session), eq(bookings.status, "active")));
const pending = (toolCallId: string) =>
  db.select().from(pendingActions).where(eq(pendingActions.toolCallId, toolCallId)).get();
const inFiveDays = () => istanbulDate(Date.now() + 5 * DAY_MS);

test("cancels only after the user approves the card", async () => {
  const before = await active("alice");
  const id = await askForCard("alice", "Uçuşumu iptal et");

  expect(await active("alice")).toEqual(before);
  expect(
    await getPendingAction(db, { sessionId: "alice", toolCallId: id }, Date.now()),
  ).toMatchObject({ ok: true, data: { kind: "cancel", status: "pending" } });

  await answer("alice", id, true);
  await expect.poll(() => said("alice")).toContain("İşleminiz tamamlandı.");
  expect(await active("alice")).toHaveLength(before.length - 1);
  expect(await pending(id)).toMatchObject({ status: "committed" });
  expect(await writePart("alice")).toMatchObject({
    output: { ok: true, data: { done: "cancel", refund: expect.stringMatching(/ TL$/) } },
  });
  // The continuation is not a second message.
  const row = await db.select().from(sessions).where(eq(sessions.id, "alice")).get();
  expect(row?.messageCount).toBe(1);
});

test("changes nothing when the user declines", async () => {
  const before = await active("alice");
  const id = await askForCard("alice", "Uçuşumu iptal et");
  await answer("alice", id, false);
  await expect.poll(() => said("alice")).toContain("hiçbir şeyi değiştirmedim");
  expect(await active("alice")).toEqual(before);
  expect(await pending(id)).toMatchObject({ status: "rejected" });
});

test("books a seat after approval, once, even when two tabs approve", async () => {
  const before = await active("alice");
  const id = await askForCard("alice", `${inFiveDays()} için koltuk satın al`);
  const flightId = (await pending(id))?.flightId ?? "";
  const seats = async () =>
    (await db.select().from(flights).where(eq(flights.id, flightId)).get())?.seatsLeft ?? 0;
  const free = await seats();

  await Promise.all([answer("alice", id, true), answer("alice", id, true)]);
  await expect.poll(() => said("alice")).toContain("İşleminiz tamamlandı.");
  expect(await active("alice")).toHaveLength(before.length + 1);
  expect(await seats()).toBe(free - 1);
});

test("moves a booking to another date after approval", async () => {
  const id = await askForCard("alice", `Uçuşumu ${inFiveDays()} gününe değiştir`);
  const action = await pending(id);
  await answer("alice", id, true);
  await expect.poll(() => said("alice")).toContain("İşleminiz tamamlandı.");
  const moved = await db
    .select()
    .from(bookings)
    .where(eq(bookings.id, action?.bookingId ?? ""))
    .get();
  expect(moved).toMatchObject({ status: "active", flightId: action?.flightId });
});

test("shows no card for another session's booking and leaves it alone", async () => {
  const before = await active("bob");
  await ask("alice", `${before[0]?.code} iptal`);
  expect(await writePart("alice")).toMatchObject({
    output: { ok: false, code: "BOOKING_NOT_FOUND" },
  });
  expect(await active("bob")).toEqual(before);
  expect(await db.select().from(pendingActions)).toEqual([]);
});

test("never runs unapproved when preparing fails after the row was stored", async () => {
  const before = await active("alice");
  // The row is valid enough to be committed, but building its card throws.
  await env.DB.prepare(
    `CREATE TRIGGER broken AFTER INSERT ON pending_actions BEGIN
       UPDATE pending_actions
       SET args_json = json_set(args_json, '$.quote.flightId', 'missing') WHERE id = NEW.id;
     END`,
  ).run();
  await ask("alice", "Uçuşumu iptal et");
  expect(await db.select().from(pendingActions)).toHaveLength(1);
  expect((await writePart("alice"))?.state).toBe("output-denied");
  expect(await active("alice")).toEqual(before);
});

test("a new message closes an unanswered card for good", async () => {
  const before = await active("alice");
  const id = await askForCard("alice", "Uçuşumu iptal et");
  await ask("alice", "Merhaba");
  expect(await pending(id)).toMatchObject({ status: "rejected" });

  await answer("alice", id, true);
  await ask("alice", "Merhaba tekrar");
  expect(await active("alice")).toEqual(before);
});

test("the listed refund is the one the cancellation card shows", async () => {
  const id = await askForCard("alice", "Uçuşumu iptal et");
  const list = (await partsOf("alice")).find((part) => part.type === "tool-list_my_bookings");
  const listed = list?.output as { data: { bookings: { refundIfCancelledNow: string }[] } };
  const action = await pending(id);
  expect(listed.data.bookings[0]?.refundIfCancelledNow).toBe(formatMoney(action?.amount ?? -1));
});
