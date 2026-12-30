import { defineRegistry, JSONUIProvider, Renderer } from "@json-render/react";
import { createContext, type ReactNode, use } from "react";
import { POLICY } from "../../server/domain/policy.ts";
import { comparisonCatalog, type Highlight, type Row } from "../../server/genui/comparison.ts";
import { formatMoney } from "../lib/format.ts";
import { cardClass } from "./approval.tsx";
import { dayOf, durationOf, PriceButton, place, timeOf } from "./flight-parts.tsx";
import type { Comparison, FlightOffer } from "./types.ts";

type Data = Comparison & { onPick?: (text: string) => void };
const ComparisonData = createContext<Data | null>(null);
function useData(): Data {
  const data = use(ComparisonData);
  if (!data) throw new Error("A comparison part was used outside a comparison.");
  return data;
}

const WINNER: Record<Highlight, string> = {
  cheapestBasic: "En ucuz Basic",
  cheapestFlex: "En ucuz Flex",
  earliest: "En erken kalkan",
  latest: "En geç kalkan",
  shortest: "En kısa süren",
};

const departure = (flight: FlightOffer) => timeOf(flight.newDeparture ?? flight.departure);
const ROW: Record<Row, [string, (flight: FlightOffer, onPick: Data["onPick"]) => ReactNode]> = {
  route: ["Rota", (flight) => `${place(flight.from)} – ${place(flight.to)}`],
  date: ["Tarih", (flight) => dayOf(flight.departure)],
  departure: ["Kalkış", departure],
  arrival: ["Varış", (flight) => timeOf(flight.newArrival ?? flight.arrival)],
  duration: ["Süre", durationOf],
  basicPrice: [
    "Basic",
    (flight, onPick) => <PriceButton flight={flight} fare="Basic" onPick={onPick} short />,
  ],
  flexPrice: [
    "Flex",
    (flight, onPick) => <PriceButton flight={flight} fare="Flex" onPick={onPick} short />,
  ],
  seatsLeft: ["Boş koltuk", (flight) => flight.seatsLeft],
};

const cell = "border-line border-t py-2 pr-2 text-left align-middle font-normal";

const { registry } = defineRegistry(comparisonCatalog, {
  components: {
    Stack: ({ children }) => <div className="space-y-4">{children}</div>,
    Highlight: function Winner({ props }) {
      const { flights, winners } = useData();
      const flight = flights.find(({ flightId }) => flightId === winners[props.by]);
      // On a tie there is no winner to show.
      if (!flight) return null;
      const price = { cheapestBasic: flight.basicPrice, cheapestFlex: flight.flexPrice }[
        props.by as string
      ];
      return (
        <p>
          <span className="block text-sm text-muted">{WINNER[props.by]}</span>
          <strong>
            {dayOf(flight.departure)}, {departure(flight)}
          </strong>{" "}
          {place(flight.to)}
          {price && `, ${price}`}
        </p>
      );
    },
    Table: function Table({ props }) {
      const { flights, onPick } = useData();
      return (
        <div className="overflow-x-auto">
          <table className="tabular w-full text-sm">
            <thead>
              <tr>
                <td />
                {flights.map((flight) => (
                  <th key={flight.flightId} className="pr-2 pb-2 text-left font-semibold">
                    {flight.flightNumber}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {props.rows.map((row) => (
                <tr key={row}>
                  <th className={`${cell} text-muted`}>{ROW[row][0]}</th>
                  {flights.map((flight) => (
                    <td key={flight.flightId} className={cell}>
                      {ROW[row][1](flight, onPick)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
    },
    FareRules: function FareRules({ props }) {
      const { flights, onPick } = useData();
      const flight = flights.find(({ flightId }) => flightId === props.flightId);
      if (!flight) return null;
      const rows = [
        ["İptal", `%${POLICY.basicCancelFeePercent} kesinti`, "Kesintisiz iade"],
        ["Tarih değişikliği", formatMoney(POLICY.basicChangeFee), "Ücretsiz"],
      ];
      return (
        <table className="w-full text-sm">
          <caption className="pb-2 text-left font-semibold">
            {place(flight.from)} – {place(flight.to)}, {dayOf(flight.departure)} {departure(flight)}
          </caption>
          <tbody>
            <tr>
              <th className={`${cell} text-muted`}>Fiyat</th>
              <td className={cell}>
                <PriceButton flight={flight} fare="Basic" onPick={onPick} />
              </td>
              <td className={cell}>
                <PriceButton flight={flight} fare="Flex" onPick={onPick} />
              </td>
            </tr>
            {rows.map(([name, basic, flex]) => (
              <tr key={name}>
                <th className={`${cell} text-muted`}>{name}</th>
                <td className={cell}>{basic}</td>
                <td className={cell}>{flex}</td>
              </tr>
            ))}
          </tbody>
        </table>
      );
    },
  },
});

/** Draws the layout the model composed. The values come from the flights, never from the layout. */
export function ComparisonView({ data, onPick }: { data: Comparison; onPick: Data["onPick"] }) {
  return (
    <section aria-label="Karşılaştırma" className={cardClass}>
      <ComparisonData value={{ ...data, onPick }}>
        <JSONUIProvider registry={registry}>
          <Renderer spec={data.spec} registry={registry} />
        </JSONUIProvider>
      </ComparisonData>
    </section>
  );
}
