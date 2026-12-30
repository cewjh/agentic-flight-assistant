import type { ReactNode } from "react";
import { FlightStatus } from "../components/status.tsx";
import { cardClass } from "./approval.tsx";
import { ComparisonView } from "./comparison.tsx";
import { dayOf, PriceButton, place, timeOf } from "./flight-parts.tsx";
import type { BookingInfo, FlightInfo, FlightOffer, ToolPart } from "./types.ts";

function Times({ flight }: { flight: FlightInfo }) {
  return (
    <p className="wide tabular text-lg font-bold text-deep">
      {flight.newDeparture && (
        <s className="mr-2 text-sm font-normal text-muted">{timeOf(flight.departure)}</s>
      )}
      {timeOf(flight.newDeparture ?? flight.departure)}
      <span className="mx-2 text-sm font-normal text-muted">varış</span>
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
  return (
    <li className={cardClass}>
      <Times flight={flight} />
      <Route flight={flight} />
      {flight.seatsLeft < 10 && (
        <p className="text-sm text-warning">Son {flight.seatsLeft} koltuk</p>
      )}
      <div className="tabular mt-3 flex flex-wrap gap-2">
        <PriceButton flight={flight} fare="Basic" onPick={onPick} />
        <PriceButton flight={flight} fare="Flex" onPick={onPick} />
      </div>
    </li>
  );
}

function Booking({ booking }: { booking: BookingInfo }) {
  return (
    <li className={cardClass}>
      <div className="flex items-baseline justify-between gap-3">
        <Times flight={booking.flight} />
        <span className="wide font-bold">{booking.bookingCode}</span>
      </div>
      <Route flight={booking.flight} />
      <p className="mt-2 text-sm">
        {booking.bookingStatus === "cancelled" ? (
          <span className="font-semibold text-danger">Bilet iptal edildi</span>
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
  const { data } = part.output;
  if ("spec" in data && data.spec) return <ComparisonView data={data} onPick={onPick} />;
  if ("flights" in data) {
    return (
      <ul className="space-y-2">
        {data.flights.map((flight) => (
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
