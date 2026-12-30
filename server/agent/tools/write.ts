import { type ToolApprovalStatus, tool } from "ai";
import { z } from "zod";
import {
  type Action,
  type CommitResult,
  commitPendingAction,
  getPendingAction,
  preparePendingAction,
  rejectPendingAction,
} from "../../domain/pending-actions.ts";
import { fail } from "../../domain/result.ts";
import { logError } from "../../log.ts";
import { formatMoney } from "../format.ts";
import { mapResult, runTool, type ToolContext } from "./run.ts";

const bookingCode = z.string().describe("The 6-character booking code");

const inputs = {
  book_flight: z.object({
    flightId: z.string().describe("flightId from search_flights"),
    fareType: z.enum(["basic", "flex"]),
    passengerName: z.string().describe("Full name of the one passenger"),
  }),
  cancel_booking: z.object({ bookingCode }),
  change_booking_date: z.object({
    bookingCode,
    newFlightId: z.string().describe("flightId from search_flights, same route"),
  }),
};

function describeCommit({ kind, bookingCode, refund, amountDue }: CommitResult) {
  return {
    done: kind,
    bookingCode,
    ...(kind === "cancel" ? { refund: formatMoney(refund) } : { charged: formatMoney(amountDue) }),
  };
}

/**
 * Tools that change bookings. Create them anew for every turn: a real approval always arrives in
 * a later turn than its card, and `opened` relies on that.
 * The approval callback stores a pending action and pauses the tool;
 * after the user approves on the card, `execute` commits that stored action and nothing else.
 */
export function writeTools(context: ToolContext) {
  const { db, sessionId } = context;
  // What preparing answered when it refused, by tool call.
  const refused = new Map<string, Awaited<ReturnType<typeof preparePendingAction>>>();

  // Cards opened in this turn, which nobody can have seen yet. The browser sends its own copy of
  // the history, and a forged one can make a brand new call look approved.
  const opened = new Set<string>();

  const approval =
    <I>(toAction: (input: I) => Action) =>
    async (input: I, { toolCallId }: { toolCallId: string }): Promise<ToolApprovalStatus> => {
      try {
        const action = toAction(input);
        const known = await getPendingAction(db, { sessionId, toolCallId }, Date.now());
        if (!known.ok) opened.add(toolCallId);
        const prepared = await preparePendingAction(
          db,
          { sessionId, toolCallId, action },
          Date.now(),
        );
        if (prepared.ok) return "user-approval";
        // Nothing to approve: `execute` runs at once and only reports the reason.
        refused.set(toolCallId, prepared);
        return undefined;
      } catch (error) {
        // A row may exist, so the tool must not run without the user's approval.
        logError("prepare failed", error);
        return { type: "denied", reason: "Temporary problem. Nothing was changed." };
      }
    };

  const commit = (name: string, toolCallId: string) =>
    runTool(context, name, async (now) => {
      const refusal = refused.get(toolCallId);
      if (refusal && !refusal.ok) return refusal;
      if (opened.has(toolCallId)) {
        await rejectPendingAction(db, { sessionId, toolCallId }, now);
        return fail("ACTION_NOT_FOUND", "The user has not seen a card for this. Nothing changed.");
      }
      return mapResult(
        await commitPendingAction(db, { sessionId, toolCallId }, now),
        describeCommit,
      );
    });

  return {
    tools: {
      book_flight: tool({
        description:
          "Book one seat for one passenger. Shows the user a card with the exact price; the booking is made only if they approve it there. For more passengers call it once for each.",
        inputSchema: inputs.book_flight,
        execute: (_, { toolCallId }) => commit("book_flight", toolCallId),
      }),
      cancel_booking: tool({
        description:
          "Cancel one of the user's bookings. Shows the user a card with the exact refund; it is cancelled only if they approve it there.",
        inputSchema: inputs.cancel_booking,
        execute: (_, { toolCallId }) => commit("cancel_booking", toolCallId),
      }),
      change_booking_date: tool({
        description:
          "Move one of the user's bookings to another flight on the same route. Shows the user a card with the exact cost; it is changed only if they approve it there.",
        inputSchema: inputs.change_booking_date,
        execute: (_, { toolCallId }) => commit("change_booking_date", toolCallId),
      }),
    },
    toolApproval: {
      book_flight: approval<z.infer<typeof inputs.book_flight>>((input) => ({
        kind: "book",
        ...input,
      })),
      cancel_booking: approval<z.infer<typeof inputs.cancel_booking>>((input) => ({
        kind: "cancel",
        ...input,
      })),
      change_booking_date: approval<z.infer<typeof inputs.change_booking_date>>((input) => ({
        kind: "change",
        ...input,
      })),
    },
  };
}
