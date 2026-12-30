import type { UIMessage } from "ai";

const MAX_MESSAGES = 30;
const MAX_TEXT_LENGTH = 4000;
/** Roughly 15,000 tokens. A long conversation with many tool results stays well below it. */
const MAX_TOTAL_LENGTH = 60_000;

/** Drops what the model must not see and cuts the text of one message to MAX_TEXT_LENGTH. */
function boundParts({ role, parts }: UIMessage): UIMessage["parts"] {
  let left = MAX_TEXT_LENGTH;
  return parts.flatMap((part): UIMessage["parts"] => {
    if (part.type === "text") {
      const text = part.text.slice(0, left);
      left -= text.length;
      return text ? [{ ...part, text }] : [];
    }
    const isTurnPart = part.type.startsWith("tool-") || part.type === "step-start";
    return role === "assistant" && isTurnPart ? [part] : [];
  });
}

/**
 * The part of the conversation the model sees. The browser sends its own copy of the history, so
 * this also bounds what one message can cost: no system messages, no files, and a fixed total
 * size. Empty when even the newest message is too large.
 */
export function modelHistory(messages: UIMessage[]): UIMessage[] {
  const kept: UIMessage[] = [];
  let total = 0;
  for (const message of messages.filter(({ role }) => role !== "system").reverse()) {
    const parts = boundParts(message);
    if (parts.length === 0) continue;
    total += JSON.stringify(parts).length;
    if (total > MAX_TOTAL_LENGTH || kept.length === MAX_MESSAGES) break;
    kept.unshift({ ...message, parts });
  }
  // Starts at a user message: providers reject a history that opens with a tool result.
  const start = kept.findIndex((message) => message.role === "user");
  return start < 0 ? [] : kept.slice(start);
}
