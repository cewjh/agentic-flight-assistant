import { AIChatAgent, type OnChatMessageOptions } from "@cloudflare/ai-chat";
import {
  convertToModelMessages,
  createUIMessageStream,
  createUIMessageStreamResponse,
  isStepCount,
  streamText,
} from "ai";
import { createDb } from "../db/client.ts";
import { logError } from "../log.ts";
import { consumeMessage } from "../session/quota.ts";
import { type ChatErrorCode, chatErrorCode } from "./errors.ts";
import { modelHistory } from "./history.ts";
import { getModel, MODEL_OPTIONS } from "./model.ts";
import { systemPrompt } from "./prompt.ts";
import { readTools } from "./tools/read.ts";

export const MAX_STEPS = 10;

function errorResponse(errorText: ChatErrorCode): Response {
  return createUIMessageStreamResponse({
    stream: createUIMessageStream({
      execute: ({ writer }) => writer.write({ type: "error", errorText }),
    }),
  });
}

/** One instance per guest session. The Worker picks it from the cookie, so `name` is trusted. */
export class FlightAgent extends AIChatAgent<Cloudflare.Env> {
  // The name is the session ID, which must not reach the browser.
  static override options = { sendIdentityOnConnect: false };
  override maxPersistedMessages = 100;
  override messageConcurrency = "drop" as const;

  override async onChatMessage(_onFinish: unknown, options?: OnChatMessageOptions) {
    const db = createDb(this.env.DB);
    const sessionId = this.name;

    // The turn goes on after an approval or an interruption, which is not a new message.
    if (!options?.continuation) {
      const counted = await consumeMessage(db, sessionId, Date.now());
      if (!counted.ok) return errorResponse(counted.code as ChatErrorCode);
    }

    const result = streamText({
      model: await getModel(this.env),
      system: systemPrompt(Date.now()),
      messages: await convertToModelMessages(modelHistory(this.messages)),
      tools: readTools({ db, sessionId }),
      stopWhen: isStepCount(MAX_STEPS),
      // The last step has to answer, or the user would see nothing.
      prepareStep: ({ stepNumber }) =>
        stepNumber === MAX_STEPS - 1 ? { toolChoice: "none" } : undefined,
      maxRetries: 2,
      streamRetries: 1,
      providerOptions: MODEL_OPTIONS,
      ...(options?.abortSignal && { abortSignal: options.abortSignal }),
      onError: ({ error }) => {
        logError("model call failed", error, { code: chatErrorCode(error) });
      },
    });
    return result.toUIMessageStreamResponse({ sendReasoning: false, onError: chatErrorCode });
  }
}
