import { createGoogle } from "@ai-sdk/google";
import {
  APICallError,
  type LanguageModel,
  type LanguageModelMiddleware,
  wrapLanguageModel,
} from "ai";
import { isDailyQuotaError } from "./errors.ts";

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

/** The gateway in the Cloudflare account. Its policy caps what the model may cost per day. */
const GATEWAY = "flight-assistant";
const GOOGLE = "https://generativelanguage.googleapis.com/";

/** Sends Google's requests through AI Gateway. The binding signs them, so no gateway token exists. */
export function gatewayFetch(ai: Pick<Ai, "gateway">): typeof fetch {
  return async (input, init) => {
    const url = String(input);
    if (!url.startsWith(GOOGLE)) throw new Error("Unexpected model address");
    return ai.gateway(GATEWAY).run(
      {
        provider: "google-ai-studio",
        endpoint: url.slice(GOOGLE.length),
        headers: Object.fromEntries(new Headers(init?.headers)),
        query: JSON.parse(String(init?.body)),
      },
      init?.signal ? { signal: init.signal } : {},
    );
  };
}

type ModelEnv = { GEMINI_API_KEY: string; AI: Ai };

/** `vite --mode fake` and tests use a scripted model. The production build does not contain it. */
async function baseModel(env: ModelEnv, modelId: string) {
  if (import.meta.env.MODE === "fake" || import.meta.env.MODE === "test") {
    const { fakeModel } = await import("./fake-model.ts");
    return fakeModel();
  }
  return createGoogle({
    apiKey: env.GEMINI_API_KEY,
    // Development and evals call Google directly with the free key.
    ...(import.meta.env.PROD && { fetch: gatewayFetch(env.AI) }),
  })(modelId);
}

export async function getModel(env: ModelEnv, modelId: string): Promise<LanguageModel> {
  const model = await baseModel(env, modelId);
  return wrapLanguageModel({ model, middleware: noRetryOnDailyQuota });
}

/** Measured with the evals: `low` is a second faster, but made mistakes that `medium` did not. */
export const MODEL_OPTIONS = { google: { thinkingConfig: { thinkingLevel: "medium" } } } as const;
