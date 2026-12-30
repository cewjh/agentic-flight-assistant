// A scripted model for tests and offline demos. It plays the main scenarios through the real tools.
import { APICallError } from "ai";
import { MockLanguageModelV4, simulateReadableStream } from "ai/test";

type CallOptions = Parameters<MockLanguageModelV4["doStream"]>[0];
type StreamResult = Awaited<ReturnType<MockLanguageModelV4["doStream"]>>;
type Chunk = StreamResult["stream"] extends ReadableStream<infer T> ? T : never;

type Step = { text: string } | { tool: string; input: object };
/** Results of the tools called since the last user message, oldest first. */
type ToolResults = { tool: string; output: { ok: boolean; data?: Record<string, never> } }[];
type Script = { when: RegExp; next: (results: ToolResults, text: string) => Step };

const usage = {
  inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 1, text: 1, reasoning: 0 },
};

const isoDate = (text: string) => /\d{4}-\d{2}-\d{2}/.exec(text)?.[0] ?? "";

const SCRIPTS: Script[] = [
  { when: /sonsuz/i, next: () => ({ tool: "list_my_bookings", input: {} }) },
  {
    when: /rötar/i,
    next: (results) => {
      if (results.length === 0) return { tool: "list_my_bookings", input: {} };
      if (results.length === 1) {
        const [booking] = (results[0]?.output.data?.bookings ?? []) as {
          flight: { flightNumber: string; departure: string };
        }[];
        if (!booking) return { text: "Yaklaşan bir biletiniz görünmüyor." };
        const { flightNumber, departure } = booking.flight;
        return { tool: "get_flight_status", input: { flightNumber, date: isoDate(departure) } };
      }
      return { text: "Uçuşunuz rötarlı görünüyor." };
    },
  },
  {
    when: /bilet/i,
    next: (results) =>
      results.length === 0
        ? { tool: "list_my_bookings", input: {} }
        : { text: results[0]?.output.ok ? "Biletleriniz burada." : "Biletlerinize ulaşamadım." },
  },
  {
    when: /uçuş/i,
    next: (results, text) =>
      results.length === 0
        ? {
            tool: "search_flights",
            input: { origin: "Akkıyı", destination: "İstanbul", date: isoDate(text) },
          }
        : { text: "Uygun uçuşlar burada." },
  },
];

function nextStep({ prompt, toolChoice }: CallOptions): Step {
  if (toolChoice?.type === "none") return { text: "Burada durup özetliyorum." };
  const lastUser = prompt.findLastIndex((message) => message.role === "user");
  const message = prompt[lastUser];
  const text =
    message?.role === "user"
      ? message.content.map((part) => (part.type === "text" ? part.text : "")).join(" ")
      : "";
  const results = prompt
    .slice(lastUser + 1)
    .flatMap((m) =>
      m.role === "tool"
        ? m.content.flatMap((part) =>
            part.type === "tool-result" && part.output.type === "json"
              ? [{ tool: part.toolName, output: part.output.value }]
              : [],
          )
        : [],
    ) as unknown as ToolResults;

  if (/kota/i.test(text)) {
    throw new APICallError({
      message: "quota",
      url: "https://model.test",
      requestBodyValues: {},
      statusCode: 429,
      responseBody: "GenerateRequestsPerDayPerProjectPerModel-FreeTier",
      isRetryable: false,
    });
  }
  const script = SCRIPTS.find(({ when }) => when.test(text));
  return script?.next(results, text) ?? { text: "Merhaba! Uçuşlarınızda yardımcı olabilirim." };
}

function chunksOf(step: Step): Chunk[] {
  if ("tool" in step) {
    return [
      { type: "stream-start", warnings: [] },
      {
        type: "tool-call",
        toolCallId: `fake-${crypto.randomUUID()}`,
        toolName: step.tool,
        input: JSON.stringify(step.input),
      },
      { type: "finish", finishReason: { unified: "tool-calls", raw: undefined }, usage },
    ];
  }
  return [
    { type: "stream-start", warnings: [] },
    { type: "text-start", id: "text" },
    ...(step.text.match(/\S+\s*/g) ?? []).map(
      (delta): Chunk => ({ type: "text-delta", id: "text", delta }),
    ),
    { type: "text-end", id: "text" },
    { type: "finish", finishReason: { unified: "stop", raw: undefined }, usage },
  ];
}

export function fakeModel() {
  // Slow enough in the browser to see the text arrive and to press stop.
  const chunkDelayInMs = import.meta.env.MODE === "fake" ? 60 : null;
  return new MockLanguageModelV4({
    doStream: async (options) => ({
      stream: simulateReadableStream({ chunks: chunksOf(nextStep(options)), chunkDelayInMs }),
    }),
  });
}
