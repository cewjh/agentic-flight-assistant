export const HUB = "AKK";

export const AIRPORTS = [
  { code: "AKK", city: "Akkıyı", aliases: [] },
  { code: "IST", city: "İstanbul", aliases: [] },
  { code: "ESB", city: "Ankara", aliases: [] },
  { code: "ADB", city: "İzmir", aliases: [] },
  { code: "AYT", city: "Antalya", aliases: [] },
  { code: "TZX", city: "Trabzon", aliases: [] },
  { code: "BER", city: "Berlin", aliases: [] },
  { code: "LHR", city: "Londra", aliases: ["London"] },
] as const;

export type Airport = (typeof AIRPORTS)[number];
export type AirportCode = Airport["code"];

/** Lower-cases and strips Turkish characters, so "IZMIR", "İzmir" and "izmir" compare equal. */
function fold(text: string): string {
  return text
    .trim()
    .toLocaleLowerCase("tr")
    .replaceAll("ı", "i")
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "");
}

const byName = new Map<string, Airport>(
  AIRPORTS.flatMap((airport) =>
    [airport.code, airport.city, ...airport.aliases].map(
      (name) => [fold(name), airport] as [string, Airport],
    ),
  ),
);

export function resolveAirport(text: string): Airport | undefined {
  return byName.get(fold(text));
}
