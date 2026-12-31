import { describe, expect, test } from "vitest";
import { resolveAirport } from "../../../server/domain/airports.ts";
import { newBookingCode, normalizeBookingCode } from "../../../server/domain/bookings.ts";
import { parseFlightNumber } from "../../../server/domain/flights.ts";
import { isDate, istanbulDate, istanbulInstant } from "../../../server/domain/time.ts";

describe("resolveAirport", () => {
  test.each([
    ["izmir", "ADB"],
    ["İZMİR", "ADB"],
    ["Izmir", "ADB"],
    ["IZMIR", "ADB"],
    [" adb ", "ADB"],
    ["ist", "IST"],
    ["IST", "IST"],
    ["İstanbul", "IST"],
    ["ISTANBUL", "IST"],
    ["londra", "LHR"],
    ["London", "LHR"],
    ["LONDON", "LHR"],
    ["BERLIN", "BER"],
    ["İGA", "IST"],
    ["iga", "IST"],
    ["İstanbul Havalimanı", "IST"],
    ["Istanbul Airport", "IST"],
    ["bodrum", "BJV"],
    ["BJV", "BJV"],
  ])("%s -> %s", (text, code) => {
    expect(resolveAirport(text)?.code).toBe(code);
  });

  test("returns nothing for an unknown city", () => {
    expect(resolveAirport("Paris")).toBeUndefined();
    expect(resolveAirport("")).toBeUndefined();
  });
});

test.each(["YLK101", "ylk 101", "YLK-101", " Ylk 101 "])("flight number %s", (text) => {
  expect(parseFlightNumber(text)).toBe("YLK 101");
});

test.each(["101", "TK101", "YLK", "YLK 1010"])("rejects flight number %s", (text) => {
  expect(parseFlightNumber(text)).toBeUndefined();
});

test("booking codes are six unambiguous characters", () => {
  for (let i = 0; i < 200; i++) expect(newBookingCode()).toMatch(/^[A-HJ-NP-Z2-9]{6}$/);
  expect(normalizeBookingCode(" ab c234 ")).toBe("ABC234");
});

test("dates follow Istanbul, not UTC", () => {
  expect(istanbulDate(Date.parse("2027-01-09T22:30:00Z"))).toBe("2027-01-10");
  expect(istanbulInstant("2027-01-10", "12:30")).toBe(Date.parse("2027-01-10T09:30:00Z"));
  expect(isDate("2027-02-28")).toBe(true);
  expect(isDate("2027-02-30")).toBe(false);
  expect(isDate("tomorrow")).toBe(false);
});
