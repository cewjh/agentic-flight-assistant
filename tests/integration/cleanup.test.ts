import { createScheduledController } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { getAgentByName } from "agents";
import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, test, vi } from "vitest";
import {
  actionReceipts,
  bookings,
  conversations,
  flights,
  pendingActions,
  sessions,
} from "../../server/db/schema.ts";
import { createSampleBookings } from "../../server/domain/bookings.ts";
import { commitPendingAction, preparePendingAction } from "../../server/domain/pending-actions.ts";
import { DAY_MS } from "../../server/domain/time.ts";
import {
  deleteExpiredSessions,
  findExpiredSessions,
  findSessionConversations,
} from "../../server/session/cleanup.ts";
import { runDailyJob } from "../../server/session/daily.ts";
import worker from "../../workers/app.ts";
import { db, freshDatabase, NOW } from "./setup.ts";

beforeEach(freshDatabase);

const noAgent = async () => {};
const FLIGHT = "YLK101-2027-01-11";
/** Eight days after the sessions were last seen. */
const LATER = NOW + 8 * DAY_MS;

const seats = async () => (await db.select().from(flights)).map((f) => [f.id, f.seatsLeft]).sort();
const ids = async () => (await db.select().from(sessions)).map((s) => s.id).sort();

async function commit(sessionId: string, toolCallId: string, flightId = FLIGHT) {
  await preparePendingAction(
    db,
    {
      sessionId,
      toolCallId,
      action: { kind: "book", flightId, fareType: "basic", passengerName: "Test Yolcu" },
    },
    NOW,
  );
  const result = await commitPendingAction(db, { sessionId, toolCallId }, NOW);
  if (!result.ok) throw new Error(result.code);
  return result.data.bookingCode;
}

const touch = (id: string, lastSeenAt: number) =>
  db.update(sessions).set({ lastSeenAt }).where(eq(sessions.id, id));

describe("cleanup", () => {
  test("returns held seats exactly once and removes everything of the session", async () => {
    const before = await seats();
    await createSampleBookings(db, "alice", NOW);
    await commit("alice", "a1");
    await commit("alice", "a2");
    const cancelled = await commit("alice", "a3");
    await preparePendingAction(
      db,
      { sessionId: "alice", toolCallId: "a4", action: { kind: "cancel", bookingCode: cancelled } },
      NOW,
    );
    await commitPendingAction(db, { sessionId: "alice", toolCallId: "a4" }, NOW);

    const expired = await findExpiredSessions(db, LATER);
    expect(expired.sort()).toEqual(["alice", "bob"]);
    expect(await deleteExpiredSessions(db, expired, LATER)).toEqual({ deleted: 2 });

    expect(await seats()).toEqual(before);
    for (const table of [sessions, bookings, pendingActions, actionReceipts]) {
      expect(await db.$count(table)).toBe(0);
    }

    expect(await deleteExpiredSessions(db, expired, LATER)).toEqual({ deleted: 0 });
    expect(await seats()).toEqual(before);
  });

  test("keeps active sessions, their seats and one that came back in the meantime", async () => {
    await commit("alice", "a1");
    await commit("bob", "b1");
    const taken = await seats();
    const expired = await findExpiredSessions(db, LATER);
    await touch("bob", LATER - 1);

    expect(await deleteExpiredSessions(db, expired, LATER)).toEqual({ deleted: 1 });

    expect(await ids()).toEqual(["bob"]);
    expect(await db.$count(bookings)).toBe(1);
    const flight = await db.select().from(flights).where(eq(flights.id, FLIGHT)).get();
    const was = taken.find(([id]) => id === FLIGHT)?.[1] as number;
    expect(flight?.seatsLeft).toBe(was + 1);
    expect(await findExpiredSessions(db, LATER)).toEqual([]);
  });

  test("expires only after 7 full days", async () => {
    expect(await findExpiredSessions(db, NOW + 7 * DAY_MS)).toEqual([]);
    expect(await findExpiredSessions(db, NOW + 7 * DAY_MS + 1)).toHaveLength(2);
    expect(await deleteExpiredSessions(db, ["alice"], NOW + 7 * DAY_MS)).toEqual({ deleted: 0 });
  });

  test("takes at most 100 sessions, the longest unused first", async () => {
    await db.$client
      .prepare(
        `INSERT INTO sessions (id, token_hash, created_at, last_seen_at)
         SELECT 's' || value, 's' || value, ?1, ?1 + value + 1
         FROM json_each(?2)`,
      )
      .bind(NOW, JSON.stringify([...Array(120).keys()]))
      .run();

    const found = await findExpiredSessions(db, LATER, 1000);

    expect(found).toHaveLength(100);
    expect(found.slice(0, 3).sort()).toEqual(["alice", "bob", "s0"]);
  });
});

describe("the daily job", () => {
  test("adds flights and removes expired sessions", async () => {
    const count = await db.$count(flights);
    await touch("bob", LATER);

    await runDailyJob(db, LATER, noAgent);

    expect(await db.$count(flights)).toBeGreaterThan(count);
    expect(await ids()).toEqual(["bob"]);
  });

  test("cleans up even if generating flights fails", async () => {
    const batch = db.$client.batch.bind(db.$client);
    const spy = vi
      .spyOn(db.$client, "batch")
      .mockRejectedValueOnce(new Error("boom"))
      .mockImplementation(batch);

    await expect(runDailyJob(db, LATER, noAgent)).rejects.toThrow("The daily job failed.");

    spy.mockRestore();
    expect(await ids()).toEqual([]);
  });

  test("generates flights even if cleanup fails", async () => {
    const count = await db.$count(flights);
    await db.$client
      .prepare(
        `CREATE TRIGGER keep BEFORE DELETE ON sessions BEGIN SELECT RAISE(ABORT, 'boom'); END`,
      )
      .run();

    await expect(runDailyJob(db, LATER, noAgent)).rejects.toThrow("The daily job failed.");

    expect(await db.$count(flights)).toBeGreaterThan(count);
    expect(await ids()).toEqual(["alice", "bob"]);
  });
});

test("a session stays when its conversation cannot be deleted", async () => {
  const failing = async (id: string) => {
    if (id === "alice") throw new Error("agent unreachable");
  };
  await expect(runDailyJob(db, LATER, failing)).rejects.toThrow("The daily job failed.");
  expect(await ids()).toEqual(["alice"]);
});

test("the cron trigger runs the daily job", async () => {
  await db.delete(flights);
  const agent = await getAgentByName(env.FlightAgent, "alice");
  await agent.saveMessages([{ id: "m", role: "user", parts: [{ type: "text", text: "Merhaba" }] }]);
  const controller = createScheduledController({ scheduledTime: LATER, cron: "10 21 * * *" });
  await worker.scheduled(controller, env);
  expect(await db.$count(flights)).toBeGreaterThan(0);
  expect(await ids()).toEqual([]);
  const history = async () => {
    const restarted = await getAgentByName(env.FlightAgent, "alice");
    const url = "https://demo.test/agents/flight-agent/me/get-messages";
    return (await restarted.fetch(url)).json();
  };
  await expect.poll(() => history().catch(() => "restarting")).toEqual([]);
});

test("deletes all conversation DOs for an expired session and keeps it if one fails", async () => {
  await db.insert(conversations).values([
    { id: "alice-c1", sessionId: "alice", messageCount: 1, createdAt: NOW, lastSeenAt: NOW },
    { id: "alice-c2", sessionId: "alice", messageCount: 1, createdAt: NOW, lastSeenAt: NOW },
  ]);
  const deleted: string[] = [];
  const failSecond = async (id: string) => {
    if (id === "alice-c2") throw new Error("boom");
    deleted.push(id);
  };
  await expect(runDailyJob(db, LATER, failSecond)).rejects.toThrow("The daily job failed.");
  // alice stays because alice-c2 failed; bob is removed cleanly.
  expect(await ids()).toEqual(["alice"]);
  expect(await db.$count(conversations)).toBe(2);

  deleted.length = 0;
  await runDailyJob(db, LATER, async (id) => {
    deleted.push(id);
  });
  expect(deleted.sort()).toEqual(["alice-c1", "alice-c2"]);
  expect(await ids()).toEqual([]);
  expect(await db.$count(conversations)).toBe(0);
});

test("findSessionConversations handles more than 100 sessions via json_each", async () => {
  await db.$client
    .prepare(
      `INSERT INTO sessions (id, token_hash, created_at, last_seen_at)
       SELECT 'bulk-' || value, 'bulk-' || value, ?1, ?1
       FROM json_each(?2)`,
    )
    .bind(NOW, JSON.stringify([...Array(120).keys()]))
    .run();
  await db.$client
    .prepare(
      `INSERT INTO conversations (id, session_id, message_count, created_at, last_seen_at)
       SELECT 'conv-' || value, 'bulk-' || value, 1, ?1, ?1
       FROM json_each(?2)`,
    )
    .bind(NOW, JSON.stringify([...Array(120).keys()]))
    .run();
  const sessionIds = Array.from({ length: 120 }, (_, i) => `bulk-${i}`);
  const found = await findSessionConversations(db, sessionIds);
  expect(found.size).toBe(120);
  expect(found.get("bulk-0")).toEqual(["conv-0"]);
  expect(found.get("bulk-119")).toEqual(["conv-119"]);
});
