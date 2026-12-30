// Türkiye has stayed on UTC+3 all year since 2016, so a constant offset is enough.
const ISTANBUL_OFFSET_MS = 3 * 60 * 60 * 1000;

export const MINUTE_MS = 60_000;
export const DAY_MS = 24 * 60 * MINUTE_MS;

/** "YYYY-MM-DD" of an instant as seen in Europe/Istanbul. */
export function istanbulDate(instant: number): string {
  return new Date(instant + ISTANBUL_OFFSET_MS).toISOString().slice(0, 10);
}

/** Instant of a local Istanbul date and "HH:MM" time. */
export function istanbulInstant(date: string, time = "00:00"): number {
  return Date.parse(`${date}T${time}:00+03:00`);
}

export function isDate(text: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return false;
  const instant = istanbulInstant(text);
  // Rejects dates such as 2027-02-30 that Date.parse rolls over.
  return !Number.isNaN(instant) && istanbulDate(instant) === text;
}
