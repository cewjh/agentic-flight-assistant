import { count, eq } from "drizzle-orm";
import { beforeEach, describe, expect, test, vi } from "vitest";
import {
  actionReceipts,
  bookings,
  flights,
  pendingActions,
  sessions,
} from "../../server/db/schema.ts";
import { createSampleBookings, listBookings } from "../../server/domain/bookings.ts";
import {
  type Action,
  commitPendingAction,
  getPendingAction,
  preparePendingAction,
  rejectPendingAction,
} from "../../server/domain/pending-actions.ts";
import { db, freshDatabase, NOW } from "./setup.ts";

beforeEach(freshDatabase);

/** BJV outbound flights: tomorrow 07:00 and 19:00, the day after 07:00. */
const FLIGHT = "YLK101-2027-01-11";
const LATER = "YLK105-2027-01-11";
const NEXT_DAY = "YLK101-2027-01-12";

const alice = (toolCallId: string) => ({ sessionId: "alice", toolCallId });
const bob = (toolCallId: string) => ({ sessionId: "bob", toolCallId });

const book = (flightId = FLIGHT): Action => ({
  kind: "book",
  flightId,
  fareType: "basic",
  passengerName: "Test Yolcu",
});

const flight = async (id: string) => {
  const row = await db.select().from(flights).where(eq(flights.id, id)).get();
  if (!row) throw new Error(`no flight ${id}`);
  return row;
};
const seats = async (id: string) => (await flight(id)).seatsLeft;
const allBookings = () => db.select().from(bookings);
const allPending = () => db.select().from(pendingActions);
const receipts = () => db.$count(actionReceipts);

async function prepare(key: { sessionId: string; toolCallId: string }, action: Action, now = NOW) {
  const result = await preparePendingAction(db, { ...key, action }, now);
  if (!result.ok) throw new Error(result.code);
  return result.data;
}

/** A paid booking made through the real flow. */
async function bookFor(sessionId: string, flightId = FLIGHT, fareType: "basic" | "flex" = "basic") {
  const key = { sessionId, toolCallId: `setup-${crypto.randomUUID()}` };
  await prepare(key, { kind: "book", flightId, fareType, passengerName: "Test Yolcu" });
  const result = await commitPendingAction(db, key, NOW);
  if (!result.ok) throw new Error(result.code);
  return result.data.bookingCode;
}

const bookingByCode = async (code: string) => {
  const row = await db.select().from(bookings).where(eq(bookings.code, code)).get();
  if (!row) throw new Error(`no booking ${code}`);
  return row;
};

const codeOf = (result: { ok: boolean; code?: string }) => (result.ok ? "ok" : result.code);

describe("preparing", () => {
  test("stores the quote without writing anything else", async () => {
    const { priceBasic, seatsLeft } = await flight(FLIGHT);
    const view = await prepare(alice("t1"), book());

    expect(view).toMatchObject({
      kind: "book",
      status: "pending",
      price: priceBasic,
      amountDue: priceBasic,
      passengerName: "Test Yolcu",
      expiresAt: NOW + 10 * 60_000,
      flight: { id: FLIGHT },
    });
    expect(await allPending()).toMatchObject([{ amount: priceBasic, status: "pending" }]);
    expect(await allBookings()).toEqual([]);
    expect(await seats(FLIGHT)).toBe(seatsLeft);
  });

  test("a second call with the same tool call leaves the row unchanged", async () => {
    await prepare(alice("t1"), book());
    const before = await allPending();
    await db.update(flights).set({ priceBasic: 999_900 }).where(eq(flights.id, FLIGHT));

    const again = await prepare(alice("t1"), book(LATER), NOW + 60_000);

    expect(again.flight.id).toBe(FLIGHT);
    expect(await allPending()).toEqual(before);
  });

  test("parallel calls store one row", async () => {
    await Promise.all([prepare(alice("t1"), book()), prepare(alice("t1"), book())]);
    expect(await allPending()).toHaveLength(1);
  });

  test("another session can neither see nor use a pending action", async () => {
    await prepare(alice("t1"), book());

    const reused = await preparePendingAction(db, { ...bob("t1"), action: book() }, NOW);
    expect(reused).toMatchObject({ ok: false, code: "ACTION_CONFLICT" });
    expect(reused).not.toHaveProperty("data");
    for (const call of [getPendingAction, rejectPendingAction, commitPendingAction]) {
      expect(await call(db, bob("t1"), NOW)).toEqual(await call(db, bob("unknown"), NOW));
      expect(codeOf(await call(db, bob("t1"), NOW))).toBe("ACTION_NOT_FOUND");
    }
    expect(await allPending()).toMatchObject([{ sessionId: "alice", status: "pending" }]);
    expect(await allBookings()).toEqual([]);
  });

  test("another session's booking looks like a missing one", async () => {
    const code = await bookFor("alice");
    for (const action of [
      { kind: "cancel", bookingCode: code },
      { kind: "change", bookingCode: code, newFlightId: LATER },
    ] as Action[]) {
      const theirs = await preparePendingAction(db, { ...bob("x"), action }, NOW);
      const missing = await preparePendingAction(
        db,
        { ...bob("y"), action: { ...action, bookingCode: "ZZZZZZ" } as Action },
        NOW,
      );
      expect(codeOf(theirs)).toBe("BOOKING_NOT_FOUND");
      expect(theirs).toEqual(missing);
    }
    expect(await allPending()).toHaveLength(1);
  });

  test("refuses what cannot be done", async () => {
    const code = await bookFor("alice");
    const attempt = async (action: Action, now = NOW) =>
      codeOf(await preparePendingAction(db, { ...alice(crypto.randomUUID()), action }, now));
    const change = (newFlightId: string): Action => ({
      kind: "change",
      bookingCode: code,
      newFlightId,
    });

    expect(await attempt(book("nope"))).toBe("FLIGHT_NOT_FOUND");
    expect(await attempt(book("YLK101-2027-01-10"))).toBe("SALES_CLOSED");
    expect(await attempt({ ...book(), passengerName: "  " } as Action)).toBe("INVALID_INPUT");
    expect(await attempt(change(FLIGHT))).toBe("SAME_FLIGHT");
    expect(await attempt(change("YLK201-2027-01-11"))).toBe("ROUTE_MISMATCH");
    expect(await attempt(change("YLK102-2027-01-11"))).toBe("ROUTE_MISMATCH");
    expect(await attempt(change("YLK101-2027-01-09"))).toBe("SALES_CLOSED");

    // The booked flight leaves at 07:00.
    const cutoff = Date.parse("2027-01-11T05:00:00+03:00");
    const cancel: Action = { kind: "cancel", bookingCode: code.toLowerCase() };
    expect(await attempt(cancel, cutoff)).toBe("ok");
    expect(await attempt(cancel, cutoff + 1)).toBe("DEADLINE_PASSED");
    expect(await attempt(change(LATER), cutoff + 1)).toBe("DEADLINE_PASSED");
  });
});

describe("committing", () => {
  test("books a seat", async () => {
    const { seatsLeft, priceBasic } = await flight(FLIGHT);
    await prepare(alice("t1"), book());

    const result = await commitPendingAction(db, alice("t1"), NOW);

    const [booking] = await allBookings();
    expect(result).toEqual({
      ok: true,
      data: { kind: "book", bookingCode: booking?.code, refund: 0, amountDue: priceBasic },
    });
    expect(booking).toMatchObject({
      sessionId: "alice",
      flightId: FLIGHT,
      pricePaid: priceBasic,
      status: "active",
      holdsSeat: true,
      version: 1,
    });
    expect(await seats(FLIGHT)).toBe(seatsLeft - 1);
    expect(await allPending()).toMatchObject([{ status: "committed", bookingId: booking?.id }]);
    expect(await getPendingAction(db, alice("t1"), NOW)).toMatchObject({
      data: { status: "committed", bookingCode: booking?.code },
    });
  });

  test("cancels with a refund and returns the seat", async () => {
    const before = await seats(FLIGHT);
    const code = await bookFor("alice");
    const { pricePaid } = await bookingByCode(code);
    const view = await prepare(alice("t1"), { kind: "cancel", bookingCode: code });
    const fee = Math.floor(pricePaid / 4);
    expect(view).toMatchObject({ refund: pricePaid - fee, fee, reason: "BASIC_CANCEL_FEE" });

    expect(codeOf(await commitPendingAction(db, alice("t1"), NOW))).toBe("ok");

    expect(await bookingByCode(code)).toMatchObject({
      status: "cancelled",
      holdsSeat: false,
      version: 2,
    });
    expect(await seats(FLIGHT)).toBe(before);
  });

  test("changes flight, moves the seat and collects the amount due", async () => {
    const [oldSeats, newSeats] = [await seats(FLIGHT), await seats(NEXT_DAY)];
    const code = await bookFor("alice");
    const { pricePaid } = await bookingByCode(code);
    await db
      .update(flights)
      .set({ priceBasic: pricePaid + 10_000 })
      .where(eq(flights.id, NEXT_DAY));
    const view = await prepare(alice("t1"), {
      kind: "change",
      bookingCode: code,
      newFlightId: NEXT_DAY,
    });
    expect(view).toMatchObject({
      fee: 30_000,
      amountDue: 40_000,
      flight: { id: FLIGHT },
      newFlight: { id: NEXT_DAY },
    });

    expect(codeOf(await commitPendingAction(db, alice("t1"), NOW))).toBe("ok");

    expect(await bookingByCode(code)).toMatchObject({
      flightId: NEXT_DAY,
      pricePaid: pricePaid + 10_000,
      status: "active",
      holdsSeat: true,
      version: 2,
    });
    expect([await seats(FLIGHT), await seats(NEXT_DAY)]).toEqual([oldSeats, newSeats - 1]);
    // The card still shows the flight that was left.
    expect(await getPendingAction(db, alice("t1"), NOW)).toMatchObject({
      data: { flight: { id: FLIGHT }, newFlight: { id: NEXT_DAY } },
    });
  });

  test("waives change fee on a 180+ min delayed Basic booking and detects delay changes before commit", async () => {
    const code = await bookFor("alice");
    const { pricePaid } = await bookingByCode(code);
    await db.update(flights).set({ delayMin: 195 }).where(eq(flights.id, FLIGHT));
    await db
      .update(flights)
      .set({ priceBasic: pricePaid + 10_000 })
      .where(eq(flights.id, NEXT_DAY));

    const view = await prepare(alice("t-delay"), {
      kind: "change",
      bookingCode: code,
      newFlightId: NEXT_DAY,
    });
    expect(view).toMatchObject({
      fee: 0,
      amountDue: 10_000,
      reason: "DELAY_FREE_CHANGE",
    });

    // If the delay drops below 180 min before commit, recheck refuses the stale fee.
    await db.update(flights).set({ delayMin: 0 }).where(eq(flights.id, FLIGHT));
    expect(codeOf(await commitPendingAction(db, alice("t-delay"), NOW))).toBe("REFUND_CHANGED");

    // Re-prepared with the 195 min delay intact, commit succeeds with fee 0.
    await db.update(flights).set({ delayMin: 195 }).where(eq(flights.id, FLIGHT));
    await prepare(alice("t-delay-2"), {
      kind: "change",
      bookingCode: code,
      newFlightId: NEXT_DAY,
    });
    expect(codeOf(await commitPendingAction(db, alice("t-delay-2"), NOW))).toBe("ok");
    expect(await bookingByCode(code)).toMatchObject({
      flightId: NEXT_DAY,
      pricePaid: pricePaid + 10_000,
      status: "active",
    });
  });

  test("allows fee-free change on an airline-cancelled Basic booking past the 2-hour cutoff", async () => {
    const code = await bookFor("alice");
    const { pricePaid } = await bookingByCode(code);
    await db.update(flights).set({ status: "cancelled" }).where(eq(flights.id, FLIGHT));
    await db
      .update(flights)
      .set({ priceBasic: pricePaid + 15_000 })
      .where(eq(flights.id, NEXT_DAY));
    // Past the 2-hour cutoff for FLIGHT (departs 2027-01-11 07:00).
    const pastCutoff = Date.parse("2027-01-11T06:00:00+03:00");

    const view = await preparePendingAction(
      db,
      {
        ...alice("t-cancel"),
        action: { kind: "change", bookingCode: code, newFlightId: NEXT_DAY },
      },
      pastCutoff,
    );
    expect(view).toMatchObject({
      ok: true,
      data: { fee: 0, amountDue: 15_000, reason: "FLIGHT_CANCELLED_FREE_CHANGE" },
    });
    expect(codeOf(await commitPendingAction(db, alice("t-cancel"), pastCutoff))).toBe("ok");
    expect(await bookingByCode(code)).toMatchObject({
      flightId: NEXT_DAY,
      pricePaid: pricePaid + 15_000,
      status: "active",
    });
  });

  test("enforces the 2-hour cutoff relative to estimated departure for a 180+ min delayed change", async () => {
    const code = await bookFor("alice");
    // FLIGHT departs 2027-01-11 07:00; with 180 min delay estimated departure is 10:00 -> cutoff 08:00.
    await db.update(flights).set({ delayMin: 180 }).where(eq(flights.id, FLIGHT));
    const atCutoff = Date.parse("2027-01-11T08:00:00+03:00");
    expect(
      codeOf(
        await preparePendingAction(
          db,
          {
            ...alice("t-open"),
            action: { kind: "change", bookingCode: code, newFlightId: NEXT_DAY },
          },
          atCutoff,
        ),
      ),
    ).toBe("ok");
    expect(
      codeOf(
        await preparePendingAction(
          db,
          {
            ...alice("t-late"),
            action: { kind: "change", bookingCode: code, newFlightId: NEXT_DAY },
          },
          atCutoff + 1,
        ),
      ),
    ).toBe("DEADLINE_PASSED");
  });

  test("two sessions contest the last seat and one wins", async () => {
    await db.update(flights).set({ seatsLeft: 1 }).where(eq(flights.id, FLIGHT));
    await prepare(alice("a"), book());
    await prepare(bob("b"), book());

    const results = await Promise.all([
      commitPendingAction(db, alice("a"), NOW),
      commitPendingAction(db, bob("b"), NOW),
    ]);

    expect(results.map(codeOf).sort()).toEqual(["NO_SEATS", "ok"]);
    expect(await seats(FLIGHT)).toBe(0);
    expect(await allBookings()).toHaveLength(1);
    expect(await receipts()).toBe(1);
    expect((await allPending()).map((p) => p.status).sort()).toEqual(["committed", "pending"]);
  });

  test("a parallel double commit writes once", async () => {
    const before = await seats(FLIGHT);
    await prepare(alice("t1"), book());

    const results = await Promise.all([
      commitPendingAction(db, alice("t1"), NOW),
      commitPendingAction(db, alice("t1"), NOW),
    ]);

    expect(results.map(codeOf).sort()).toEqual(["ACTION_ALREADY_COMMITTED", "ok"]);
    expect(await allBookings()).toHaveLength(1);
    expect(await seats(FLIGHT)).toBe(before - 1);
    expect(await receipts()).toBe(1);
  });

  test("only one of two actions on the same booking succeeds", async () => {
    const [oldSeats, newSeats] = [await seats(FLIGHT), await seats(LATER)];
    const code = await bookFor("alice");
    await prepare(alice("cancel"), { kind: "cancel", bookingCode: code });
    await prepare(alice("change"), { kind: "change", bookingCode: code, newFlightId: LATER });

    const results = await Promise.all([
      commitPendingAction(db, alice("cancel"), NOW),
      commitPendingAction(db, alice("change"), NOW),
    ]);

    expect(results.filter((r) => r.ok)).toHaveLength(1);
    const booking = await bookingByCode(code);
    expect(booking.version).toBe(2);
    const cancelled = booking.status === "cancelled";
    expect([await seats(FLIGHT), await seats(LATER)]).toEqual([
      oldSeats,
      cancelled ? newSeats : newSeats - 1,
    ]);
    // One receipt for the booking itself, one for the action that won.
    expect(await receipts()).toBe(2);
  });

  test("an expired approval writes nothing", async () => {
    const before = await seats(FLIGHT);
    await prepare(alice("t1"), book());

    const result = await commitPendingAction(db, alice("t1"), NOW + 10 * 60_000);

    expect(codeOf(result)).toBe("ACTION_EXPIRED");
    expect(await allBookings()).toEqual([]);
    expect(await seats(FLIGHT)).toBe(before);
    expect(await getPendingAction(db, alice("t1"), NOW + 10 * 60_000)).toMatchObject({
      data: { status: "expired" },
    });
  });

  test.each([
    ["price changed", { priceBasic: 123_400 }, "PRICE_CHANGED"],
    ["flight cancelled", { status: "cancelled" as const }, "FLIGHT_CANCELLED"],
  ])("writes nothing when the %s after preparing", async (_, change, expected) => {
    const before = await seats(FLIGHT);
    await prepare(alice("t1"), book());
    await db.update(flights).set(change).where(eq(flights.id, FLIGHT));

    expect(codeOf(await commitPendingAction(db, alice("t1"), NOW))).toBe(expected);

    expect(await allBookings()).toEqual([]);
    expect(await seats(FLIGHT)).toBe(before);
    expect(await receipts()).toBe(0);
    expect(await allPending()).toMatchObject([{ status: "pending" }]);
  });

  test("a delay that changes the refund needs a new approval", async () => {
    const code = await bookFor("alice");
    await prepare(alice("t1"), { kind: "cancel", bookingCode: code });
    await db.update(flights).set({ delayMin: 200 }).where(eq(flights.id, FLIGHT));

    expect(codeOf(await commitPendingAction(db, alice("t1"), NOW))).toBe("REFUND_CHANGED");

    expect(await bookingByCode(code)).toMatchObject({ status: "active", version: 1 });
  });

  test("a delay that leaves the refund as quoted does not block", async () => {
    const code = await bookFor("alice");
    await prepare(alice("t1"), { kind: "cancel", bookingCode: code });
    await db.update(flights).set({ delayMin: 30 }).where(eq(flights.id, FLIGHT));
    expect(codeOf(await commitPendingAction(db, alice("t1"), NOW))).toBe("ok");
  });

  test("a Flex ticket is sold and refunded at the Flex price", async () => {
    const { priceFlex } = await flight(FLIGHT);
    await prepare(alice("t1"), { ...book(), fareType: "flex" } as Action);
    const bought = await commitPendingAction(db, alice("t1"), NOW);
    if (!bought.ok) throw new Error(bought.code);
    const { bookingCode } = bought.data;
    expect(bought.data.amountDue).toBe(priceFlex);
    expect(await bookingByCode(bookingCode)).toMatchObject({ pricePaid: priceFlex });

    await prepare(alice("t2"), { kind: "cancel", bookingCode });
    expect(await commitPendingAction(db, alice("t2"), NOW)).toEqual({
      ok: true,
      data: { kind: "cancel", bookingCode, refund: priceFlex, amountDue: 0 },
    });
    expect((await allPending()).map((row) => row.amount)).toEqual([priceFlex, priceFlex]);
  });

  test("a change reports and stores the approved amount", async () => {
    const bookingCode = await bookFor("alice");
    const { priceBasic } = await flight(FLIGHT);
    await db
      .update(flights)
      .set({ priceBasic: priceBasic + 10_000 })
      .where(eq(flights.id, LATER));
    await prepare(alice("t1"), { kind: "change", bookingCode, newFlightId: LATER });

    expect(await commitPendingAction(db, alice("t1"), NOW)).toEqual({
      ok: true,
      data: { kind: "change", bookingCode, refund: 0, amountDue: 40_000 },
    });
    expect((await allPending()).find((row) => row.kind === "change")?.amount).toBe(40_000);
  });

  test("the cutoff counts from the delayed departure", async () => {
    const bookingCode = await bookFor("alice");
    // 07:00 becomes 08:00, so the window closes at 06:00.
    await db.update(flights).set({ delayMin: 60 }).where(eq(flights.id, FLIGHT));
    const cutoff = Date.parse("2027-01-11T06:00:00+03:00");
    const cancel: Action = { kind: "cancel", bookingCode };

    const late = await preparePendingAction(db, { ...alice("t1"), action: cancel }, cutoff + 1);
    expect(codeOf(late)).toBe("DEADLINE_PASSED");
    await prepare(alice("t2"), cancel, cutoff);
    expect(codeOf(await commitPendingAction(db, alice("t2"), cutoff))).toBe("ok");
  });

  test("a flight the airline cancelled is refunded in full, even after the cutoff", async () => {
    const code = await bookFor("alice");
    const { priceBasic } = await flight(FLIGHT);
    await db.update(flights).set({ status: "cancelled" }).where(eq(flights.id, FLIGHT));
    const late = Date.parse("2027-01-11T06:30:00+03:00");

    const view = await prepare(alice("t1"), { kind: "cancel", bookingCode: code }, late);
    expect(view).toMatchObject({
      refund: priceBasic,
      fee: 0,
      reason: "FLIGHT_CANCELLED_FULL_REFUND",
    });
    expect(codeOf(await commitPendingAction(db, alice("t1"), late))).toBe("ok");
    expect(await bookingByCode(code)).toMatchObject({ status: "cancelled" });
  });

  test("the cutoff is checked again", async () => {
    const code = await bookFor("alice");
    const almost = Date.parse("2027-01-11T04:55:00+03:00");
    await prepare(alice("t1"), { kind: "cancel", bookingCode: code }, almost);

    const result = await commitPendingAction(db, alice("t1"), almost + 6 * 60_000);

    expect(codeOf(result)).toBe("DEADLINE_PASSED");
    expect(await bookingByCode(code)).toMatchObject({ status: "active" });
  });

  test("a rejected action cannot be committed", async () => {
    await prepare(alice("t1"), book());
    expect(await rejectPendingAction(db, alice("t1"), NOW)).toMatchObject({
      data: { status: "rejected" },
    });

    expect(codeOf(await commitPendingAction(db, alice("t1"), NOW))).toBe("ACTION_REJECTED");

    expect(await allBookings()).toEqual([]);
    expect(await allPending()).toMatchObject([{ status: "rejected" }]);
  });

  test("a committed action cannot be rejected", async () => {
    await prepare(alice("t1"), book());
    await commitPendingAction(db, alice("t1"), NOW);
    expect(codeOf(await rejectPendingAction(db, alice("t1"), NOW))).toBe(
      "ACTION_ALREADY_COMMITTED",
    );
    expect(await allPending()).toMatchObject([{ status: "committed" }]);
  });

  test("retries when the booking code is taken", async () => {
    const taken = await bookFor("alice");
    await prepare(alice("t1"), book());
    const spy = vi.spyOn(crypto, "getRandomValues");
    // The first code repeats the existing one.
    const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    spy.mockImplementationOnce((array) => {
      (array as Uint8Array).set([...taken].map((c) => alphabet.indexOf(c)));
      return array;
    });

    const result = await commitPendingAction(db, alice("t1"), NOW);

    spy.mockRestore();
    expect(codeOf(result)).toBe("ok");
    const codes = (await allBookings()).map((b) => b.code);
    expect(new Set(codes).size).toBe(2);
    expect(await receipts()).toBe(2);
  });
});

/**
 * The checks before the batch are bypassed here by changing the database between them and the
 * batch, so these tests prove that the batch protects itself.
 */
describe("a change between the check and the batch", () => {
  async function commitAfter(change: () => Promise<unknown>, now = NOW) {
    const batch = db.$client.batch.bind(db.$client);
    const spy = vi.spyOn(db.$client, "batch").mockImplementationOnce(async (statements) => {
      await change();
      return batch(statements);
    });
    const result = await commitPendingAction(db, alice("t1"), now);
    expect(spy).toHaveBeenCalled();
    spy.mockRestore();
    return codeOf(result);
  }

  test.each([
    ["price", { priceBasic: 123_400 }, "PRICE_CHANGED"],
    ["last seat", { seatsLeft: 0 }, "NO_SEATS"],
    ["flight status", { status: "cancelled" as const }, "FLIGHT_CANCELLED"],
  ])("booking: %s", async (_, change, expected) => {
    await prepare(alice("t1"), book());
    const before = await seats(FLIGHT);

    expect(
      await commitAfter(() => db.update(flights).set(change).where(eq(flights.id, FLIGHT))),
    ).toBe(expected);

    expect(await allBookings()).toEqual([]);
    expect(await seats(FLIGHT)).toBe("seatsLeft" in change ? 0 : before);
    expect(await receipts()).toBe(0);
  });

  test("cancel: delay", async () => {
    const code = await bookFor("alice");
    await prepare(alice("t1"), { kind: "cancel", bookingCode: code });
    const before = await seats(FLIGHT);

    const result = await commitAfter(() =>
      db.update(flights).set({ delayMin: 200 }).where(eq(flights.id, FLIGHT)),
    );

    expect(result).toBe("REFUND_CHANGED");
    expect(await bookingByCode(code)).toMatchObject({ status: "active", version: 1 });
    expect(await seats(FLIGHT)).toBe(before);
    expect(await receipts()).toBe(1);
  });

  test("cancel: flight cancelled by the airline", async () => {
    const code = await bookFor("alice");
    await prepare(alice("t1"), { kind: "cancel", bookingCode: code });

    const result = await commitAfter(() =>
      db.update(flights).set({ status: "cancelled" }).where(eq(flights.id, FLIGHT)),
    );

    expect(result).toBe("REFUND_CHANGED");
    expect(await bookingByCode(code)).toMatchObject({ status: "active", version: 1 });
    expect(await receipts()).toBe(1);
  });

  test.each([
    ["price", { priceBasic: 123_400 }, "PRICE_CHANGED"],
    ["last seat", { seatsLeft: 0 }, "NO_SEATS"],
    ["status", { status: "cancelled" as const }, "FLIGHT_CANCELLED"],
  ])("change: new flight's %s", async (_, change, expected) => {
    const code = await bookFor("alice");
    await prepare(alice("t1"), { kind: "change", bookingCode: code, newFlightId: LATER });
    const before = await seats(FLIGHT);

    expect(
      await commitAfter(() => db.update(flights).set(change).where(eq(flights.id, LATER))),
    ).toBe(expected);

    expect(await bookingByCode(code)).toMatchObject({ flightId: FLIGHT, version: 1 });
    expect(await seats(FLIGHT)).toBe(before);
    expect(await receipts()).toBe(1);
  });

  test("change: the current flight's delay shrinks past the cutoff", async () => {
    const code = await bookFor("alice");
    await db.update(flights).set({ delayMin: 60 }).where(eq(flights.id, FLIGHT));
    const now = Date.parse("2027-01-11T05:30:00+03:00");
    await prepare(alice("t1"), { kind: "change", bookingCode: code, newFlightId: LATER }, now);

    const result = await commitAfter(
      () => db.update(flights).set({ delayMin: 0 }).where(eq(flights.id, FLIGHT)),
      now,
    );

    expect(result).toBe("DEADLINE_PASSED");
    expect(await bookingByCode(code)).toMatchObject({ flightId: FLIGHT, version: 1 });
  });

  test.each([
    ["delay drops below 180", { delayMin: 195 }, { delayMin: 0 }, "REFUND_CHANGED"],
    ["scheduled becomes delayed 180+", { delayMin: 0 }, { delayMin: 195 }, "REFUND_CHANGED"],
    [
      "scheduled becomes cancelled",
      { status: "scheduled" as const },
      { status: "cancelled" as const },
      "REFUND_CHANGED",
    ],
    [
      "cancelled becomes scheduled",
      { status: "cancelled" as const },
      { status: "scheduled" as const },
      "REFUND_CHANGED",
    ],
  ])("change: current flight %s between check and batch", async (_, initial, patch, expected) => {
    const code = await bookFor("alice");
    await db.update(flights).set(initial).where(eq(flights.id, FLIGHT));
    await prepare(alice("t1"), { kind: "change", bookingCode: code, newFlightId: LATER });
    const before = [await seats(FLIGHT), await seats(LATER)];

    const result = await commitAfter(() =>
      db.update(flights).set(patch).where(eq(flights.id, FLIGHT)),
    );

    expect(result).toBe(expected);
    expect(await bookingByCode(code)).toMatchObject({ flightId: FLIGHT, version: 1 });
    expect([await seats(FLIGHT), await seats(LATER)]).toEqual(before);
    expect(await receipts()).toBe(1);
  });

  test("a rejection that arrives first wins", async () => {
    await prepare(alice("t1"), book());
    expect(await commitAfter(() => rejectPendingAction(db, alice("t1"), NOW))).toBe(
      "ACTION_REJECTED",
    );
    expect(await allBookings()).toEqual([]);
    expect(await receipts()).toBe(0);
  });

  test("change: booking version", async () => {
    const code = await bookFor("alice");
    await prepare(alice("t1"), { kind: "change", bookingCode: code, newFlightId: LATER });
    const before = [await seats(FLIGHT), await seats(LATER)];

    const result = await commitAfter(() =>
      db.update(bookings).set({ version: 2 }).where(eq(bookings.code, code)),
    );

    expect(result).toBe("BOOKING_CHANGED");
    expect(await bookingByCode(code)).toMatchObject({ flightId: FLIGHT, version: 2 });
    expect([await seats(FLIGHT), await seats(LATER)]).toEqual(before);
    expect(await receipts()).toBe(1);
  });

  test("an unexpected database error is thrown", async () => {
    await prepare(alice("t1"), book());
    const spy = vi.spyOn(db.$client, "batch").mockRejectedValueOnce(new Error("D1_ERROR: boom"));
    await expect(commitPendingAction(db, alice("t1"), NOW)).rejects.toThrow("boom");
    spy.mockRestore();
    expect(await allBookings()).toEqual([]);
  });
});

describe("sample bookings", () => {
  test("show a delayed, a later and a past flight without taking seats", async () => {
    const before = (await db.select().from(flights)).map((f) => f.seatsLeft);

    const created = await createSampleBookings(db, "alice", NOW);

    expect(created.ok).toBe(true);
    const upcoming = await listBookings(db, { sessionId: "alice" }, NOW);
    expect(upcoming).toMatchObject({
      data: [
        { fareType: "basic", flight: { id: "YLK103-2027-01-11", status: "delayed" } },
        { fareType: "flex", flight: { id: "YLK104-2027-01-17" } },
      ],
    });
    const all = await listBookings(db, { sessionId: "alice", includePast: true }, NOW);
    expect(all.ok && all.data.map((b) => b.flight.status)).toEqual([
      "landed",
      "delayed",
      "scheduled",
    ]);
    expect((await allBookings()).every((b) => !b.holdsSeat)).toBe(true);
    expect((await db.select().from(flights)).map((f) => f.seatsLeft)).toEqual(before);
    expect(await listBookings(db, { sessionId: "bob", includePast: true }, NOW)).toEqual({
      ok: true,
      data: [],
    });
  });

  test("the delayed flight is refunded in full and cancelling frees no seat", async () => {
    await createSampleBookings(db, "alice", NOW);
    const sample = (await allBookings()).find((b) => b.flightId === "YLK103-2027-01-11");
    if (!sample) throw new Error("no sample booking");
    const before = await seats(sample.flightId);

    const view = await prepare(alice("t1"), { kind: "cancel", bookingCode: sample.code });
    expect(view).toMatchObject({
      refund: sample.pricePaid,
      fee: 0,
      reason: "DELAY_FULL_REFUND",
    });
    expect(codeOf(await commitPendingAction(db, alice("t1"), NOW))).toBe("ok");

    expect(await seats(sample.flightId)).toBe(before);
    expect(await bookingByCode(sample.code)).toMatchObject({ status: "cancelled" });
  });

  test("changing a sample booking takes a seat on the new flight only", async () => {
    await createSampleBookings(db, "alice", NOW);
    const sample = (await allBookings()).find((b) => b.flightId === "YLK103-2027-01-11");
    if (!sample) throw new Error("no sample booking");
    const before = [await seats(sample.flightId), await seats("YLK105-2027-01-11")];
    const view = await prepare(alice("t1"), {
      kind: "change",
      bookingCode: sample.code,
      newFlightId: "YLK105-2027-01-11",
    });
    expect(view).toMatchObject({ fee: 0, reason: "DELAY_FREE_CHANGE" });

    expect(codeOf(await commitPendingAction(db, alice("t1"), NOW))).toBe("ok");

    expect([await seats(sample.flightId), await seats("YLK105-2027-01-11")]).toEqual([
      before[0],
      (before[1] as number) - 1,
    ]);
    expect(await bookingByCode(sample.code)).toMatchObject({ holdsSeat: true });
  });

  test("deleting a session removes its bookings, pending actions and receipts", async () => {
    await bookFor("alice");
    await db.delete(sessions).where(eq(sessions.id, "alice"));
    expect(await allBookings()).toEqual([]);
    expect(await allPending()).toEqual([]);
    expect(await db.select({ n: count() }).from(actionReceipts).get()).toEqual({ n: 0 });
  });
});

test("a delayed flight counts as upcoming until it really leaves", async () => {
  await createSampleBookings(db, "alice", NOW);
  const upcoming = async (time: string) => {
    const result = await listBookings(db, { sessionId: "alice" }, Date.parse(time));
    return result.ok && result.data.map((b) => b.flight.id);
  };
  // Scheduled 12:30, expected 15:45.
  expect(await upcoming("2027-01-11T13:00:00+03:00")).toContain("YLK103-2027-01-11");
  expect(await upcoming("2027-01-11T15:46:00+03:00")).not.toContain("YLK103-2027-01-11");
});

test("sample bookings use the Istanbul date, not the UTC date", async () => {
  // Already 11 January, 00:10, in Istanbul.
  await createSampleBookings(db, "alice", Date.parse("2027-01-10T21:10:00Z"));
  expect((await allBookings()).map((b) => b.flightId)).toContain("YLK103-2027-01-12");
});
