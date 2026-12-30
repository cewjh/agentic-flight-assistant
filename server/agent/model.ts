import { createGoogle } from "@ai-sdk/google";
import {
  APICallError,
  type LanguageModel,
  type LanguageModelMiddleware,
  wrapLanguageModel,
} from "ai";
import { isDailyQuotaError } from "./errors.ts";

const MODEL_ID = "gemini-3.5-flash-lite";

/** The SDK retries every 429, but a used-up daily quota is not back a few seconds later. */
const noRetryOnDailyQuota: LanguageModelMiddleware = {
  wrapStream: async ({ doStream }) => {
    try {
      return await doStream();
    } catch (error) {
      if (!APICallError.isInstance(error) || !isDailyQuotaError(error)) throw error;
      const { message, url, requestBodyValues, statusCode, responseBody } = error;
      throw new APICallError({
        message,
        url,
        requestBodyValues,
        statusCode,
        responseBody,
        isRetryable: false,
      });
    }
  },
};

/** `vite --mode fake` and tests use a scripted model. The production build does not contain it. */
async function baseModel(env: { GEMINI_API_KEY: string }) {
  if (import.meta.env.MODE === "fake" || import.meta.env.MODE === "test") {
    const { fakeModel } = await import("./fake-model.ts");
    return fakeModel();
  }
  return createGoogle({ apiKey: env.GEMINI_API_KEY })(MODEL_ID);
}

export async function getModel(env: { GEMINI_API_KEY: string }): Promise<LanguageModel> {
  return wrapLanguageModel({ model: await baseModel(env), middleware: noRetryOnDailyQuota });
}

/** Google recommends more than minimal thinking for agents that call tools. */
export const MODEL_OPTIONS = { google: { thinkingConfig: { thinkingLevel: "medium" } } } as const;
