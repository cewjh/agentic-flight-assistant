import type { ReactNode } from "react";
import { istanbulInstant } from "../../server/domain/time.ts";
import { FlightStatus } from "../components/status.tsx";
import { formatDay } from "../lib/format.ts";
import { cardClass } from "./approval.tsx";
import type { BookingInfo, FlightInfo, FlightOffer, ToolPart } from "./types.ts";

/** Tool results carry "2027-01-11 07:00". */
const split = (moment: string) => moment.split(" ") as [string, string];
const dayOf = (moment: string) => formatDay(istanbulInstant(split(moment)[0], "12:00"));
const timeOf = (moment: string) => split(moment)[1];
/** "Akkıyı (AKK)" → "Akkıyı" */
const place = (name: string) => name.replace(/ \(.*/, "");

const actionClass =
  "rounded-kontrol border border-deniz px-3 py-1.5 text-sm font-semibold text-deniz hover:bg-kopuk disabled:opacity-50";

function Times({ flight }: { flight: FlightInfo }) {
  return (
    <p className="genis rakam text-lg font-bold text-derin">
      {flight.newDeparture && (
        <s className="mr-2 text-sm font-normal text-gri">{timeOf(flight.departure)}</s>
      )}
      {timeOf(flight.newDeparture ?? flight.departure)}
      <span className="mx-2 text-sm font-normal text-gri">varış</span>
      {timeOf(flight.newArrival ?? flight.arrival)}
    </p>
  );
}

function Route({ flight }: { flight: FlightInfo }) {
  return (
    <p className="text-sm">
      {place(flight.from)} – {place(flight.to)}, {dayOf(flight.departure)}, {flight.flightNumber}
    </p>
  );
}

function Offer({ flight, onPick }: { flight: FlightOffer; onPick?: (text: string) => void }) {
  const pick = (fare: string) =>
    onPick?.(
      `${dayOf(flight.departure)} ${timeOf(flight.departure)} ${place(flight.from)} – ${place(flight.to)} uçuşuna (${flight.flightNumber}) ${fare} bilet almak istiyorum.`,
    );
  return (
    <li className={cardClass}>
      <Times flight={flight} />
      <Route flight={flight} />
      {flight.seatsLeft < 10 && <p className="text-sm text-uyari">Son {flight.seatsLeft} koltuk</p>}
      <div className="rakam mt-3 flex flex-wrap gap-2">
        <button
          type="button"
          disabled={!onPick}
          onClick={() => pick("Basic")}
          className={actionClass}
        >
          Basic {flight.basicPrice}
        </button>
        <button
          type="button"
          disabled={!onPick}
          onClick={() => pick("Flex")}
          className={actionClass}
        >
          Flex {flight.flexPrice}
        </button>
      </div>
    </li>
  );
}

function Booking({ booking }: { booking: BookingInfo }) {
  return (
    <li className={cardClass}>
      <div className="flex items-baseline justify-between gap-3">
        <Times flight={booking.flight} />
        <span className="genis font-bold">{booking.bookingCode}</span>
      </div>
      <Route flight={booking.flight} />
      <p className="mt-2 text-sm">
        {booking.bookingStatus === "cancelled" ? (
          <span className="font-semibold text-hata">Bilet iptal edildi</span>
        ) : (
          <FlightStatus status={booking.flight.status} />
        )}
      </p>
    </li>
  );
}

/** The cards of a finished read tool, or nothing when it found nothing. */
export function DataCards({
  part,
  onPick,
}: {
  part: ToolPart;
  onPick?: (text: string) => void;
}): ReactNode {
  if (part.state !== "output-available" || !part.output.ok) return null;
  if (part.type === "tool-search_flights") {
    return (
      <ul className="space-y-2">
        {part.output.data.flights.map((flight) => (
          <Offer key={flight.flightId} flight={flight} onPick={onPick} />
        ))}
      </ul>
    );
  }
  if (part.type === "tool-get_flight_status") {
    const { flight } = part.output.data;
    return (
      <div className={cardClass}>
        <Times flight={flight} />
        <Route flight={flight} />
        <p className="mt-2 text-sm">
          <FlightStatus status={flight.status} />
        </p>
      </div>
    );
  }
  if (part.type === "tool-list_my_bookings") {
    return (
      <ul className="space-y-2">
        {part.output.data.bookings.map((booking) => (
          <Booking key={booking.bookingCode} booking={booking} />
        ))}
      </ul>
    );
  }
  return null;
}
