import { AIRPORTS, type AirportCode } from "../../server/domain/airports.ts";
import { istanbulInstant } from "../../server/domain/time.ts";

export { formatMoney } from "../../server/agent/format.ts";

const formatter = (options: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat("tr-TR", { timeZone: "Europe/Istanbul", ...options });

const clock = formatter({ hour: "2-digit", minute: "2-digit" });
const day = formatter({ day: "numeric", month: "long", weekday: "long" });

export const formatClock = (instant: number) => clock.format(instant);
/** "11 Ocak Pazartesi" */
export const formatDay = (instant: number) => day.format(instant);
export const formatDate = (date: string) => formatDay(istanbulInstant(date, "12:00"));

export const cityOf = (code: AirportCode) =>
  AIRPORTS.find((airport) => airport.code === code)?.city ?? code;

export function formatDuration(minutes: number) {
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return [hours && `${hours} sa`, rest && `${rest} dk`].filter(Boolean).join(" ");
}
