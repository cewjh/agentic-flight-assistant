import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, test } from "vitest";
import { sessions } from "../../server/db/schema.ts";
import { SESSION_TTL_MS } from "../../server/session/guest.ts";
import { consumeMessage, MESSAGE_LIMITS } from "../../server/session/quota.ts";
import { db, freshDatabase, NOW } from "./setup.ts";

beforeEach(freshDatabase);

/** Istanbul midnight after NOW. */
const MIDNIGHT = Date.parse("2027-01-10T21:00:00Z");

const row = (id: string) => db.select().from(sessions).where(eq(sessions.id, id)).get();
const used = (id: string, messageCount: number) =>
  db.update(sessions).set({ messageCount, countDate: "2027-01-10" }).where(eq(sessions.id, id));
const code = async (result: ReturnType<typeof consumeMessage>) => {
  const value = await result;
  return value.ok ? "ok" : value.code;
};

test("40 messages pass and the 41st does not", async () => {
  expect(MESSAGE_LIMITS).toEqual({ perSession: 40, perSite: 300 });
  for (let i = 1; i <= 40; i++) {
    expect(await consumeMessage(db, "alice", NOW)).toEqual({ ok: true, data: { used: i } });
  }
  expect(await consumeMessage(db, "alice", NOW)).toMatchObject({
    ok: false,
    code: "SESSION_LIMIT_REACHED",
    retryable: false,
  });
  expect(await row("alice")).toMatchObject({ messageCount: 40, countDate: "2027-01-10" });
  expect(await code(consumeMessage(db, "bob", NOW))).toBe("ok");
});

test("the count restarts at Istanbul midnight", async () => {
  await used("alice", 40);
  expect(await code(consumeMessage(db, "alice", MIDNIGHT - 1))).toBe("SESSION_LIMIT_REACHED");
  expect(await consumeMessage(db, "alice", MIDNIGHT)).toEqual({ ok: true, data: { used: 1 } });
  expect(await row("alice")).toMatchObject({
    messageCount: 1,
    countDate: "2027-01-11",
    lastSeenAt: MIDNIGHT,
  });
});

test("a late call from yesterday does not reopen the new day", async () => {
  await consumeMessage(db, "alice", MIDNIGHT);
  await db.update(sessions).set({ messageCount: 40 }).where(eq(sessions.id, "alice"));

  expect(await code(consumeMessage(db, "alice", MIDNIGHT - 1))).toBe("SESSION_LIMIT_REACHED");
  expect(await row("alice")).toMatchObject({ messageCount: 40, countDate: "2027-01-11" });
});

test("a message does not revive an expired session", async () => {
  const late = NOW + SESSION_TTL_MS + 1;
  expect(await code(consumeMessage(db, "alice", late))).toBe("UNAUTHENTICATED");
  expect(await row("alice")).toMatchObject({ lastSeenAt: NOW, messageCount: 0 });
});

test("parallel messages at 39 let exactly one through", async () => {
  await used("alice", 39);
  const results = await Promise.all(
    Array.from({ length: 5 }, () => code(consumeMessage(db, "alice", NOW))),
  );
  expect(results.filter((r) => r === "ok")).toHaveLength(1);
  expect((await row("alice"))?.messageCount).toBe(40);
});

describe("the site limit", () => {
  const limits = { perSession: 40, perSite: 50 };

  test("counts all sessions of the day", async () => {
    await used("alice", 30);
    await used("bob", 19);
    expect(await code(consumeMessage(db, "bob", NOW, limits))).toBe("ok");
    expect(await consumeMessage(db, "alice", NOW, limits)).toMatchObject({
      code: "SITE_LIMIT_REACHED",
      retryable: false,
    });
    expect((await row("alice"))?.messageCount).toBe(30);
    // Yesterday's messages do not count.
    expect(await code(consumeMessage(db, "alice", MIDNIGHT, limits))).toBe("ok");
  });

  test("holds under parallel calls from two sessions", async () => {
    await used("alice", 30);
    await used("bob", 19);
    const results = await Promise.all(
      ["alice", "bob", "alice", "bob"].map((id) => code(consumeMessage(db, id, NOW, limits))),
    );
    expect(results.filter((r) => r === "ok")).toHaveLength(1);
  });
});

test("an unknown session counts nothing", async () => {
  expect(await code(consumeMessage(db, "nobody", NOW))).toBe("UNAUTHENTICATED");
});
