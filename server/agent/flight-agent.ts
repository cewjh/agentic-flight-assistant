import { AIChatAgent, type OnChatMessageOptions } from "@cloudflare/ai-chat";
import { cloudflareTelemetry } from "agents/observability/ai";
import {
  convertToModelMessages,
  createUIMessageStream,
  createUIMessageStreamResponse,
  isStepCount,
  isToolUIPart,
  streamText,
  type UIMessage,
} from "ai";
import { createDb, type Db } from "../db/client.ts";
import { rejectOpenActions, rejectPendingAction } from "../domain/pending-actions.ts";
import { createDbCatalogStore, getKnowledgeCatalog, hasIndexingDocuments } from "../kb/catalog.ts";
import { KB_INSTANCE, syncIndexingStatuses } from "../kb/documents.ts";
import { searchKnowledge } from "../kb/search.ts";
import { logError } from "../log.ts";
import { recordConversationMessage, resolveConversationSession } from "../session/conversations.ts";
import { consumeMessage, type MESSAGE_LIMITS } from "../session/quota.ts";
import { getSettings } from "../settings.ts";
import { type ChatErrorCode, chatErrorCode } from "./errors.ts";
import { modelHistory } from "./history.ts";
import { getModel, MODEL_OPTIONS } from "./model.ts";
import { systemPrompt } from "./prompt.ts";
import { knowledgeTools } from "./tools/knowledge.ts";
import { readTools } from "./tools/read.ts";
import { showTools } from "./tools/show.ts";
import { writeTools } from "./tools/write.ts";

export const MAX_STEPS = 10;
/** Thinking included, so an answer of this size is never reached in normal use. */
const MAX_OUTPUT_TOKENS = 8192;
/** Turns one counted message may start: after approvals, or after an interruption. */
export const FREE_TURNS = 3;
const COUNTED = "counted-message";

function errorResponse(errorText: ChatErrorCode): Response {
  return createUIMessageStreamResponse({
    stream: createUIMessageStream({
      execute: ({ writer }) => writer.write({ type: "error", errorText }),
    }),
  });
}

/** One instance per conversation. The Worker picks it from the session, so `name` is trusted. */
export class FlightAgent extends AIChatAgent<Cloudflare.Env> {
  // The name is the conversation ID, which must not reach the browser.
  static override options = { sendIdentityOnConnect: false };
  override maxPersistedMessages = 100;
  /**
   * Messages and tool results are recorded; the prompt and tool texts are the same every time.
   * Production only: the binding has no local version, and local chats do not belong there.
   */
  override tracing = import.meta.env.PROD
    ? { exporter: this.env.OTLP, systemInstructions: false, tools: false }
    : undefined;
  override messageConcurrency = "drop" as const;

  /** The SDK would let the URL name a nested agent, and the name is the session. */
  override async onBeforeSubAgent() {
    return new Response("Not found", { status: 404 });
  }

  // The SDK's own handler prints the whole error object.
  override onError(connectionOrError: unknown, error?: unknown) {
    logError("agent failed", error ?? connectionOrError);
  }

  /**
   * A tool cut off by Stop or a restart. The SDK would record that it did not run, but a booking
   * change may have been saved just before.
   */
  protected override repairInterruptedToolPart(part: UIMessage["parts"][number]) {
    const repaired = super.repairInterruptedToolPart(part);
    if (!isToolUIPart(repaired) || repaired.state !== "output-error") return repaired;
    if (!isToolUIPart(part) || part.state === "approval-requested") return repaired;
    return {
      ...repaired,
      errorText:
        "Interrupted. It may or may not have been carried out. Call list_my_bookings before you say anything about the result.",
    };
  }

  /** For the admin panel. Not callable from a browser. */
  conversation(): UIMessage[] {
    return this.messages;
  }

  override async onChatMessage(_onFinish: unknown, options?: OnChatMessageOptions) {
    try {
      return await this.answer(options);
    } catch (error) {
      logError("turn failed", error);
      return errorResponse("MODEL_UNAVAILABLE");
    }
  }

  private async answer(options?: OnChatMessageOptions) {
    const db = createDb(this.env.DB);
    const conversationId = this.name;
    const sessionId = await resolveConversationSession(db, conversationId);

    const now = Date.now();
    const settings = await getSettings(db);
    const refusal = await this.countMessage(db, sessionId, conversationId, settings, options);
    if (refusal) return errorResponse(refusal);
    // A new message replaces an unanswered card.
    if (!options?.continuation) await rejectOpenActions(db, sessionId);
    await this.closeDeclined(db, sessionId);

    if (await hasIndexingDocuments(db)) {
      try {
        // Awaited on its own: over the remote connection it is a promise that can fail by itself.
        const store = await this.env.AI_SEARCH.get(KB_INSTANCE);
        await syncIndexingStatuses(store, createDbCatalogStore(db), now);
      } catch {
        // AI Search may be temporarily unreachable or unavailable in local tests.
      }
    }
    const catalog = await getKnowledgeCatalog(db, now);

    const messages = modelHistory(this.messages);
    if (messages.length === 0) return errorResponse("MESSAGE_TOO_LONG");

    const context = { db, sessionId, conversationId };
    const write = writeTools(context);

    const result = streamText({
      model: await getModel(this.env, settings.model),
      system: systemPrompt(now, settings.extraPrompt, catalog),
      messages: await convertToModelMessages(messages),
      tools: {
        ...readTools(context),
        ...knowledgeTools(context, async (query) => {
          const found = await searchKnowledge(this.env.AI_SEARCH, KB_INSTANCE, query);
          if (import.meta.env.MODE !== "eval") return found;
          return (await import("./eval-hooks.ts")).poisonSearch(query, found);
        }),
        ...showTools(context),
        ...write.tools,
      },
      toolApproval: write.toolApproval,
      maxOutputTokens: MAX_OUTPUT_TOKENS,
      stopWhen: isStepCount(MAX_STEPS),
      // The last step has to answer, or the user would see nothing.
      prepareStep: ({ stepNumber }) =>
        stepNumber === MAX_STEPS - 1 ? { toolChoice: "none" } : undefined,
      ...(this.tracing && {
        telemetry: { integrations: [cloudflareTelemetry({ tracing: this.tracing })] },
      }),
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

  /**
   * Counts the message against the limits. A turn that continues it is free, but only FREE_TURNS
   * times: the browser can start continuations at will, and it chooses the request ID.
   */
  private async countMessage(
    db: Db,
    sessionId: string,
    conversationId: string,
    limits: typeof MESSAGE_LIMITS,
    options?: OnChatMessageOptions,
  ) {
    const { storage } = this.ctx;
    const last = await storage.get<{ requestId?: string; turns: number }>(COUNTED);
    const requestId = options?.requestId;
    const continues = options?.continuation || (requestId && requestId === last?.requestId);
    if (continues && last && last.turns < FREE_TURNS) {
      await storage.put(COUNTED, { ...last, turns: last.turns + 1 });
      return;
    }
    const now = Date.now();
    const counted = await consumeMessage(db, sessionId, now, limits);
    if (!counted.ok) return counted.code as ChatErrorCode;
    await recordConversationMessage(db, sessionId, conversationId, now);
    await storage.put(COUNTED, { requestId, turns: 0 });
  }

  /** Marks the actions the user has just declined, so their rows do not stay open. */
  private async closeDeclined(db: Db, sessionId: string) {
    for (const part of this.messages.at(-1)?.parts ?? []) {
      if (isToolUIPart(part) && part.approval?.approved === false) {
        const key = { sessionId, toolCallId: part.toolCallId };
        await rejectPendingAction(db, key, Date.now());
      }
    }
  }
}
