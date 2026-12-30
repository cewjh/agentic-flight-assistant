// Seed of `flight_schedules`. generateFlights() upserts it, so edits here reach the database.
import type { flightSchedules } from "../db/schema.ts";
import { type AirportCode, HUB } from "./airports.ts";

type Schedule = typeof flightSchedules.$inferInsert;

const DAILY = "1234567";

/** Both directions of one route; times are [from the hub, back to the hub]. */
function route(
  city: AirportCode,
  firstNumber: number,
  times: [string, string][],
  durationMin: number,
  basePrice: number,
  capacity: number,
  weekdays = DAILY,
): Schedule[] {
  return times.flatMap(([out, back], i) => {
    const shared = { durationMin, weekdays, basePrice, capacity, demoDelayMin: 0 };
    const number = firstNumber + i * 2;
    return [
      {
        ...shared,
        flightNumber: `YLK ${number}`,
        origin: HUB,
        destination: city,
        departureTime: out,
      },
      {
        ...shared,
        flightNumber: `YLK ${number + 1}`,
        origin: city,
        destination: HUB,
        departureTime: back,
      },
    ];
  });
}

/** Always delayed, so the demo refund scenario works on any day. */
export const DEMO_DELAYED_FLIGHT = "YLK 103";
const DEMO_DELAY_MIN = 195;

export const SCHEDULES: Schedule[] = [
  ...route(
    "IST",
    101,
    [
      ["07:00", "09:15"],
      ["12:30", "14:45"],
      ["19:00", "21:15"],
    ],
    75,
    140_000,
    180,
  ),
  ...route(
    "ESB",
    201,
    [
      ["08:00", "10:00"],
      ["18:00", "20:00"],
    ],
    65,
    120_000,
    160,
  ),
  ...route("ADB", 301, [["10:30", "12:30"]], 70, 135_000, 150),
  ...route("AYT", 401, [["11:00", "13:15"]], 80, 150_000, 180),
  ...route("TZX", 501, [["13:00", "15:30"]], 95, 160_000, 120),
  ...route("BER", 601, [["06:30", "11:00"]], 180, 390_000, 160, "1357"),
  ...route("LHR", 701, [["09:00", "14:30"]], 240, 480_000, 170, "246"),
].map((s) => (s.flightNumber === DEMO_DELAYED_FLIGHT ? { ...s, demoDelayMin: DEMO_DELAY_MIN } : s));
