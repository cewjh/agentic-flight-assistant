import { env } from "cloudflare:workers";
import { createDb } from "../../server/db/client.ts";
import { type BookingView, listBookings } from "../../server/domain/bookings.ts";
import { getSession } from "../../server/session/guest.ts";
import { openChat } from "../chat/bridge.ts";
import { FlightStatus } from "../components/status.tsx";
import { cityOf, formatClock, formatDay, formatMoney } from "../lib/format.ts";
import type { Route } from "./+types/bookings";

export function meta() {
  return [{ title: "Biletlerim | Yelkovan Hava Yolları" }];
}

export async function loader({ request }: Route.LoaderArgs) {
  const db = createDb(env.DB);
  const now = Date.now();
  const session = await getSession(request, db, now);
  if (!session) return { upcoming: [], past: [], known: false };
  const listed = await listBookings(db, { sessionId: session.id, includePast: true }, now);
  const all = listed.ok ? listed.data : [];
  const isUpcoming = ({ status, flight }: BookingView) =>
    status === "active" && !["departed", "landed"].includes(flight.status);
  return {
    upcoming: all.filter(isUpcoming),
    past: all.filter((booking) => !isUpcoming(booking)).reverse(),
    known: true,
  };
}

export const headers = () => ({ "Cache-Control": "private, no-store" });

function Ticket({ booking }: { booking: BookingView }) {
  const { flight, code } = booking;
  const delayed = flight.delayMin > 0 && flight.status !== "cancelled";
  const active = booking.status === "active" && !["departed", "landed"].includes(flight.status);
  return (
    <li className="grid overflow-hidden rounded-card border border-line sm:grid-cols-[1fr_15rem]">
      <div className="p-5 sm:p-6">
        <h3 className="text-xl">
          {cityOf(flight.origin)} – {cityOf(flight.destination)}
        </h3>
        <p className="mt-1">
          {formatDay(flight.departsAt)}, {flight.flightNumber}
        </p>
        <p className="wide tabular mt-5 text-xl font-bold text-deep sm:text-2xl">
          {delayed && (
            <s className="mr-3 text-base font-normal text-muted sm:text-lg">
              {formatClock(flight.departsAt)}
            </s>
          )}
          {formatClock(flight.estimatedDepartsAt)}
          <span className="mx-3 text-base font-normal text-muted sm:text-lg">varış</span>
          {formatClock(flight.estimatedArrivesAt)}
        </p>
        <p className="mt-3">
          {booking.status === "cancelled" ? (
            <span className="font-semibold text-danger">Bilet iptal edildi</span>
          ) : (
            <FlightStatus status={flight.status} />
          )}
          {delayed && booking.status !== "cancelled" && (
            <span className="ml-2 text-warning">{flight.delayMin} dakika</span>
          )}
        </p>
      </div>
      <div className="flex flex-col gap-4 border-line border-dashed bg-surface p-5 max-sm:border-t sm:border-l sm:p-6">
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
          <dt className="text-muted">Kod</dt>
          <dd className="wide font-bold">{code}</dd>
          <dt className="text-muted">Yolcu</dt>
          <dd>{booking.passengerName}</dd>
          <dt className="text-muted">Bilet</dt>
          <dd>
            {booking.fareType === "flex" ? "Flex" : "Basic"}, {formatMoney(booking.pricePaid)}
          </dd>
        </dl>
        {active && (
          <div className="mt-auto flex flex-wrap gap-x-5 gap-y-2 text-sm font-semibold text-ocean [&_button]:underline [&_button]:underline-offset-4">
            <button
              type="button"
              onClick={() => openChat(`${code} kodlu biletimin tarihini değiştirmek istiyorum.`)}
            >
              Tarihi değiştir
            </button>
            <button type="button" onClick={() => openChat(`${code} kodlu biletimi iptal et.`)}>
              İptal et
            </button>
          </div>
        )}
      </div>
    </li>
  );
}

export default function Bookings({ loaderData }: Route.ComponentProps) {
  const { upcoming, past, known } = loaderData;
  return (
    <div className="mx-auto max-w-240 px-5 py-12 lg:py-16">
      <h1 className="text-2xl sm:text-3xl">Biletlerim</h1>
      {upcoming.length > 0 ? (
        <ul className="mt-8 space-y-5">
          {upcoming.map((booking) => (
            <Ticket key={booking.code} booking={booking} />
          ))}
        </ul>
      ) : (
        <div className="mt-6 max-w-[60ch]">
          <p>
            {known
              ? "Yaklaşan bir biletiniz yok. Yeni bir bilet için asistana nereye uçmak istediğinizi yazın."
              : "Burada henüz bilet yok. Asistanı ilk açtığınızda, deneyebilmeniz için adınıza üç örnek bilet hazırlanır."}
          </p>
          <button
            type="button"
            onClick={() => openChat()}
            className="mt-6 rounded-control bg-ocean px-5 py-3 font-bold text-white hover:bg-deep"
          >
            Asistanı aç
          </button>
        </div>
      )}
      {past.length > 0 && (
        <section className="mt-14">
          <h2 className="text-xl">Geçmiş ve iptal edilenler</h2>
          <ul className="mt-5 space-y-5">
            {past.map((booking) => (
              <Ticket key={booking.code} booking={booking} />
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
