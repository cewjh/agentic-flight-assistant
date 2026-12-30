import { AIChatAgent, type OnChatMessageOptions } from "@cloudflare/ai-chat";
import { getAgentByName } from "agents";
import { convertToModelMessages, isStepCount, streamText, tool } from "ai";
import { MockLanguageModelV4, simulateReadableStream } from "ai/test";
import { z } from "zod";

/**
 * Pins how AI SDK approvals behave inside AIChatAgent, because the two docs disagree.
 * The real agent relies on every behaviour asserted in approval.test.ts.
 */
type Prompt = Parameters<MockLanguageModelV4["doStream"]>[0]["prompt"];
type StreamResult = Awaited<ReturnType<MockLanguageModelV4["doStream"]>>;
type Chunk = StreamResult["stream"] extends ReadableStream<infer T> ? T : never;
type ProbeEnv = { ProbeAgent: DurableObjectNamespace<ProbeAgent> };

const usage = {
  inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 1, text: 1, reasoning: 0 },
};

function lastUserText(prompt: Prompt): string {
  const message = prompt.findLast((m) => m.role === "user");
  const part =
    message?.role === "user" ? message.content.find((p) => p.type === "text") : undefined;
  return part?.type === "text" ? part.text : "";
}

/** Asks for the cancel tool after a user message, and answers in text after a tool result. */
function scriptedModel() {
  return new MockLanguageModelV4({
    doStream: async ({ prompt }) => {
      const last = prompt.at(-1);
      const chunks: Chunk[] =
        last?.role === "user"
          ? [
              { type: "stream-start", warnings: [] },
              {
                type: "tool-call",
                toolCallId: `call-${prompt.length}`,
                toolName: "cancel",
                input: JSON.stringify({ code: lastUserText(prompt) }),
              },
              {
                type: "finish",
                finishReason: { unified: "tool-calls", raw: undefined },
                usage,
              },
            ]
          : [
              { type: "stream-start", warnings: [] },
              { type: "text-start", id: "t" },
              { type: "text-delta", id: "t", delta: `after:${JSON.stringify(last)}` },
              { type: "text-end", id: "t" },
              {
                type: "finish",
                finishReason: { unified: "stop", raw: undefined },
                usage,
              },
            ];
      return { stream: simulateReadableStream({ chunks }) };
    },
  });
}

export class ProbeAgent extends AIChatAgent<Cloudflare.Env> {
  static override options = { sendIdentityOnConnect: false };

  private log(kind: string, callId: string) {
    this.sql`CREATE TABLE IF NOT EXISTS log (kind TEXT, call_id TEXT)`;
    this.sql`INSERT INTO log VALUES (${kind}, ${callId})`;
  }

  counts(): Record<string, number> {
    this.sql`CREATE TABLE IF NOT EXISTS log (kind TEXT, call_id TEXT)`;
    const rows = this.sql<{ kind: string; n: number }>`
      SELECT kind, COUNT(*) AS n FROM log GROUP BY kind`;
    return Object.fromEntries(rows.map((row) => [row.kind, row.n]));
  }

  async runTurn(text: string) {
    const { status } = await this.saveMessages((messages) => [
      ...messages,
      { id: crypto.randomUUID(), role: "user", parts: [{ type: "text", text }] },
    ]);
    return { status, messages: JSON.stringify(this.messages) };
  }

  override async onChatMessage(_onFinish: unknown, options?: OnChatMessageOptions) {
    const result = streamText({
      model: scriptedModel(),
      messages: await convertToModelMessages(this.messages),
      stopWhen: isStepCount(5),
      ...(options?.abortSignal ? { abortSignal: options.abortSignal } : {}),
      tools: {
        cancel: tool({
          inputSchema: z.object({ code: z.string() }),
          execute: async ({ code }, { toolCallId }) => {
            this.log("execute", toolCallId);
            if (code === "NOT-MINE") return { ok: false, code: "BOOKING_NOT_FOUND" };
            return { ok: true };
          },
        }),
      },
      toolApproval: {
        cancel: async ({ code }, { toolCallId }) => {
          this.log("prepare", toolCallId);
          const expiredSinceApproval = code === "EXPIRES" && (this.counts().prepare ?? 0) > 1;
          return code === "NOT-MINE" || expiredSinceApproval ? undefined : "user-approval";
        },
      },
    });
    return result.toUIMessageStreamResponse();
  }
}

export default {
  async fetch(request, env) {
    // The session header stands in for the cookie. The name in the URL is ignored on purpose.
    const session = request.headers.get("x-session");
    if (!session) return new Response("no session", { status: 401 });
    const agent = await getAgentByName(env.ProbeAgent, session);
    return agent.fetch(request);
  },
} satisfies ExportedHandler<ProbeEnv>;
