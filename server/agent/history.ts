import type { UIMessage } from "ai";

const MAX_MESSAGES = 30;
const MAX_TEXT_LENGTH = 4000;

/**
 * The part of the conversation the model sees. The browser sends its own copy of the history, so
 * this also bounds what one message can cost: no system messages, no files, no endless text.
 */
export function modelHistory(messages: UIMessage[]): UIMessage[] {
  const recent = messages.filter((message) => message.role !== "system").slice(-MAX_MESSAGES);
  // Starts at a user message: providers reject a history that opens with a tool result.
  const start = recent.findIndex((message) => message.role === "user");
  return recent.slice(Math.max(start, 0)).map((message) => ({
    ...message,
    parts: message.parts
      .filter((part) => message.role !== "user" || part.type === "text")
      .map((part) =>
        part.type === "text" ? { ...part, text: part.text.slice(0, MAX_TEXT_LENGTH) } : part,
      ),
  }));
}
