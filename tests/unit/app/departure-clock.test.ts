import { expect, test } from "vitest";
import { nextDepartures } from "../../../app/components/departure-clock.tsx";

const at = (time: string) => nextDepartures(Date.parse(time)).map((d) => d.flightNumber);

test("the clock shows the departures of the next 12 hours, across midnight", () => {
  // Sunday 20:00 in Istanbul: nothing more today, Monday's flights up to 08:00.
  expect(at("2027-01-10T17:00:00Z")).toEqual(["YLK 101", "YLK 201", "YLK 601"]);
  // Tuesday 06:45: Berlin does not fly, London does, the 18:00 flight is included.
  expect(at("2027-01-12T03:45:00Z")).toEqual([
    "YLK 101",
    "YLK 103",
    "YLK 201",
    "YLK 203",
    "YLK 301",
    "YLK 401",
    "YLK 501",
    "YLK 701",
  ]);
});
