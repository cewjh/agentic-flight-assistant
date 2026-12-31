import { useEffect, useState } from "react";
import { type AirportCode, HUB } from "../../server/domain/airports.ts";
import { SCHEDULES } from "../../server/domain/schedule.ts";
import { DAY_MS, istanbulDate, istanbulInstant } from "../../server/domain/time.ts";
import { openChat } from "../chat/bridge.ts";
import { cityOf, formatClock, formatDay } from "../lib/format.ts";
import { BIRD, wingPath } from "./hands.tsx";

const HALF_DAY_MS = DAY_MS / 2;
const SWEEP =
  "motion-safe:transition-transform motion-safe:duration-[1400ms] motion-safe:ease-[cubic-bezier(0.3,0.9,0.3,1)]";
const TICKS = Array.from({ length: 60 }, (_, i) => i);

type Departure = { flightNumber: string; city: string; departsAt: number };

/** Scheduled departures from the hub that the hour hand reaches in its next round. */
export function nextDepartures(now: number): Departure[] {
  return [now, now + DAY_MS].flatMap((day) => {
    const date = istanbulDate(day);
    const weekday = String(new Date(`${date}T12:00:00Z`).getUTCDay() || 7);
    return SCHEDULES.filter((s) => s.origin === HUB && s.weekdays.includes(weekday))
      .map((s) => ({
        flightNumber: s.flightNumber,
        city: cityOf(s.destination as AirportCode),
        departsAt: istanbulInstant(date, s.departureTime),
      }))
      .filter(({ departsAt }) => departsAt > now && departsAt <= now + HALF_DAY_MS);
  });
}

function angles(instant: number) {
  const [hour = 0, minute = 0] = formatClock(instant).split(":").map(Number);
  return { hour: ((hour % 12) + minute / 60) * 30, minute: minute * 6 };
}

/** The same angle, reached clockwise from the bird. */
const clockwise = (from: number, to: number) => (to < from ? to + 360 : to);

function askAbout({ flightNumber, city, departsAt }: Departure) {
  const time = formatClock(departsAt);
  openChat(`${formatDay(departsAt)} ${time} ${city} uçuşunda (${flightNumber}) yer var mı?`);
}

function Marker({ departure }: { departure: Departure }) {
  const { city, departsAt } = departure;
  const angle = (angles(departsAt).hour * Math.PI) / 180;
  const [x, y] = [Math.sin(angle), -Math.cos(angle)];
  // Labels sit outside the dial; near the top and bottom they still lean away from the middle.
  const shift = x < -0.01 ? "-100%" : x > 0.01 ? "0%" : "-50%";
  const time = formatClock(departsAt);
  return (
    <button
      type="button"
      onClick={() => askAbout(departure)}
      aria-label={`${time} ${city} uçuşunu asistana sor`}
      className="absolute whitespace-nowrap max-sm:hidden rounded-control px-1.5 py-0.5 text-sm text-white hover:text-accent"
      style={{
        left: `${50 + x * 35.5}%`,
        top: `${50 + y * 35.5}%`,
        transform: `translate(${shift}, -50%)`,
      }}
    >
      <span className="wide tabular font-bold">{time} </span>
      {city}
    </button>
  );
}

/** Rendered without a time on the server; the hands sweep to the current time in the browser. */
export function DepartureClock() {
  const [now, setNow] = useState<number>();
  useEffect(() => {
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 10_000);
    return () => clearInterval(timer);
  }, []);

  const departures = now ? nextDepartures(now) : [];
  const time = now ? angles(now) : BIRD;
  const turn = (angle: number) => ({ transform: `rotate(${angle}deg)` });

  return (
    <figure>
      <div className="relative mx-auto aspect-square w-full max-w-140">
        <svg viewBox="-200 -200 400 400" className="absolute inset-0" aria-hidden="true">
          <circle r="126" fill="none" className="stroke-white/25" />
          {TICKS.map((i) => (
            <line
              key={i}
              y1={i % 5 === 0 ? -112 : -119}
              y2="-126"
              transform={`rotate(${i * 6})`}
              strokeWidth={i % 5 === 0 ? 3 : 1}
              className={i % 5 === 0 ? "stroke-white" : "stroke-white/50"}
            />
          ))}
          {departures.map(({ flightNumber, departsAt }) => (
            <circle
              key={flightNumber}
              cy="-126"
              r="5.5"
              transform={`rotate(${angles(departsAt).hour})`}
              className="fill-deep stroke-white"
              strokeWidth="3"
            />
          ))}
          <path
            d={wingPath(72, 9)}
            className={`fill-white ${SWEEP}`}
            style={turn(clockwise(BIRD.hour, time.hour))}
          />
          <path
            d={wingPath(108, 8)}
            className={`fill-accent ${SWEEP}`}
            style={turn(clockwise(BIRD.minute, time.minute))}
          />
          <circle r="10" className="fill-white" />
        </svg>
        {departures.map((departure) => (
          <Marker key={departure.flightNumber} departure={departure} />
        ))}
      </div>
      {/* On a phone the labels would run into each other around the dial. */}
      <ul className="mx-auto mb-5 grid max-w-80 grid-cols-2 gap-x-6 sm:hidden">
        {departures
          .toSorted((a, b) => a.departsAt - b.departsAt)
          .map((departure) => (
            <li key={departure.flightNumber}>
              <button
                type="button"
                onClick={() => askAbout(departure)}
                aria-label={`${formatClock(departure.departsAt)} ${departure.city} uçuşunu asistana sor`}
                className="w-full py-2 text-left"
              >
                <span className="wide tabular mr-2 font-bold">
                  {formatClock(departure.departsAt)}
                </span>
                {departure.city}
              </button>
            </li>
          ))}
      </ul>
      <figcaption className="mx-auto max-w-[44ch] text-center text-sm text-white/80">
        İstanbul Havalimanı’ndan (İGA) önümüzdeki 12 saatte planlanan kalkışlar. Birini seçin,
        asistan yer olup olmadığına baksın.
      </figcaption>
    </figure>
  );
}
