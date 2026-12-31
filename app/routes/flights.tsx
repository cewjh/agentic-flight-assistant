import { env } from "cloudflare:workers";
import { Link } from "react-router";
import { createDb } from "../../server/db/client.ts";
import { DAYS_AHEAD, type FlightView, listDay } from "../../server/domain/flights.ts";
import { DAY_MS, isDate, istanbulDate, istanbulInstant } from "../../server/domain/time.ts";
import { FlightStatus } from "../components/status.tsx";
import { cityOf, formatClock, formatDate } from "../lib/format.ts";
import type { Route } from "./+types/flights";

export function meta() {
  return [{ title: "Uçuşlar | Yelkovan Hava Yolları" }];
}

export async function loader({ request }: Route.LoaderArgs) {
  const now = Date.now();
  const params = new URL(request.url).searchParams;
  const asked = params.get("date") ?? "";
  const today = istanbulDate(now);
  const last = istanbulDate(now + (DAYS_AHEAD - 1) * DAY_MS);
  const date = isDate(asked) && asked >= today && asked <= last ? asked : today;
  const direction = params.get("direction") === "arrivals" ? "arrivals" : "departures";
  const flights = await listDay(createDb(env.DB), { date, direction }, now);
  return { flights, date, today, last, direction } as const;
}

const shift = (date: string, days: number) =>
  istanbulDate(istanbulInstant(date, "12:00") + days * DAY_MS);

function DayLink({ to, children }: { to?: string; children: string }) {
  if (!to) return <span className="px-3 py-2 text-muted/60">{children}</span>;
  return (
    <Link
      to={to}
      preventScrollReset
      className="rounded-control px-3 py-2 font-semibold text-ocean hover:bg-surface"
    >
      {children}
    </Link>
  );
}

function Row({ flight, arrival }: { flight: FlightView; arrival: boolean }) {
  const planned = arrival ? flight.arrivesAt : flight.departsAt;
  const expected = arrival ? flight.estimatedArrivesAt : flight.estimatedDepartsAt;
  const moved = flight.delayMin > 0 && flight.status !== "cancelled";
  return (
    <li className="grid grid-cols-[4.5rem_1fr_auto] items-baseline gap-x-5 border-b border-line py-4 sm:grid-cols-[9rem_1fr_7rem_8rem]">
      <p className="wide tabular text-xl font-bold text-deep">
        {moved && (
          <s className="mr-2 text-base font-normal text-muted max-sm:block">
            {formatClock(planned)}
          </s>
        )}
        {formatClock(moved ? expected : planned)}
      </p>
      <p className="text-lg">{cityOf(arrival ? flight.origin : flight.destination)}</p>
      <p className="tabular text-muted max-sm:col-start-2 max-sm:row-start-2">
        {flight.flightNumber}
      </p>
      <p className="max-sm:row-start-1 max-sm:col-start-3">
        <FlightStatus status={flight.status} />
      </p>
    </li>
  );
}

export default function Flights({ loaderData }: Route.ComponentProps) {
  const { flights, date, today, last, direction } = loaderData;
  const arrival = direction === "arrivals";
  const url = (day: string, way = direction) =>
    `/flights?date=${day}${way === "arrivals" ? "&direction=arrivals" : ""}`;
  const tab =
    "border-b-3 border-transparent pb-2 text-lg hover:border-line aria-[current=page]:border-ocean aria-[current=page]:font-bold";
  return (
    <div className="mx-auto max-w-240 px-5 py-12 lg:py-16">
      <h1 className="text-2xl sm:text-3xl">İstanbul Havalimanı (İGA) uçuşları</h1>
      <div className="mt-8 flex flex-wrap items-end justify-between gap-x-8 gap-y-4 border-b border-ink">
        <nav aria-label="Yön" className="flex gap-6">
          <Link
            to={url(date, "departures")}
            aria-current={arrival ? undefined : "page"}
            className={tab}
          >
            Kalkışlar
          </Link>
          <Link
            to={url(date, "arrivals")}
            aria-current={arrival ? "page" : undefined}
            className={tab}
          >
            Varışlar
          </Link>
        </nav>
        <nav aria-label="Gün" className="-mr-3 flex items-center pb-1">
          <DayLink to={date > today ? url(shift(date, -1)) : undefined}>Önceki</DayLink>
          <span className="min-w-44 text-center font-semibold">{formatDate(date)}</span>
          <DayLink to={date < last ? url(shift(date, 1)) : undefined}>Sonraki</DayLink>
        </nav>
      </div>
      {flights.length > 0 ? (
        <ul>
          {flights.map((flight) => (
            <Row key={flight.id} flight={flight} arrival={arrival} />
          ))}
        </ul>
      ) : (
        <p className="py-10">Bu gün için uçuş yok. Başka bir gün seçin.</p>
      )}
    </div>
  );
}
