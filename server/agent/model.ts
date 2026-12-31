import { createGoogle } from "@ai-sdk/google";
import {
  APICallError,
  type LanguageModel,
  type LanguageModelMiddleware,
  wrapLanguageModel,
} from "ai";
import type { Model } from "../settings.ts";
import { isDailyQuotaError } from "./errors.ts";

/** The SDK retries every 429, but a used-up daily quota is not back a few seconds later. */
function rethrowIfDailyQuota(error: unknown): never {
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

const noRetryOnDailyQuota: LanguageModelMiddleware = {
  wrapGenerate: async ({ doGenerate }) => {
    try {
      return await doGenerate();
    } catch (error) {
      rethrowIfDailyQuota(error);
    }
  },
  wrapStream: async ({ doStream }) => {
    try {
      return await doStream();
    } catch (error) {
      rethrowIfDailyQuota(error);
    }
  },
};

/** The gateway in the Cloudflare account. Its policy caps what the model may cost per day. */
const GATEWAY = "flight-assistant";
const GOOGLE = "https://generativelanguage.googleapis.com/";

/**
 * Google's prices in dollars per million tokens. AI Gateway does not know them for this provider,
 * and a request without a price would not count towards the budget. For Gemini 3.8 Flash these are
 * the prices from January 2027.
 */
const PRICES: Record<Model, { input: number; output: number; cached: number }> = {
  "gemini-3.5-flash-lite": { input: 0.3, output: 2.5, cached: 0.03 },
  "gemini-3.8-flash": { input: 1.5, output: 7.5, cached: 0.15 },
};

/** Sends Google's requests through AI Gateway. The binding signs them, so no gateway token exists. */
export function gatewayFetch(ai: Pick<Ai, "gateway">, modelId: Model): typeof fetch {
  const price = PRICES[modelId];
  const cost = JSON.stringify({
    per_token_in: price.input / 1e6,
    per_token_out: price.output / 1e6,
    per_cache_read_token: price.cached / 1e6,
  });
  return async (input, init) => {
    const url = String(input);
    if (!url.startsWith(GOOGLE)) throw new Error("Unexpected model address");
    return ai.gateway(GATEWAY).run(
      {
        provider: "google-ai-studio",
        endpoint: url.slice(GOOGLE.length),
        headers: {
          ...Object.fromEntries(new Headers(init?.headers)),
          "cf-aig-custom-cost": cost,
        },
        query: JSON.parse(String(init?.body)),
      },
      init?.signal ? { signal: init.signal } : {},
    );
  };
}

type ModelEnv = { GEMINI_API_KEY: string; AI: Ai };

/** `vite --mode fake` and tests use a scripted model. The production build does not contain it. */
async function baseModel(env: ModelEnv, modelId: Model) {
  if (import.meta.env.MODE === "fake" || import.meta.env.MODE === "test") {
    const { fakeModel } = await import("./fake-model.ts");
    return fakeModel();
  }
  return createGoogle({
    apiKey: env.GEMINI_API_KEY,
    // Development and evals call Google directly with the free key.
    ...(import.meta.env.PROD && { fetch: gatewayFetch(env.AI, modelId) }),
  })(modelId);
}

export async function getModel(env: ModelEnv, modelId: Model): Promise<LanguageModel> {
  const model = await baseModel(env, modelId);
  return wrapLanguageModel({ model, middleware: noRetryOnDailyQuota });
}

/** Measured with the evals: `low` is a second faster, but made mistakes that `medium` did not. */
export const MODEL_OPTIONS = { google: { thinkingConfig: { thinkingLevel: "medium" } } } as const;
