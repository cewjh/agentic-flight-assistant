// The building blocks the model may arrange into a comparison. They hold no text and no numbers:
// every value on the screen is filled in from the flights, so the model cannot invent one.
import { defineCatalog, validateSpec } from "@json-render/core";
import { schema } from "@json-render/react/schema";
import { z } from "zod";
import type { FlightView } from "../domain/flights.ts";

export const HIGHLIGHTS = [
  "cheapestBasic",
  "cheapestFlex",
  "earliest",
  "latest",
  "shortest",
] as const;
export const ROWS = [
  "route",
  "date",
  "departure",
  "arrival",
  "duration",
  "basicPrice",
  "flexPrice",
  "seatsLeft",
] as const;
export type Highlight = (typeof HIGHLIGHTS)[number];
export type Row = (typeof ROWS)[number];

const MAX_ELEMENTS = 12;

const components = {
  Stack: {
    props: z.object({}),
    slots: ["default"],
    description: "Puts its children under each other.",
  },
  Highlight: {
    props: z.object({ by: z.enum(HIGHLIGHTS) }),
    slots: [],
    description: "Points out the flight that wins on one criterion.",
  },
  Table: {
    props: z.object({ rows: z.array(z.enum(ROWS)).min(1).max(ROWS.length) }),
    slots: [],
    description: "The flights side by side, with the chosen rows in the given order.",
  },
  FareRules: {
    props: z.object({ flightId: z.string() }),
    slots: [],
    description: "Basic and Flex of one flight side by side: price, cancellation and change.",
  },
};
export const comparisonCatalog = defineCatalog(schema, { components, actions: {} });

export type ComparisonSpec = {
  root: string;
  elements: Record<string, { type: string; props: Record<string, unknown>; children: string[] }>;
};

/** The spec reduced to what the catalog knows, or null when it cannot be drawn. */
export function parseComparison(
  input: {
    root: string;
    elements: { id: string; type: string; props?: object | null; children?: string[] | null }[];
  },
  flightIds: string[],
): ComparisonSpec | null {
  const { root, elements } = input;
  if (elements.length === 0 || elements.length > MAX_ELEMENTS) return null;
  if (new Set(elements.map(({ id }) => id)).size !== elements.length) return null;
  // Only a Stack draws its children.
  if (elements.some(({ type, children }) => type !== "Stack" && children?.length)) return null;
  const spec: ComparisonSpec = {
    root,
    elements: Object.fromEntries(
      elements.map(({ id, type, props, children }) => [
        id,
        { type, props: { ...props }, children: children ?? [] },
      ]),
    ),
  };
  if (!comparisonCatalog.validate(spec).success || !validateSpec(spec).valid) return null;

  // json-render does not look for loops, which would never finish drawing. In a tree nobody has
  // two parents and the root has none.
  const children = elements.flatMap((element) => element.children ?? []);
  if (new Set(children).size !== children.length || children.includes(root)) return null;
  // A part nobody links to would silently be missing. `hasOwn`: "constructor" is not a part.
  if (children.length !== Object.keys(spec.elements).length - 1) return null;
  if (![root, ...children].every((id) => Object.hasOwn(spec.elements, id))) return null;
  // Highlights alone draw nothing when all flights are equal.
  if (!elements.some(({ type }) => type === "Table" || type === "FareRules")) return null;

  for (const element of Object.values(spec.elements)) {
    // Validation lets extra props through; parsing drops them.
    element.props = components[element.type as keyof typeof components].props.parse(element.props);
    if (element.type === "FareRules" && !flightIds.includes(element.props.flightId as string)) {
      return null;
    }
  }
  return spec;
}

/** The winner of each criterion. When two flights share the first place there is none. */
export function findHighlights(flights: FlightView[]): Partial<Record<Highlight, string>> {
  const value: Record<Highlight, (flight: FlightView) => number> = {
    cheapestBasic: (flight) => flight.priceBasic,
    cheapestFlex: (flight) => flight.priceFlex,
    earliest: (flight) => flight.estimatedDepartsAt,
    latest: (flight) => -flight.estimatedDepartsAt,
    shortest: (flight) => flight.arrivesAt - flight.departsAt,
  };
  const winners: Partial<Record<Highlight, string>> = {};
  for (const by of HIGHLIGHTS) {
    const sorted = flights.toSorted((a, b) => value[by](a) - value[by](b));
    const [first, second] = sorted;
    if (first && second && value[by](first) !== value[by](second)) winners[by] = first.id;
  }
  return winners;
}
