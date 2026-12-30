import type { InferUITools, ToolUIPart, UIMessage } from "ai";
import type { knowledgeTools } from "../../server/agent/tools/knowledge.ts";
import type { readTools } from "../../server/agent/tools/read.ts";
import type { showTools } from "../../server/agent/tools/show.ts";
import type { writeTools } from "../../server/agent/tools/write.ts";

type Tools = InferUITools<
  ReturnType<typeof readTools> &
    ReturnType<typeof knowledgeTools> &
    ReturnType<typeof showTools> &
    ReturnType<typeof writeTools>["tools"]
>;

export type ChatMessage = UIMessage<unknown, never, Tools>;
export type ToolPart = ToolUIPart<Tools>;
type PartOf<T extends ToolPart["type"]> = Extract<ToolPart, { type: T }>;
export type WritePart = PartOf<
  "tool-book_flight" | "tool-cancel_booking" | "tool-change_booking_date"
>;

type Output<T extends ToolPart["type"]> = Extract<
  NonNullable<PartOf<T>["output"]>,
  { ok: true }
>["data"];
export type FlightOffer = Output<"tool-search_flights">["flights"][number];
export type Comparison = Output<"tool-show_comparison">;
export type FlightInfo = Output<"tool-get_flight_status">["flight"];
export type BookingInfo = Output<"tool-list_my_bookings">["bookings"][number];

export const isToolPart = (part: ChatMessage["parts"][number]): part is ToolPart =>
  part.type.startsWith("tool-");
export const isWritePart = (part: ToolPart): part is WritePart =>
  /^tool-(book_flight|cancel_booking|change_booking_date)$/.test(part.type);
