import { describe, expect, test } from "vitest";
import { isChangeWindowOpen, POLICY } from "../../../server/domain/policy.ts";
import { calculateChange, calculateRefund } from "../../../server/domain/refund.ts";

describe("calculateRefund", () => {
  test.each([
    // fare, price, delay, refund, fee, reason
    ["basic", 200_000, 0, 150_000, 50_000, "BASIC_CANCEL_FEE"],
    ["basic", 200_000, 179, 150_000, 50_000, "BASIC_CANCEL_FEE"],
    ["basic", 200_000, 180, 200_000, 0, "DELAY_FULL_REFUND"],
    ["basic", 200_000, 195, 200_000, 0, "DELAY_FULL_REFUND"],
    ["flex", 200_000, 0, 200_000, 0, "FLEX_FULL_REFUND"],
    ["flex", 200_000, 180, 200_000, 0, "DELAY_FULL_REFUND"],
    // Odd kuruş: the fee is rounded down.
    ["basic", 100_001, 0, 75_001, 25_000, "BASIC_CANCEL_FEE"],
    ["basic", 100_003, 0, 75_003, 25_000, "BASIC_CANCEL_FEE"],
    ["basic", 3, 0, 3, 0, "BASIC_CANCEL_FEE"],
  ] as const)("%s %i with %i min delay", (fareType, pricePaid, delayMin, refund, fee, reason) => {
    expect(calculateRefund({ pricePaid, fareType, delayMin, flightCancelled: false })).toEqual({
      refund,
      fee,
      reason,
    });
  });
});

test("a flight the airline cancels is refunded in full", () => {
  const input = {
    pricePaid: 200_000,
    fareType: "basic",
    delayMin: 0,
    flightCancelled: true,
  } as const;
  expect(calculateRefund(input)).toEqual({
    refund: 200_000,
    fee: 0,
    reason: "FLIGHT_CANCELLED_FULL_REFUND",
  });
});

describe("calculateChange", () => {
  test.each([
    // fare, paid, new price, fee, difference, due, new paid
    ["basic", 200_000, 250_000, 30_000, 50_000, 80_000, 250_000],
    ["basic", 200_000, 200_000, 30_000, 0, 30_000, 200_000],
    ["basic", 200_000, 150_000, 30_000, 0, 30_000, 200_000],
    ["flex", 200_000, 250_001, 0, 50_001, 50_001, 250_001],
    ["flex", 200_000, 150_000, 0, 0, 0, 200_000],
  ] as const)("%s %i to %i", (fareType, pricePaid, newPrice, fee, fareDifference, due, paid) => {
    expect(
      calculateChange({
        pricePaid,
        fareType,
        newPrice,
        delayMin: 0,
        flightCancelled: false,
      }),
    ).toMatchObject({
      fee,
      fareDifference,
      amountDue: due,
      newPricePaid: paid,
      reason: fareType === "flex" ? "FLEX_FREE_CHANGE" : "BASIC_CHANGE_FEE",
    });
  });

  test("waives the change fee on a 180+ min delay or airline cancellation, keeping fare difference", () => {
    expect(
      calculateChange({
        pricePaid: 200_000,
        fareType: "basic",
        newPrice: 250_000,
        delayMin: 179,
        flightCancelled: false,
      }),
    ).toMatchObject({
      fee: 30_000,
      fareDifference: 50_000,
      amountDue: 80_000,
      reason: "BASIC_CHANGE_FEE",
    });
    expect(
      calculateChange({
        pricePaid: 200_000,
        fareType: "basic",
        newPrice: 250_000,
        delayMin: 180,
        flightCancelled: false,
      }),
    ).toMatchObject({
      fee: 0,
      fareDifference: 50_000,
      amountDue: 50_000,
      newPricePaid: 250_000,
      reason: "DELAY_FREE_CHANGE",
    });
    expect(
      calculateChange({
        pricePaid: 200_000,
        fareType: "basic",
        newPrice: 150_000,
        delayMin: 195,
        flightCancelled: false,
      }),
    ).toMatchObject({
      fee: 0,
      fareDifference: 0,
      amountDue: 0,
      newPricePaid: 200_000,
      reason: "DELAY_FREE_CHANGE",
    });
    expect(
      calculateChange({
        pricePaid: 200_000,
        fareType: "basic",
        newPrice: 250_000,
        delayMin: 0,
        flightCancelled: true,
      }),
    ).toMatchObject({
      fee: 0,
      fareDifference: 50_000,
      amountDue: 50_000,
      newPricePaid: 250_000,
      reason: "FLIGHT_CANCELLED_FREE_CHANGE",
    });
    // Airline cancellation takes precedence over delay and Flex free-change reasons.
    expect(
      calculateChange({
        pricePaid: 200_000,
        fareType: "flex",
        newPrice: 200_000,
        delayMin: 195,
        flightCancelled: true,
      }),
    ).toMatchObject({ fee: 0, amountDue: 0, reason: "FLIGHT_CANCELLED_FREE_CHANGE" });
    expect(
      calculateChange({
        pricePaid: 200_000,
        fareType: "flex",
        newPrice: 200_000,
        delayMin: 180,
        flightCancelled: false,
      }),
    ).toMatchObject({ fee: 0, amountDue: 0, reason: "DELAY_FREE_CHANGE" });
  });
});

test("changes stay open up to exactly two hours before departure", () => {
  const departure = Date.parse("2027-01-10T12:00:00+03:00");
  const twoHours = 2 * 60 * 60 * 1000;
  expect(POLICY.changeCutoffMs).toBe(twoHours);
  expect(isChangeWindowOpen(departure, departure - twoHours)).toBe(true);
  expect(isChangeWindowOpen(departure, departure - twoHours + 1)).toBe(false);
});
