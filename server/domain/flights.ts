import { and, asc, eq, gt, gte, inArray, lt } from "drizzle-orm";
import type { Db } from "../db/client.ts";
import { flightSchedules, flights } from "../db/schema.ts";
import { type AirportCode, HUB, resolveAirport } from "./airports.ts";
import { fail, ok, type Result } from "./result.ts";
import { SCHEDULES } from "./schedule.ts";
import { DAY_MS, isDate, istanbulDate, istanbulInstant, MINUTE_MS } from "./time.ts";

export const DAYS_AHEAD = 30;
const MAX_PASSENGERS = 9;

export type FlightStatus = "scheduled" | "delayed" | "departed" | "landed" | "cancelled";

export type FlightView = {
  id: string;
  flightNumber: string;
  origin: AirportCode;
  destination: AirportCode;
  departsAt: number;
  arrivesAt: number;
  estimatedDepartsAt: number;
  estimatedArrivesAt: number;
  delayMin: number;
  status: FlightStatus;
  priceBasic: number;
  priceFlex: number;
  seatsLeft: number;
};

export type FlightRow = {
  flight: typeof flights.$inferSelect;
  schedule: typeof flightSchedules.$inferSelect;
};

export function estimatedDeparture(flight: { departsAt: number; delayMin: number }): number {
  return flight.departsAt + flight.delayMin * MINUTE_MS;
}

export function toFlightView({ flight, schedule }: FlightRow, now: number): FlightView {
  const estimatedDepartsAt = estimatedDeparture(flight);
  const estimatedArrivesAt = flight.arrivesAt + flight.delayMin * MINUTE_MS;
  let status: FlightStatus = flight.delayMin > 0 ? "delayed" : "scheduled";
  if (flight.status === "cancelled") status = "cancelled";
  else if (now >= estimatedArrivesAt) status = "landed";
  else if (now >= estimatedDepartsAt) status = "departed";
  return {
    id: flight.id,
    flightNumber: flight.flightNumber,
    origin: schedule.origin as AirportCode,
    destination: schedule.destination as AirportCode,
    departsAt: flight.departsAt,
    arrivesAt: flight.arrivesAt,
    estimatedDepartsAt,
    estimatedArrivesAt,
    delayMin: flight.delayMin,
    status,
    priceBasic: flight.priceBasic,
    priceFlex: flight.priceFlex,
    seatsLeft: flight.seatsLeft,
  };
}

export function selectFlights(db: Db) {
  return db
    .select({ flight: flights, schedule: flightSchedules })
    .from(flights)
    .innerJoin(flightSchedules, eq(flights.flightNumber, flightSchedules.flightNumber));
}

export async function findFlight(db: Db, flightId: string): Promise<FlightRow | undefined> {
  return await selectFlights(db).where(eq(flights.id, flightId)).get();
}

/** Deterministic: the same flight on the same date always costs the same. Whole liras. */
function prices(basePrice: number, flightNumber: string, date: string) {
  const day = istanbulInstant(date, "12:00");
  const weekday = new Date(day).getUTCDay();
  const weekdayPercent =
    weekday === 5 || weekday === 0 ? 15 : weekday === 2 || weekday === 3 ? -10 : 0;
  const spreadPercent = ((Math.floor(day / DAY_MS) + Number(flightNumber.slice(4))) % 5) * 3;
  const basic = Math.round((basePrice * (100 + weekdayPercent + spreadPercent)) / 10_000) * 100;
  const flex = Math.round((basic * 13) / 1000) * 100;
  return { basic, flex };
}

/** Creates the missing flights from yesterday to DAYS_AHEAD days from now. */
export async function generateFlights(db: Db, now: number): Promise<{ created: number }> {
  const rows = [];
  // Yesterday is included so that a sample booking can show a past flight.
  for (let offset = -1; offset <= DAYS_AHEAD; offset++) {
    const date = istanbulDate(now + offset * DAY_MS);
    const weekday = new Date(istanbulInstant(date, "12:00")).getUTCDay() || 7;
    for (const s of SCHEDULES) {
      if (!s.weekdays.includes(String(weekday))) continue;
      const departsAt = istanbulInstant(date, s.departureTime);
      const price = prices(s.basePrice, s.flightNumber, date);
      rows.push([
        `${s.flightNumber.replace(" ", "")}-${date}`,
        s.flightNumber,
        departsAt,
        departsAt + s.durationMin * MINUTE_MS,
        s.demoDelayMin ?? 0,
        price.basic,
        price.flex,
        s.capacity,
      ]);
    }
  }

  // Each statement takes its rows as one JSON parameter: D1 allows only 100 bound parameters,
  // and the Free plan limits the number of queries per invocation.
  const schedules = SCHEDULES.map((s) => [
    s.flightNumber,
    s.origin,
    s.destination,
    s.departureTime,
    s.durationMin,
    s.weekdays,
    s.basePrice,
    s.capacity,
    s.demoDelayMin,
  ]);
  const d1 = db.$client;
  const results = await d1.batch([
    d1
      .prepare(
        `INSERT INTO flight_schedules (flight_number, origin, destination, departure_time,
           duration_min, weekdays, base_price, capacity, demo_delay_min)
         SELECT value->>0, value->>1, value->>2, value->>3, value->>4, value->>5, value->>6,
           value->>7, value->>8
         FROM json_each(?) WHERE true
         ON CONFLICT (flight_number) DO UPDATE SET origin = excluded.origin,
           destination = excluded.destination, departure_time = excluded.departure_time,
           duration_min = excluded.duration_min, weekdays = excluded.weekdays,
           base_price = excluded.base_price, capacity = excluded.capacity,
           demo_delay_min = excluded.demo_delay_min`,
      )
      .bind(JSON.stringify(schedules)),
    d1
      .prepare(
        `INSERT INTO flights (id, flight_number, departs_at, arrives_at, status, delay_min,
           price_basic, price_flex, seats_left)
         SELECT value->>0, value->>1, value->>2, value->>3, 'scheduled', value->>4, value->>5,
           value->>6, value->>7
         FROM json_each(?) WHERE true
         ON CONFLICT DO NOTHING`,
      )
      .bind(JSON.stringify(rows)),
  ]);
  return { created: results[1]?.meta.changes ?? 0 };
}

export async function searchFlights(
  db: Db,
  input: { origin: string; destination: string; date: string; passengers?: number },
  now: number,
): Promise<Result<FlightView[]>> {
  const origin = resolveAirport(input.origin);
  const destination = resolveAirport(input.destination);
  if (!origin || !destination) {
    const unknown = origin ? input.destination : input.origin;
    return fail("UNKNOWN_AIRPORT", `We do not fly to or from "${unknown}".`);
  }
  if (origin.code === destination.code || (origin.code !== HUB && destination.code !== HUB)) {
    return fail("NO_ROUTE", `Only direct flights from or to ${HUB} exist.`);
  }
  const passengers = input.passengers ?? 1;
  if (!isDate(input.date)) return fail("INVALID_INPUT", "Date must be YYYY-MM-DD.");
  if (!Number.isInteger(passengers) || passengers < 1 || passengers > MAX_PASSENGERS) {
    return fail("INVALID_INPUT", `Passengers must be between 1 and ${MAX_PASSENGERS}.`);
  }
  // An empty list would read as "no flights that day", which is wrong for a mistaken year.
  const [first, last] = [istanbulDate(now), istanbulDate(now + DAYS_AHEAD * DAY_MS)];
  if (input.date < first || input.date > last) {
    return fail("INVALID_INPUT", `Tickets are on sale for ${first} to ${last}.`, {
      nextStep: "Check the year of the date and search again, or tell the user the range.",
    });
  }

  const dayStart = istanbulInstant(input.date);
  const rows = await selectFlights(db)
    .where(
      and(
        eq(flightSchedules.origin, origin.code),
        eq(flightSchedules.destination, destination.code),
        gte(flights.departsAt, dayStart),
        lt(flights.departsAt, dayStart + DAY_MS),
        onSale(now, passengers),
      ),
    )
    .orderBy(asc(flights.departsAt));
  return ok(rows.map((row) => toFlightView(row, now)));
}

const onSale = (now: number, passengers: number) =>
  and(
    gt(flights.departsAt, now),
    eq(flights.status, "scheduled"),
    gte(flights.seatsLeft, passengers),
  );

/** Those of the flights that can still be bought, earliest first. */
export async function findFlightsOnSale(db: Db, ids: string[], now: number): Promise<FlightView[]> {
  const rows = await selectFlights(db)
    .where(and(inArray(flights.id, ids), onSale(now, 1)))
    .orderBy(asc(flights.departsAt));
  return rows.map((row) => toFlightView(row, now));
}

/** Every flight that leaves or reaches the hub on a date, sold out and cancelled ones included. */
export async function listDay(
  db: Db,
  input: { date: string; direction: "departures" | "arrivals" },
  now: number,
): Promise<FlightView[]> {
  const dayStart = istanbulInstant(input.date);
  const [end, time] =
    input.direction === "departures"
      ? [flightSchedules.origin, flights.departsAt]
      : [flightSchedules.destination, flights.arrivesAt];
  const rows = await selectFlights(db)
    .where(and(eq(end, HUB), gte(time, dayStart), lt(time, dayStart + DAY_MS)))
    .orderBy(asc(time));
  return rows.map((row) => toFlightView(row, now));
}

/** Accepts "YLK101", "ylk 101" and "YLK-101"; returns the stored form "YLK 101". */
export function parseFlightNumber(text: string): string | undefined {
  const match = /^YLK(\d{3})$/.exec(text.replace(/[\s-]/g, "").toUpperCase());
  return match ? `YLK ${match[1]}` : undefined;
}

/** `date` is the scheduled departure date in Istanbul. */
export async function getFlightStatus(
  db: Db,
  input: { flightNumber: string; date: string },
  now: number,
): Promise<Result<FlightView>> {
  const flightNumber = parseFlightNumber(input.flightNumber);
  if (!flightNumber) return fail("INVALID_INPUT", "Flight numbers look like YLK 101.");
  if (!isDate(input.date)) return fail("INVALID_INPUT", "Date must be YYYY-MM-DD.");
  const dayStart = istanbulInstant(input.date);
  const row = await selectFlights(db)
    .where(
      and(
        eq(flights.flightNumber, flightNumber),
        gte(flights.departsAt, dayStart),
        lt(flights.departsAt, dayStart + DAY_MS),
      ),
    )
    .get();
  if (!row) return fail("FLIGHT_NOT_FOUND", `No flight ${flightNumber} on ${input.date}.`);
  return ok(toFlightView(row, now));
}
