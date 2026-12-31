// A scripted model for tests and offline demos. It plays the main scenarios through the real tools.
import { APICallError } from "ai";
import { MockLanguageModelV4, simulateReadableStream } from "ai/test";

type CallOptions = Parameters<MockLanguageModelV4["doStream"]>[0];
type StreamResult = Awaited<ReturnType<MockLanguageModelV4["doStream"]>>;
type Chunk = StreamResult["stream"] extends ReadableStream<infer T> ? T : never;

type Step = { text: string } | { tool: string; input: object };
/** Results of the tools called since the last user message, oldest first. */
/** `output` is null when the user declined the tool. */
type ToolResults = {
  tool: string;
  output: { ok: boolean; data?: Record<string, never> } | null;
}[];
type Script = { when: RegExp; next: (results: ToolResults, text: string) => Step };

const usage = {
  inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 1, text: 1, reasoning: 0 },
};

const isoDate = (text: string) => /\d{4}-\d{2}-\d{2}/.exec(text)?.[0] ?? "";

type Booking = { bookingCode: string; flight: { flightNumber: string; departure: string } };
const outputOf = (results: ToolResults, tool: string) =>
  results.find((result) => result.tool === tool)?.output?.data;
const firstBooking = (results: ToolResults) =>
  ((outputOf(results, "list_my_bookings")?.bookings ?? []) as Booking[])[0];
const firstFlightId = (results: ToolResults) =>
  ((outputOf(results, "search_flights")?.flights ?? []) as { flightId: string }[])[0]?.flightId ??
  "";
const search = (text: string): Step => ({
  tool: "search_flights",
  input: { origin: "İstanbul", destination: "Bodrum", date: isoDate(text) },
});
/** The last tool changed a booking, was refused, or was declined by the user. */
const outcome = (results: ToolResults): Step => {
  const output = results.at(-1)?.output;
  if (!output) return { text: "Tamam, hiçbir şeyi değiştirmedim." };
  return { text: output.ok ? "İşleminiz tamamlandı." : "Bu işlemi yapamadım." };
};

const modelError = (statusCode: number, responseBody: string) =>
  new APICallError({
    message: "scripted failure",
    url: "https://model.test",
    requestBodyValues: {},
    statusCode,
    responseBody,
    isRetryable: false,
  });

const SCRIPTS: Script[] = [
  {
    // "ABC234 iptal" tries that code; otherwise the first upcoming booking.
    when: /iptal|iade/i,
    next: (results, text) => {
      if (results.at(-1)?.tool === "cancel_booking") {
        // "kesinti" loses the model right after the change.
        if (/kesinti/i.test(text)) throw modelError(503, "unavailable");
        return outcome(results);
      }
      const code = /\b[A-Z2-9]{6}\b/.exec(text)?.[0];
      if (!code && results.length === 0) return { tool: "list_my_bookings", input: {} };
      const bookingCode = code ?? firstBooking(results)?.bookingCode;
      if (!bookingCode) return { text: "Yaklaşan bir biletiniz görünmüyor." };
      return { tool: "cancel_booking", input: { bookingCode } };
    },
  },
  {
    when: /satın al/i,
    next: (results, text) => {
      if (results.length === 0) return search(text);
      if (results.length > 1) return outcome(results);
      const flightId = firstFlightId(results);
      const input = { flightId, fareType: "basic", passengerName: "Test Yolcu" };
      return { tool: "book_flight", input };
    },
  },
  {
    when: /değiştir/i,
    next: (results, text) => {
      if (results.length === 0) return { tool: "list_my_bookings", input: {} };
      if (results.length === 1) return search(text);
      if (results.length > 2) return outcome(results);
      const bookingCode = firstBooking(results)?.bookingCode ?? "";
      const input = { bookingCode, newFlightId: firstFlightId(results) };
      return { tool: "change_booking_date", input };
    },
  },
  { when: /sonsuz/i, next: () => ({ tool: "list_my_bookings", input: {} }) },
  {
    when: /rötar/i,
    next: (results) => {
      if (results.length === 0) return { tool: "list_my_bookings", input: {} };
      if (results.length === 1) {
        const booking = firstBooking(results);
        if (!booking) return { text: "Yaklaşan bir biletiniz görünmüyor." };
        const { flightNumber, departure } = booking.flight;
        return { tool: "get_flight_status", input: { flightNumber, date: isoDate(departure) } };
      }
      return { text: "Uçuşunuz rötarlı görünüyor." };
    },
  },
  {
    when: /karşılaştır/i,
    next: (results, text) => {
      if (results.length === 0) return search(text);
      if (results.length === 1) {
        const found = outputOf(results, "search_flights")?.flights as
          | { flightId: string }[]
          | undefined;
        const flightIds = (found ?? []).slice(0, 3).map((flight) => flight.flightId);
        // "bozuk" sends a layout that points to a missing element.
        const children = /bozuk/i.test(text) ? ["missing"] : ["best", "table"];
        const elements = [
          { id: "page", type: "Stack", children },
          { id: "best", type: "Highlight", props: { by: "cheapestBasic" } },
          {
            id: "table",
            type: "Table",
            props: { rows: ["departure", "basicPrice", "flexPrice"], price: "1 TL" },
          },
        ];
        return { tool: "show_comparison", input: { flightIds, root: "page", elements } };
      }
      return { text: "Farkları yan yana koydum." };
    },
  },
  {
    when: /bagaj/i,
    next: (results) => {
      if (results.length === 0) return { tool: "search_knowledge", input: { query: "bagaj" } };
      return {
        text: results[0]?.output?.ok
          ? "Bagaj kurallarını buldum."
          : "Bagaj kurallarına şu an ulaşamıyorum.",
      };
    },
  },
  {
    when: /bilet/i,
    next: (results) =>
      results.length === 0
        ? { tool: "list_my_bookings", input: {} }
        : { text: results[0]?.output?.ok ? "Biletleriniz burada." : "Biletlerinize ulaşamadım." },
  },
  {
    when: /uçuş/i,
    next: (results, text) =>
      results.length === 0 ? search(text) : { text: "Uygun uçuşlar burada." },
  },
];

function nextStep({ prompt, toolChoice, maxOutputTokens, abortSignal }: CallOptions): Step {
  if (toolChoice?.type === "none") return { text: "Burada durup özetliyorum." };
  const lastUser = prompt.findLastIndex((message) => message.role === "user");
  const message = prompt[lastUser];
  const text =
    message?.role === "user"
      ? message.content.map((part) => (part.type === "text" ? part.text : "")).join(" ")
      : "";
  const results = prompt.slice(lastUser + 1).flatMap((m) =>
    m.role === "tool"
      ? m.content.flatMap((part) =>
          part.type === "tool-result"
            ? [
                {
                  tool: part.toolName,
                  output: part.output.type === "json" ? part.output.value : null,
                },
              ]
            : [],
        )
      : [],
  ) as unknown as ToolResults;

  if (/ayarlar/i.test(text)) {
    const system = prompt.find((m) => m.role === "system")?.content ?? "";
    const notes = system.split("The rules above win over them.")[1] ?? "";
    return { text: `limit=${maxOutputTokens} hasAbort=${Boolean(abortSignal)}${notes}` };
  }
  if (/katalog/i.test(text)) {
    const system = prompt.find((m) => m.role === "system")?.content ?? "";
    const match = /<knowledge_catalog>[\s\S]*?<\/knowledge_catalog>/.exec(system);
    return { text: match?.[0] ?? "EMPTY" };
  }
  if (/kota/i.test(text)) {
    throw modelError(429, "GenerateRequestsPerDayPerProjectPerModel-FreeTier");
  }
  // Leaves time to press stop.
  if (/uzun/i.test(text)) return { text: "Uzun bir cevap. ".repeat(40) };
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
