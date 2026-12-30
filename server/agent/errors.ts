import { APICallError, InvalidToolInputError, NoSuchToolError, RetryError } from "ai";

/** Codes the chat UI turns into Turkish text. Provider messages never reach the browser. */
export type ChatErrorCode =
  | "SESSION_LIMIT_REACHED"
  | "SITE_LIMIT_REACHED"
  | "UNAUTHENTICATED"
  | "MODEL_BUSY"
  | "MODEL_QUOTA_EXHAUSTED"
  | "MODEL_UNAVAILABLE"
  | "TOOL_ERROR";

export function chatErrorCode(error: unknown): ChatErrorCode {
  if (InvalidToolInputError.isInstance(error) || NoSuchToolError.isInstance(error)) {
    return "TOOL_ERROR";
  }
  const cause = RetryError.isInstance(error) ? error.lastError : error;
  if (APICallError.isInstance(cause) && cause.statusCode === 429) {
    // Google names the exceeded quota, for example "GenerateRequestsPerDayPerProjectPerModel".
    return /PerDay/i.test(cause.responseBody ?? "") ? "MODEL_QUOTA_EXHAUSTED" : "MODEL_BUSY";
  }
  return "MODEL_UNAVAILABLE";
}
