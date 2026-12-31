// Every write by the chat goes through a pending action: prepare, user approval, commit.
import { and, eq } from "drizzle-orm";
import type { Db } from "../db/client.ts";
import { bookings, pendingActions } from "../db/schema.ts";
import {
  CODE_ATTEMPTS,
  findOwnBooking,
  isCodeCollision,
  newBookingCode,
  refundIfCancelled,
} from "./bookings.ts";
import {
  estimatedDeparture,
  type FlightRow,
  type FlightView,
  findFlight,
  toFlightView,
} from "./flights.ts";
import { isChangeWindowOpen, POLICY } from "./policy.ts";
import { type ChangeReason, calculateChange, type FareType, type RefundReason } from "./refund.ts";
import { fail, ok, type Result } from "./result.ts";
import { MINUTE_MS } from "./time.ts";

export type Action =
  | { kind: "book"; flightId: string; fareType: FareType; passengerName: string }
  | { kind: "cancel"; bookingCode: string }
  | { kind: "change"; bookingCode: string; newFlightId: string };

/** What the user approves, computed from the database and stored with the pending row. */
type Quote = {
  /** The flight to book, the cancelled booking's flight, or the flight being left. */
  flightId: string;
  newFlightId?: string;
  bookingId?: string;
  bookingCode?: string;
  bookingVersion?: number;
  fareType: FareType;
  passengerName: string;
  /** Ticket price: of the new seat, or what was paid for the cancelled one. */
  price: number;
  fee: number;
  refund: number;
  amountDue: number;
  newPricePaid?: number;
  /** State of the current flight when a refund or change fee was computed. */
  delayMin?: number;
  flightStatus?: FlightRow["flight"]["status"];
  reason?: RefundReason | ChangeReason;
};

type StoredArgs = { action: Action; quote: Quote };
type PendingRow = typeof pendingActions.$inferSelect;

export type PendingActionView = {
  toolCallId: string;
  kind: Action["kind"];
  status: "pending" | "committed" | "rejected" | "expired";
  expiresAt: number;
  passengerName: string;
  fareType: FareType;
  /** Absent for a booking that is not committed yet. */
  bookingCode?: string;
  price: number;
  fee: number;
  refund: number;
  amountDue: number;
  reason?: RefundReason | ChangeReason;
  flight: FlightView;
  newFlight?: FlightView;
};

export type CommitResult = {
  kind: Action["kind"];
  bookingCode: string;
  refund: number;
  amountDue: number;
};

type Key = { sessionId: string; toolCallId: string };

const fare = (row: FlightRow, fareType: FareType) =>
  fareType === "flex" ? row.flight.priceFlex : row.flight.priceBasic;

/** The flight, if a seat on it can be sold. */
function sellableFlight(row: FlightRow | undefined, now: number): Result<FlightRow> {
  const nextStep = "Search flights again and offer another one.";
  if (!row) return fail("FLIGHT_NOT_FOUND", "That flight does not exist.", { nextStep });
  if (row.flight.status === "cancelled") {
    return fail("FLIGHT_CANCELLED", "That flight is cancelled.", { nextStep });
  }
  if (row.flight.departsAt <= now) {
    // Sales close at the scheduled time, so a delayed flight may still be on the ground.
    return fail("SALES_CLOSED", "Ticket sales for that flight are closed.", { nextStep });
  }
  if (row.flight.seatsLeft < 1) return fail("NO_SEATS", "That flight is full.", { nextStep });
  return ok(row);
}

/** Checks ownership and eligibility and computes the amounts. Reads only. */
async function quoteAction(
  db: Db,
  sessionId: string,
  action: Action,
  now: number,
): Promise<Result<Quote>> {
  if (action.kind === "book") {
    const passengerName = action.passengerName.trim();
    if (!passengerName || passengerName.length > 80) {
      return fail("INVALID_INPUT", "A passenger name of up to 80 characters is required.");
    }
    if (action.fareType !== "basic" && action.fareType !== "flex") {
      return fail("INVALID_INPUT", "Fare type is basic or flex.");
    }
    const found = sellableFlight(await findFlight(db, action.flightId), now);
    if (!found.ok) return found;
    const row = found.data;
    const price = fare(row, action.fareType);
    return ok({
      flightId: row.flight.id,
      fareType: action.fareType,
      passengerName,
      price,
      fee: 0,
      refund: 0,
      amountDue: price,
    });
  }

  const booking = await findOwnBooking(db, sessionId, action.bookingCode);
  if (!booking) {
    return fail("BOOKING_NOT_FOUND", "No booking with that code.", {
      nextStep: "List the user's bookings.",
    });
  }
  if (booking.status !== "active") {
    return fail("BOOKING_CANCELLED", "That booking is already cancelled.");
  }
  const current = await findFlight(db, booking.flightId);
  if (!current) throw new Error(`Booking ${booking.id} points to a missing flight.`);
  const deadlinePassed = () =>
    fail(
      "DEADLINE_PASSED",
      `Changes and cancellations close ${POLICY.changeCutoffMs / MINUTE_MS} minutes before departure.`,
    );
  const base = {
    flightId: current.flight.id,
    bookingId: booking.id,
    bookingCode: booking.code,
    bookingVersion: booking.version,
    fareType: booking.fareType,
    passengerName: booking.passengerName,
  };

  if (action.kind === "cancel") {
    const { delayMin, status: flightStatus } = current.flight;
    const cancellation = refundIfCancelled(booking, current.flight, now);
    if (!cancellation) return deadlinePassed();
    const { refund, fee, reason } = cancellation;
    return ok({
      ...base,
      price: booking.pricePaid,
      fee,
      refund,
      amountDue: 0,
      delayMin,
      flightStatus,
      reason,
    });
  }

  const { delayMin, status: flightStatus } = current.flight;
  const flightCancelled = flightStatus === "cancelled";
  if (!flightCancelled && !isChangeWindowOpen(estimatedDeparture(current.flight), now)) {
    return deadlinePassed();
  }
  if (action.newFlightId === booking.flightId) {
    return fail("SAME_FLIGHT", "The booking is already on that flight.");
  }
  const found = sellableFlight(await findFlight(db, action.newFlightId), now);
  if (!found.ok) return found;
  const next = found.data;
  if (
    next.schedule.origin !== current.schedule.origin ||
    next.schedule.destination !== current.schedule.destination
  ) {
    return fail("ROUTE_MISMATCH", "A change must keep the same origin and destination.");
  }
  const price = fare(next, booking.fareType);
  const change = calculateChange({
    pricePaid: booking.pricePaid,
    fareType: booking.fareType,
    newPrice: price,
    delayMin,
    flightCancelled,
  });
  return ok({
    ...base,
    newFlightId: next.flight.id,
    price,
    fee: change.fee,
    refund: 0,
    amountDue: change.amountDue,
    newPricePaid: change.newPricePaid,
    delayMin,
    flightStatus,
    reason: change.reason,
  });
}

async function findRow(db: Db, toolCallId: string): Promise<PendingRow | undefined> {
  return await db
    .select()
    .from(pendingActions)
    .where(eq(pendingActions.toolCallId, toolCallId))
    .get();
}

/** Another session's row is reported exactly like a missing one. */
async function findOwnRow(db: Db, { sessionId, toolCallId }: Key): Promise<PendingRow | undefined> {
  const row = await findRow(db, toolCallId);
  return row?.sessionId === sessionId ? row : undefined;
}

const notFound = () => fail("ACTION_NOT_FOUND", "There is no action waiting for approval.");

async function toView(db: Db, row: PendingRow, now: number): Promise<PendingActionView> {
  const { quote } = JSON.parse(row.argsJson) as StoredArgs;
  const load = async (id: string) => {
    const found = await findFlight(db, id);
    if (!found) throw new Error(`Pending action ${row.id} points to a missing flight.`);
    return toFlightView(found, now);
  };
  // For a new booking the code exists only after the commit.
  let { bookingCode } = quote;
  if (!bookingCode && row.bookingId) {
    const booking = await db.select().from(bookings).where(eq(bookings.id, row.bookingId)).get();
    bookingCode = booking?.code;
  }
  return {
    toolCallId: row.toolCallId,
    kind: row.kind,
    status: row.status === "pending" && row.expiresAt <= now ? "expired" : row.status,
    expiresAt: row.expiresAt,
    passengerName: quote.passengerName,
    fareType: quote.fareType,
    bookingCode,
    price: quote.price,
    fee: quote.fee,
    refund: quote.refund,
    amountDue: quote.amountDue,
    reason: quote.reason,
    flight: await load(quote.flightId),
    newFlight: quote.newFlightId ? await load(quote.newFlightId) : undefined,
  };
}

function existingView(db: Db, row: PendingRow, sessionId: string, now: number) {
  if (row.sessionId !== sessionId) {
    return fail("ACTION_CONFLICT", "This tool call cannot be used. Call the tool again.", {
      retryable: true,
    });
  }
  return toView(db, row, now).then(ok);
}

/**
 * Idempotent per tool call: the SDK calls it again after the user approves.
 *
 * A pending row is all that commitPendingAction() needs, so the caller may skip the approval only
 * for a returned failure. If this throws, a row may already exist: deny the call, never run it.
 */
export async function preparePendingAction(
  db: Db,
  input: Key & { action: Action },
  now: number,
): Promise<Result<PendingActionView>> {
  const { sessionId, toolCallId, action } = input;
  const existing = await findRow(db, toolCallId);
  if (existing) return existingView(db, existing, sessionId, now);

  const quoted = await quoteAction(db, sessionId, action, now);
  if (!quoted.ok) return quoted;
  const quote = quoted.data;
  const amounts = { book: quote.amountDue, cancel: quote.refund, change: quote.amountDue };

  await db
    .insert(pendingActions)
    .values({
      id: crypto.randomUUID(),
      toolCallId,
      sessionId,
      kind: action.kind,
      argsJson: JSON.stringify({ action, quote } satisfies StoredArgs),
      bookingId: quote.bookingId,
      bookingVersion: quote.bookingVersion,
      flightId: quote.newFlightId ?? quote.flightId,
      amount: amounts[action.kind],
      status: "pending",
      expiresAt: now + POLICY.approvalTtlMs,
    })
    .onConflictDoNothing({ target: pendingActions.toolCallId });

  // Read back: a parallel call may have inserted first.
  const row = await findRow(db, toolCallId);
  if (!row) throw new Error("Pending action was not stored.");
  return existingView(db, row, sessionId, now);
}

export async function getPendingAction(
  db: Db,
  key: Key,
  now: number,
): Promise<Result<PendingActionView>> {
  const row = await findOwnRow(db, key);
  return row ? ok(await toView(db, row, now)) : notFound();
}

export async function rejectPendingAction(
  db: Db,
  key: Key,
  now: number,
): Promise<Result<PendingActionView>> {
  const row = await findOwnRow(db, key);
  if (!row) return notFound();
  // The status condition keeps a parallel commit from being overwritten.
  await db
    .update(pendingActions)
    .set({ status: "rejected" })
    .where(and(eq(pendingActions.id, row.id), eq(pendingActions.status, "pending")));
  const after = await findOwnRow(db, key);
  if (!after) return notFound();
  if (after.status === "committed") return alreadyCommitted();
  return ok(await toView(db, after, now));
}

/** Closes every action the session left unanswered, once the user has moved on. */
export async function rejectOpenActions(db: Db, sessionId: string): Promise<void> {
  await db
    .update(pendingActions)
    .set({ status: "rejected" })
    .where(and(eq(pendingActions.sessionId, sessionId), eq(pendingActions.status, "pending")));
}

const alreadyCommitted = () =>
  fail("ACTION_ALREADY_COMMITTED", "This action was already carried out.", {
    nextStep: "List the user's bookings to see the result.",
  });

/** Everything that must still be true for the stored row to be written. Reads only. */
async function recheck(
  db: Db,
  key: Key,
  now: number,
): Promise<Result<{ row: PendingRow; quote: Quote }>> {
  const row = await findOwnRow(db, key);
  if (!row) return notFound();
  if (row.status === "committed") return alreadyCommitted();
  if (row.status === "rejected") return fail("ACTION_REJECTED", "The user declined this action.");
  if (row.expiresAt <= now) {
    return fail("ACTION_EXPIRED", "The approval window has expired.", {
      nextStep: "Call the tool again to ask for a new approval.",
    });
  }

  const stored = JSON.parse(row.argsJson) as StoredArgs;
  const quoted = await quoteAction(db, key.sessionId, stored.action, now);
  if (!quoted.ok) return quoted;
  const before = stored.quote;
  const quote = quoted.data;
  const nextStep = "Tell the user what changed, then call the tool again.";
  if (quote.bookingVersion !== before.bookingVersion) {
    return fail("BOOKING_CHANGED", "The booking changed after approval was asked.", { nextStep });
  }
  if (row.kind !== "cancel" && quote.price !== before.price) {
    return fail("PRICE_CHANGED", "The price changed after approval was asked.", { nextStep });
  }
  if (quote.refund !== before.refund || quote.fee !== before.fee) {
    const message =
      row.kind === "change"
        ? "The change fee changed after approval was asked."
        : "The refund changed after approval was asked.";
    return fail("REFUND_CHANGED", message, { nextStep });
  }
  return ok({ row, quote });
}

/**
 * Writes everything in one D1 batch, which is one transaction. The checks made before the batch
 * can be stale, so its first statement inserts a receipt only if they all still hold, and every
 * other statement runs only if that receipt exists while the row is still pending. The last
 * statement ends the pending state, so a later batch cannot pass the guard with an old receipt.
 */
function commitStatements(
  d1: D1Database,
  row: PendingRow,
  quote: Quote,
  bookingCode: string,
  now: number,
): D1PreparedStatement[] {
  const bookingId = quote.bookingId ?? crypto.randomUUID();
  const sql = (query: string, ...params: (string | number | null)[]) =>
    d1.prepare(query).bind(...params);
  const guard = `EXISTS (SELECT 1 FROM action_receipts r
    JOIN pending_actions p ON p.id = r.pending_action_id
    WHERE p.id = ? AND p.status = 'pending')`;

  const receipt = (version: number, conditions: string, ...params: (string | number)[]) =>
    sql(
      `INSERT INTO action_receipts (pending_action_id, booking_id, booking_version, created_at)
       SELECT ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM pending_actions
         WHERE id = ? AND session_id = ? AND status = 'pending' AND expires_at > ?)
       AND ${conditions}`,
      row.id,
      bookingId,
      version,
      now,
      row.id,
      row.sessionId,
      now,
      ...params,
    );
  const finish = sql(
    `UPDATE pending_actions SET status = 'committed', booking_id = ? WHERE id = ? AND ${guard}`,
    bookingId,
    row.id,
    row.id,
  );
  const moveSeat = (flightId: string, seats: 1 | -1) =>
    sql(
      `UPDATE flights SET seats_left = seats_left + ? WHERE id = ? AND ${guard}`,
      seats,
      flightId,
      row.id,
    );
  // Must run before the booking is updated, while holds_seat still has its old value.
  const releaseSeat = () =>
    sql(
      `UPDATE flights SET seats_left = seats_left + 1
       WHERE id = (SELECT flight_id FROM bookings WHERE id = ? AND holds_seat = 1) AND ${guard}`,
      bookingId,
      row.id,
    );

  // A flight that can be sold at the quoted price.
  const priceColumn = quote.fareType === "flex" ? "price_flex" : "price_basic";
  const sellable = `EXISTS (SELECT 1 FROM flights WHERE id = ? AND status = 'scheduled'
    AND departs_at > ? AND seats_left >= 1 AND ${priceColumn} = ?)`;

  if (row.kind === "book") {
    return [
      // A receipt names the booking version it acted on: 0 for a booking that did not exist.
      receipt(0, sellable, quote.flightId, now, quote.price),
      sql(
        `INSERT INTO bookings (id, code, session_id, flight_id, passenger_name, fare_type,
           price_paid, status, holds_seat, version)
         SELECT ?, ?, ?, ?, ?, ?, ?, 'active', 1, 1 WHERE ${guard}`,
        bookingId,
        bookingCode,
        row.sessionId,
        quote.flightId,
        quote.passengerName,
        quote.fareType,
        quote.price,
        row.id,
      ),
      moveSeat(quote.flightId, -1),
      finish,
    ];
  }

  const version = quote.bookingVersion as number;
  // The booking is untouched and its current flight is still outside the cutoff.
  const noCutoff = quote.flightStatus === "cancelled" ? "f.status = 'cancelled' OR" : "";
  const unchanged = `EXISTS (SELECT 1 FROM bookings b JOIN flights f ON f.id = b.flight_id
    WHERE b.id = ? AND b.session_id = ? AND b.status = 'active' AND b.version = ?
    AND (${noCutoff} f.departs_at + f.delay_min * ${MINUTE_MS} >= ?))`;
  const unchangedParams = [bookingId, row.sessionId, version, now + POLICY.changeCutoffMs];

  // The refund or change fee was computed from this flight state.
  const sameFlight = `EXISTS (SELECT 1 FROM flights
    WHERE id = ? AND status = ? AND delay_min = ?)`;
  const sameFlightParams = [quote.flightId, quote.flightStatus as string, quote.delayMin as number];

  if (row.kind === "cancel") {
    return [
      receipt(version, `${unchanged} AND ${sameFlight}`, ...unchangedParams, ...sameFlightParams),
      releaseSeat(),
      sql(
        `UPDATE bookings SET status = 'cancelled', holds_seat = 0, version = version + 1
         WHERE id = ? AND ${guard}`,
        bookingId,
        row.id,
      ),
      finish,
    ];
  }

  const newFlightId = quote.newFlightId as string;
  return [
    receipt(
      version,
      `${unchanged} AND ${sameFlight} AND ${sellable}`,
      ...unchangedParams,
      ...sameFlightParams,
      newFlightId,
      now,
      quote.price,
    ),
    releaseSeat(),
    moveSeat(newFlightId, -1),
    sql(
      `UPDATE bookings SET flight_id = ?, price_paid = ?, holds_seat = 1, version = version + 1
       WHERE id = ? AND ${guard}`,
      newFlightId,
      quote.newPricePaid as number,
      bookingId,
      row.id,
    ),
    finish,
  ];
}

const isConstraintViolation = (error: unknown) =>
  error instanceof Error && /(UNIQUE|CHECK) constraint failed/.test(error.message);

export async function commitPendingAction(
  db: Db,
  key: Key,
  now: number,
): Promise<Result<CommitResult>> {
  for (let attempt = 1; attempt <= CODE_ATTEMPTS; attempt++) {
    const checked = await recheck(db, key, now);
    if (!checked.ok) return checked;
    const { row, quote } = checked.data;
    const bookingCode = quote.bookingCode ?? newBookingCode();
    const d1 = db.$client;
    try {
      const [receipt] = await d1.batch(commitStatements(d1, row, quote, bookingCode, now));
      if (receipt?.meta.changes) {
        return ok({
          kind: row.kind,
          bookingCode,
          refund: quote.refund,
          amountDue: quote.amountDue,
        });
      }
    } catch (error) {
      if (isCodeCollision(error)) continue;
      if (!isConstraintViolation(error)) throw error;
    }
    // Something changed between the check and the batch. Report what.
    const again = await recheck(db, key, now);
    if (!again.ok) return again;
    break;
  }
  return fail("ACTION_CONFLICT", "The action could not be completed. Nothing was changed.", {
    retryable: true,
  });
}
