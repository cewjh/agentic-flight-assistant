import { tool } from "ai";
import { z } from "zod";
import { listBookings } from "../../domain/bookings.ts";
import { getFlightStatus, searchFlights } from "../../domain/flights.ts";
import { describeBooking, describeFlight, describeOffer } from "../format.ts";
import { mapResult, runTool, type ToolContext } from "./run.ts";

const date = z.string().describe("Istanbul date as YYYY-MM-DD");

export function readTools(context: ToolContext) {
  return {
    search_flights: tool({
      description:
        "Find bookable flights on one date. All flights are direct and start or end at İstanbul Havalimanı (İGA, IST). Returns flight IDs, times, prices and free seats. An empty list means no flight can be booked that day.",
      inputSchema: z.object({
        origin: z.string().describe("City or airport code"),
        destination: z.string().describe("City or airport code"),
        date,
        passengers: z.number().int().min(1).max(9).optional().describe("Seats needed, default 1"),
      }),
      execute: (input) =>
        runTool(context, "search_flights", async (now) =>
          mapResult(await searchFlights(context.db, input, now), (flights) => ({
            flights: flights.map(describeOffer),
          })),
        ),
    }),
    get_flight_status: tool({
      description:
        "Get the current status of one flight: scheduled, delayed (with the new times), departed, landed or cancelled.",
      inputSchema: z.object({
        flightNumber: z.string().describe('For example "YLK 101"'),
        date: date.describe("Scheduled departure date in Istanbul as YYYY-MM-DD"),
      }),
      execute: (input) =>
        runTool(context, "get_flight_status", async (now) =>
          mapResult(await getFlightStatus(context.db, input, now), (flight) => ({
            flight: describeFlight(flight),
          })),
        ),
    }),
    list_my_bookings: tool({
      description:
        "List the current user's own bookings with booking codes, fares, flight status and the exact refund if cancelled now, including cancelled ones. Past flights are left out unless includePast is true.",
      inputSchema: z.object({ includePast: z.boolean().optional() }),
      execute: ({ includePast }) =>
        runTool(context, "list_my_bookings", async (now) =>
          mapResult(
            await listBookings(context.db, { sessionId: context.sessionId, includePast }, now),
            (bookings) => ({ bookings: bookings.map(describeBooking) }),
          ),
        ),
    }),
  };
}
