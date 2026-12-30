import { createGoogle } from "@ai-sdk/google";
import type { LanguageModel } from "ai";

const MODEL_ID = "gemini-3.5-flash-lite";

/** `vite --mode fake` and tests use a scripted model. The production build does not contain it. */
export async function getModel(env: { GEMINI_API_KEY: string }): Promise<LanguageModel> {
  if (import.meta.env.MODE === "fake" || import.meta.env.MODE === "test") {
    const { fakeModel } = await import("./fake-model.ts");
    return fakeModel();
  }
  return createGoogle({ apiKey: env.GEMINI_API_KEY })(MODEL_ID);
}

/** Google recommends more than minimal thinking for agents that call tools. */
export const MODEL_OPTIONS = { google: { thinkingConfig: { thinkingLevel: "medium" } } } as const;
