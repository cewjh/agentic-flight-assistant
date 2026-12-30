import { tool } from "ai";
import { inArray } from "drizzle-orm";
import { z } from "zod";
import { flights as flightTable } from "../../db/schema.ts";
import { selectFlights, toFlightView } from "../../domain/flights.ts";
import { fail, ok } from "../../domain/result.ts";
import { findHighlights, HIGHLIGHTS, parseComparison, ROWS } from "../../genui/comparison.ts";
import { describeOffer } from "../format.ts";
import { runTool, type ToolContext } from "./run.ts";

// A flat list instead of json-render's map: model APIs describe lists better than open maps.
const element = z.object({
  id: z.string().describe("Any short unique name"),
  type: z
    .enum(["Stack", "Highlight", "Table", "FareRules"])
    .describe(
      "Stack: puts its children under each other. Highlight: the flight that wins on `by`. Table: the flights side by side with `rows`. FareRules: Basic against Flex for the flight `flightId`.",
    ),
  props: z
    .object({
      by: z.enum(HIGHLIGHTS).optional().describe("Highlight only"),
      rows: z.array(z.enum(ROWS)).optional().describe("Table only, in the order to show"),
      flightId: z.string().optional().describe("FareRules only"),
    })
    .optional(),
  children: z.array(z.string()).optional().describe("Stack only: ids of its elements, in order"),
});

export function showTools(context: ToolContext) {
  return {
    show_comparison: tool({
      description:
        "Show a comparison on the page that you compose for the question: two to four flights against each other, or Basic against Flex on one flight. Use it when the user compares or cannot decide, after search_flights gave you the flight IDs. Choose only the parts that matter for the question, such as prices for a question about price. The page fills in all values itself. The result tells which flight wins on each criterion.",
      inputSchema: z.object({
        flightIds: z.array(z.string()).min(1).max(4).describe("IDs from search_flights"),
        root: z.string().describe("id of the outermost element, normally a Stack"),
        elements: z.array(element).describe("All elements, the root included"),
      }),
      execute: ({ flightIds, ...layout }) =>
        runTool(context, "show_comparison", async (now) => {
          const rows = await selectFlights(context.db).where(inArray(flightTable.id, flightIds));
          const flights = rows
            .map((row) => toFlightView(row, now))
            .sort((a, b) => a.departsAt - b.departsAt);
          if (flights.length === 0) {
            return fail("FLIGHT_NOT_FOUND", "None of these flights exist.", {
              nextStep: "Search for flights and use their flightId values.",
            });
          }
          const ids = flights.map((flight) => flight.id);
          return ok({
            flights: flights.map(describeOffer),
            winners: findHighlights(flights),
            // Null when the layout cannot be used. The page then lists the flights plainly.
            spec: parseComparison(layout, ids),
          });
        }),
    }),
  };
}
