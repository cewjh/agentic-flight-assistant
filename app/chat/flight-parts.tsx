import { istanbulInstant } from "../../server/domain/time.ts";
import { formatDay } from "../lib/format.ts";
import type { FlightInfo, FlightOffer } from "./types.ts";

/** Tool results carry "2027-01-11 07:00". */
const split = (moment: string) => moment.split(" ") as [string, string];
export const dayOf = (moment: string) => formatDay(istanbulInstant(split(moment)[0], "12:00"));
export const timeOf = (moment: string) => split(moment)[1];
/** "İstanbul (IST)" → "İstanbul" */
export const place = (name: string) => name.replace(/ \(.*/, "");

const instantOf = (moment: string) => istanbulInstant(...split(moment));
export function durationOf({ departure, arrival }: FlightInfo): string {
  const minutes = (instantOf(arrival) - instantOf(departure)) / 60_000;
  const rest = minutes % 60;
  return `${Math.floor(minutes / 60)} sa${rest ? ` ${rest} dk` : ""}`;
}

/** Picking a price asks the assistant to buy that ticket. */
export function PriceButton({
  flight,
  fare,
  onPick,
  short = false,
}: {
  flight: FlightOffer;
  fare: "Basic" | "Flex";
  onPick?: (text: string) => void;
  /** Leaves out the fare name where a heading already says it. */
  short?: boolean;
}) {
  const price = fare === "Basic" ? flight.basicPrice : flight.flexPrice;
  return (
    <button
      type="button"
      disabled={!onPick}
      aria-label={short ? `${flight.flightNumber} ${fare} ${price}` : undefined}
      onClick={() =>
        onPick?.(
          `${dayOf(flight.departure)} ${timeOf(flight.departure)} ${place(flight.from)} – ${place(flight.to)} uçuşuna (${flight.flightNumber}) ${fare} bilet almak istiyorum.`,
        )
      }
      className={`whitespace-nowrap rounded-control border border-ocean ${short ? "px-2" : "px-3"} py-1.5 text-sm font-semibold text-ocean hover:bg-surface disabled:opacity-50`}
    >
      {short ? price : `${fare} ${price}`}
    </button>
  );
}
