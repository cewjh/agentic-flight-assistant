import { count, eq } from "drizzle-orm";
import { beforeEach, describe, expect, test } from "vitest";
import { flightSchedules, flights } from "../../server/db/schema.ts";
import {
  findFlightsOnSale,
  generateFlights,
  getFlightStatus,
  listDay,
  searchFlights,
} from "../../server/domain/flights.ts";
import { SCHEDULES } from "../../server/domain/schedule.ts";
import { DAY_MS } from "../../server/domain/time.ts";
import { db, freshDatabase, NOW } from "./setup.ts";

beforeEach(freshDatabase);

const rows = async () => (await db.select({ n: count() }).from(flights).get())?.n;

function data<T>(result: { ok: true; data: T } | { ok: false; code: string }): T {
  if (!result.ok) throw new Error(result.code);
  return result.data;
}

describe("generateFlights", () => {
  test("is idempotent and keeps sold seats", async () => {
    const before = await rows();
    await db.update(flights).set({ seatsLeft: 3 }).where(eq(flights.id, "YLK101-2027-01-11"));

    expect(await generateFlights(db, NOW)).toEqual({ created: 0 });

    expect(await rows()).toBe(before);
    const kept = await db.select().from(flights).where(eq(flights.id, "YLK101-2027-01-11")).get();
    expect(kept?.seatsLeft).toBe(3);
    expect(await db.$count(flightSchedules)).toBe(SCHEDULES.length);
  });

  test("covers yesterday to 30 days ahead and adds one day each day", async () => {
    const dates = (await db.select().from(flights).where(eq(flights.flightNumber, "YLK 101")))
      .map((f) => f.id.slice(-10))
      .sort();
    expect(dates).toHaveLength(32);
    expect([dates[0], dates.at(-1)]).toEqual(["2027-01-09", "2027-02-09"]);

    const { created } = await generateFlights(db, NOW + DAY_MS);
    expect(created).toBeGreaterThan(0);
    expect(created).toBeLessThanOrEqual(SCHEDULES.length);
  });

  test("uses the Istanbul date, not the UTC date", async () => {
    await db.delete(flights);
    // Already 11 January, 00:10, in Istanbul. This is when the cron runs.
    await generateFlights(db, Date.parse("2027-01-10T21:10:00Z"));
    const dates = (await db.select().from(flights)).map((f) => f.id.slice(-10)).sort();
    expect([dates[0], dates.at(-1)]).toEqual(["2027-01-10", "2027-02-10"]);
  });

  test("prices do not depend on the day they are generated", async () => {
    const first = await db.select().from(flights).orderBy(flights.id);
    await db.delete(flights);
    await generateFlights(db, NOW + DAY_MS);
    const second = new Map((await db.select().from(flights)).map((f) => [f.id, f]));
    const shared = first.filter((f) => second.has(f.id));
    expect(shared.length).toBeGreaterThan(500);
    expect(shared.map((f) => second.get(f.id))).toEqual(shared);
    expect(new Set(first.map((f) => f.priceBasic)).size).toBeGreaterThan(10);
    expect(first.every((f) => f.priceBasic % 100 === 0 && f.priceFlex > f.priceBasic)).toBe(true);
  });
});

test("only flights that can still be bought are compared", async () => {
  const found = await searchFlights(
    db,
    { origin: "AKK", destination: "IST", date: "2027-01-12" },
    NOW,
  );
  const [first, second, third] = found.ok ? found.data.map((flight) => flight.id) : [];
  if (!first || !second || !third) throw new Error("three flights expected");
  await db.update(flights).set({ status: "cancelled" }).where(eq(flights.id, first));
  await db.update(flights).set({ seatsLeft: 0 }).where(eq(flights.id, second));
  const onSale = await findFlightsOnSale(db, [first, second, third], NOW);
  expect(onSale.map((flight) => flight.id)).toEqual([third]);
});

describe("searchFlights", () => {
  const search = (date: string, passengers?: number) =>
    searchFlights(db, { origin: "akkıyı", destination: "İstanbul", date, passengers }, NOW);

  test("returns only future flights in departure order", async () => {
    // 07:00 has left at noon.
    expect(data(await search("2027-01-10")).map((f) => f.flightNumber)).toEqual([
      "YLK 103",
      "YLK 105",
    ]);
    expect(data(await search("2027-01-11")).map((f) => f.flightNumber)).toEqual([
      "YLK 101",
      "YLK 103",
      "YLK 105",
    ]);
  });

  test("skips cancelled flights and flights without enough seats", async () => {
    await db
      .update(flights)
      .set({ status: "cancelled" })
      .where(eq(flights.id, "YLK101-2027-01-11"));
    await db.update(flights).set({ seatsLeft: 1 }).where(eq(flights.id, "YLK105-2027-01-11"));
    expect(data(await search("2027-01-11", 2)).map((f) => f.flightNumber)).toEqual(["YLK 103"]);
  });

  test("explains a bad request", async () => {
    const base = { origin: "AKK", destination: "IST", date: "2027-01-11" };
    const code = async (change: object) => {
      const result = await searchFlights(db, { ...base, ...change }, NOW);
      return result.ok ? "ok" : result.code;
    };
    expect(await code({ destination: "Paris" })).toBe("UNKNOWN_AIRPORT");
    expect(await code({ origin: "ESB" })).toBe("NO_ROUTE");
    expect(await code({ destination: "AKK" })).toBe("NO_ROUTE");
    expect(await code({ date: "11.01.2027" })).toBe("INVALID_INPUT");
    expect(await code({ passengers: 0 })).toBe("INVALID_INPUT");
    // A year too early, yesterday, the last day on sale, the day after it.
    expect(await code({ date: "2026-01-11" })).toBe("INVALID_INPUT");
    expect(await code({ date: "2027-01-09" })).toBe("INVALID_INPUT");
    expect(await code({ date: "2027-02-09" })).toBe("ok");
    expect(await code({ date: "2027-02-10" })).toBe("INVALID_INPUT");
  });
});

describe("getFlightStatus", () => {
  const status = async (date: string, now: number) =>
    data(await getFlightStatus(db, { flightNumber: "ylk-103", date }, now));

  test("the demo flight is delayed every day", async () => {
    for (const date of ["2027-01-09", "2027-01-11", "2027-02-09"]) {
      expect((await status(date, NOW)).delayMin).toBe(195);
    }
  });

  test("derives the visible status from delay and time", async () => {
    // Scheduled 12:30, delayed to 15:45, 75 minutes long.
    const at = (time: string) => Date.parse(`2027-01-10T${time}:00+03:00`);
    expect((await status("2027-01-10", at("12:00"))).status).toBe("delayed");
    expect((await status("2027-01-10", at("15:45"))).status).toBe("departed");
    expect((await status("2027-01-10", at("17:00"))).status).toBe("landed");
    await db
      .update(flights)
      .set({ status: "cancelled" })
      .where(eq(flights.id, "YLK103-2027-01-10"));
    expect((await status("2027-01-10", at("17:00"))).status).toBe("cancelled");
  });

  test("reports a flight that does not exist", async () => {
    const result = await getFlightStatus(db, { flightNumber: "YLK 999", date: "2027-01-11" }, NOW);
    expect(result).toMatchObject({ ok: false, code: "FLIGHT_NOT_FOUND" });
  });
});

test("listDay shows every flight of the day at the hub, cancelled and full ones too", async () => {
  const date = "2027-01-11";
  await db
    .update(flights)
    .set({ status: "cancelled" })
    .where(eq(flights.id, `YLK101-${date}`));
  await db
    .update(flights)
    .set({ seatsLeft: 0 })
    .where(eq(flights.id, `YLK201-${date}`));

  const departures = await listDay(db, { date, direction: "departures" }, NOW);
  expect(departures.map((f) => f.flightNumber).slice(0, 3)).toEqual([
    "YLK 601",
    "YLK 101",
    "YLK 201",
  ]);
  expect(departures[1]?.status).toBe("cancelled");
  expect(departures.every((f) => f.origin === "AKK")).toBe(true);

  const arrivals = await listDay(db, { date, direction: "arrivals" }, NOW);
  expect(arrivals.every((f) => f.destination === "AKK")).toBe(true);
  const times = arrivals.map((f) => f.arrivesAt);
  expect(times).toEqual(times.toSorted((a, b) => a - b));
});
