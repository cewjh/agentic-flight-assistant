import { and, asc, eq, gte, lt } from "drizzle-orm";
import type { Db } from "../db/client.ts";
import { bookings, flightSchedules, flights } from "../db/schema.ts";
import {
  estimatedDeparture,
  type FlightRow,
  type FlightView,
  selectFlights,
  toFlightView,
} from "./flights.ts";
import { isChangeWindowOpen } from "./policy.ts";
import { calculateRefund, type FareType } from "./refund.ts";
import { fail, ok, type Result } from "./result.ts";
import { DEMO_DELAYED_FLIGHT } from "./schedule.ts";
import { DAY_MS, istanbulDate, istanbulInstant } from "./time.ts";

export type BookingView = {
  code: string;
  passengerName: string;
  fareType: FareType;
  pricePaid: number;
  status: "active" | "cancelled";
  /** Absent for a cancelled booking and when it is too late to cancel. */
  refundIfCancelled?: number;
  flight: FlightView;
};

/** No 0/O or 1/I. 32 characters, so a random byte maps onto them without bias. */
const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
export const CODE_ATTEMPTS = 5;

export function newBookingCode(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(6));
  return Array.from(bytes, (byte) => CODE_ALPHABET[byte % CODE_ALPHABET.length]).join("");
}

export function normalizeBookingCode(text: string): string {
  return text.replace(/\s/g, "").toUpperCase();
}

/** True for a UNIQUE violation on `bookings.code`, also when Drizzle wraps the D1 error. */
export function isCodeCollision(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  return (
    error.message.includes("UNIQUE constraint failed: bookings.code") ||
    isCodeCollision(error.cause)
  );
}

/** What cancelling pays back, or undefined when it is too late to cancel. */
export function refundIfCancelled(
  booking: Pick<typeof bookings.$inferSelect, "pricePaid" | "fareType">,
  flight: FlightRow["flight"],
  now: number,
) {
  // A flight the airline cancelled can be refunded at any time.
  const flightCancelled = flight.status === "cancelled";
  if (!flightCancelled && !isChangeWindowOpen(estimatedDeparture(flight), now)) return undefined;
  const { pricePaid, fareType } = booking;
  return calculateRefund({ pricePaid, fareType, delayMin: flight.delayMin, flightCancelled });
}

/** Past means the flight has already left. Sorted by departure. */
export async function listBookings(
  db: Db,
  input: { sessionId: string; includePast?: boolean },
  now: number,
): Promise<Result<BookingView[]>> {
  const rows = await db
    .select({ booking: bookings, flight: flights, schedule: flightSchedules })
    .from(bookings)
    .innerJoin(flights, eq(bookings.flightId, flights.id))
    .innerJoin(flightSchedules, eq(flights.flightNumber, flightSchedules.flightNumber))
    .where(eq(bookings.sessionId, input.sessionId))
    .orderBy(asc(flights.departsAt));
  return ok(
    rows
      .filter((row) => input.includePast || estimatedDeparture(row.flight) > now)
      .map((row) => ({
        code: row.booking.code,
        passengerName: row.booking.passengerName,
        fareType: row.booking.fareType,
        pricePaid: row.booking.pricePaid,
        status: row.booking.status,
        refundIfCancelled:
          row.booking.status === "active"
            ? refundIfCancelled(row.booking, row.flight, now)?.refund
            : undefined,
        flight: toFlightView(row, now),
      })),
  );
}

/**
 * The three bookings a new session starts with. They hold no seat. Needs generated flights.
 * Not idempotent: call it once, when the session is created.
 */
export async function createSampleBookings(
  db: Db,
  sessionId: string,
  now: number,
): Promise<Result<{ codes: string[] }>> {
  const today = istanbulInstant(istanbulDate(now), "12:00");
  const wanted: { flightNumber: string; dayOffset: number; fareType: FareType }[] = [
    { flightNumber: DEMO_DELAYED_FLIGHT, dayOffset: 1, fareType: "basic" },
    { flightNumber: "YLK 104", dayOffset: 7, fareType: "flex" },
    { flightNumber: "YLK 201", dayOffset: -1, fareType: "basic" },
  ];

  const found = [];
  for (const sample of wanted) {
    const date = istanbulDate(today + sample.dayOffset * DAY_MS);
    const dayStart = istanbulInstant(date);
    const row = await selectFlights(db)
      .where(
        and(
          eq(flights.flightNumber, sample.flightNumber),
          gte(flights.departsAt, dayStart),
          lt(flights.departsAt, dayStart + DAY_MS),
        ),
      )
      .get();
    if (!row) {
      return fail(
        "FLIGHT_NOT_FOUND",
        `Flight ${sample.flightNumber} on ${date} is not generated.`,
        {
          retryable: true,
        },
      );
    }
    found.push({ ...sample, flight: row.flight });
  }

  for (let attempt = 1; ; attempt++) {
    const values = found.map(({ flight, fareType }) => ({
      id: crypto.randomUUID(),
      code: newBookingCode(),
      sessionId,
      flightId: flight.id,
      passengerName: "Demo Yolcu",
      fareType,
      pricePaid: fareType === "flex" ? flight.priceFlex : flight.priceBasic,
      status: "active" as const,
      holdsSeat: false,
      version: 1,
    }));
    try {
      await db.insert(bookings).values(values);
      return ok({ codes: values.map((v) => v.code) });
    } catch (error) {
      if (attempt >= CODE_ATTEMPTS || !isCodeCollision(error)) throw error;
    }
  }
}

export async function findOwnBooking(db: Db, sessionId: string, code: string) {
  return await db
    .select()
    .from(bookings)
    .where(and(eq(bookings.sessionId, sessionId), eq(bookings.code, normalizeBookingCode(code))))
    .get();
}
