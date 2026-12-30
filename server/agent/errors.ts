import {
  APICallError,
  InvalidToolInputError,
  NoSuchToolError,
  RetryError,
  StreamProviderError,
} from "ai";

/** Codes the chat UI turns into Turkish text. Provider messages never reach the browser. */
export type ChatErrorCode =
  | "SESSION_LIMIT_REACHED"
  | "SITE_LIMIT_REACHED"
  | "UNAUTHENTICATED"
  | "MESSAGE_TOO_LONG"
  | "MODEL_BUSY"
  | "MODEL_QUOTA_EXHAUSTED"
  | "MODEL_UNAVAILABLE"
  | "TOOL_ERROR";

/**
 * Google names the exceeded quota, for example "GenerateRequestsPerDayPerProjectPerModel". AI
 * Gateway answers "Spending limit exceeded" once the daily budget is used up.
 */
const DAILY_LIMIT = /PerDay|spending limit exceeded/i;
export function isDailyQuotaError(error: unknown): boolean {
  if (APICallError.isInstance(error)) {
    return error.statusCode === 429 && DAILY_LIMIT.test(error.responseBody ?? "");
  }
  // A limit that is hit after the answer has started.
  return (
    StreamProviderError.isInstance(error) &&
    error.statusCode === 429 &&
    DAILY_LIMIT.test(JSON.stringify(error.data ?? ""))
  );
}

export function chatErrorCode(error: unknown): ChatErrorCode {
  if (InvalidToolInputError.isInstance(error) || NoSuchToolError.isInstance(error)) {
    return "TOOL_ERROR";
  }
  const cause = RetryError.isInstance(error) ? error.lastError : error;
  if (isDailyQuotaError(cause)) return "MODEL_QUOTA_EXHAUSTED";
  const limited = APICallError.isInstance(cause) || StreamProviderError.isInstance(cause);
  return limited && cause.statusCode === 429 ? "MODEL_BUSY" : "MODEL_UNAVAILABLE";
}
