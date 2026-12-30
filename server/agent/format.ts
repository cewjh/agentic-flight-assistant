// Tool results carry ready-to-read values, so neither the model nor the UI converts money or time.
import { AIRPORTS, type AirportCode } from "../domain/airports.ts";
import type { BookingView } from "../domain/bookings.ts";
import type { FlightView } from "../domain/flights.ts";
import { istanbulDate } from "../domain/time.ts";

/** 140000 → "1.400 TL", 140050 → "1.400,50 TL". */
export function formatMoney(amountMinor: number): string {
  const digits = amountMinor % 100 === 0 ? 0 : 2;
  const amount = (amountMinor / 100).toLocaleString("tr-TR", {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
  return `${amount} TL`;
}

const clock = new Intl.DateTimeFormat("tr-TR", {
  timeZone: "Europe/Istanbul",
  hour: "2-digit",
  minute: "2-digit",
});

/** "2027-01-11 07:00" in Istanbul time. */
export function formatTime(instant: number): string {
  return `${istanbulDate(instant)} ${clock.format(instant)}`;
}

function airportName(code: AirportCode): string {
  return `${AIRPORTS.find((airport) => airport.code === code)?.city} (${code})`;
}

export function describeFlight(flight: FlightView) {
  return {
    flightNumber: flight.flightNumber,
    from: airportName(flight.origin),
    to: airportName(flight.destination),
    departure: formatTime(flight.departsAt),
    arrival: formatTime(flight.arrivesAt),
    status: flight.status,
    ...(flight.delayMin > 0 && {
      delayMinutes: flight.delayMin,
      newDeparture: formatTime(flight.estimatedDepartsAt),
      newArrival: formatTime(flight.estimatedArrivesAt),
    }),
  };
}

/** A flight that can be bought. */
export function describeOffer(flight: FlightView) {
  return {
    flightId: flight.id,
    ...describeFlight(flight),
    basicPrice: formatMoney(flight.priceBasic),
    flexPrice: formatMoney(flight.priceFlex),
    seatsLeft: flight.seatsLeft,
  };
}

export function describeBooking(booking: BookingView) {
  return {
    bookingCode: booking.code,
    bookingStatus: booking.status,
    passengerName: booking.passengerName,
    fareType: booking.fareType,
    pricePaid: formatMoney(booking.pricePaid),
    ...(booking.status === "active" && {
      refundIfCancelledNow:
        booking.refundIfCancelled === undefined
          ? "too late to cancel"
          : formatMoney(booking.refundIfCancelled),
    }),
    flight: describeFlight(booking.flight),
  };
}
