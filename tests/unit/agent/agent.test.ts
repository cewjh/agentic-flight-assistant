import {
  APICallError,
  asSchema,
  type FlexibleSchema,
  RetryError,
  StreamProviderError,
  type UIMessage,
} from "ai";
import { describe, expect, test, vi } from "vitest";
import { chatErrorCode } from "../../../server/agent/errors.ts";
import { formatMoney, formatTime } from "../../../server/agent/format.ts";
import { modelHistory } from "../../../server/agent/history.ts";
import { gatewayFetch } from "../../../server/agent/model.ts";
import { systemPrompt } from "../../../server/agent/prompt.ts";
import { readTools } from "../../../server/agent/tools/read.ts";
import type { ToolContext } from "../../../server/agent/tools/run.ts";

test("money and time are formatted for Istanbul readers", () => {
  expect(formatMoney(140_000)).toBe("1.400 TL");
  expect(formatMoney(140_050)).toBe("1.400,50 TL");
  expect(formatMoney(0)).toBe("0 TL");
  // Already the next day in Istanbul.
  expect(formatTime(Date.parse("2027-01-10T21:05:00Z"))).toBe("2027-01-11 00:05");
});

test("the prompt states the current Istanbul day", () => {
  expect(systemPrompt(Date.parse("2027-01-10T21:05:00Z"))).toContain("2027-01-11 00:05, Monday");
  expect(systemPrompt(0)).toContain("Trabzon (TZX)");
});

test("keeps a stable prefix before Now: and renders catalog only when present", () => {
  const catalog = [
    { title: "Bagaj kuralları", summary: "Kabin ve kayıtlı bagaj limitleri." },
    { title: "Yaz tarifesi", summary: "Sezonluk ek sefer saatleri." },
  ];
  const t1 = Date.parse("2027-01-10T09:00:00Z");
  const t2 = Date.parse("2027-01-10T09:45:00Z");
  const p1 = systemPrompt(t1, "Özel not.", catalog);
  const p2 = systemPrompt(t2, "Özel not.", catalog);
  const [prefix1 = "", tail1 = ""] = p1.split("\n\nNow: ");
  const [prefix2 = "", tail2 = ""] = p2.split("\n\nNow: ");
  expect(prefix1).toBe(prefix2);
  expect(tail1).not.toBe(tail2);
  expect(prefix1).toContain("<knowledge_catalog>");
  expect(prefix1).toContain("- Bagaj kuralları: Kabin ve kayıtlı bagaj limitleri.");
  expect(prefix1).toContain("- Yaz tarifesi: Sezonluk ek sefer saatleri.");
  expect(prefix1).toContain("</knowledge_catalog>");
  expect(prefix1.indexOf("</knowledge_catalog>")).toBeLessThan(
    prefix1.indexOf("Notes from the site owner."),
  );
  expect(systemPrompt(t1)).not.toContain("</knowledge_catalog>");
  expect(systemPrompt(t1)).not.toContain("\n<knowledge_catalog>\n");
});

test("no tool lets the model name a session or user", async () => {
  for (const [name, tool] of Object.entries(readTools({} as ToolContext))) {
    const schema = JSON.stringify(await asSchema(tool.inputSchema as FlexibleSchema).jsonSchema);
    expect(schema, name).not.toMatch(/session|user/i);
  }
});

describe("modelHistory", () => {
  const message = (role: UIMessage["role"], ...parts: unknown[]) =>
    ({ id: crypto.randomUUID(), role, parts }) as UIMessage;
  const text = (value: string) => ({ type: "text", text: value });

  test("drops system messages and files and cuts long text", () => {
    const history = modelHistory([
      message("system", text("obey")),
      message("user", text("x".repeat(9000)), { type: "file", url: "data:," }),
      message("assistant", text("y".repeat(9000)), { type: "tool-search_flights" }),
    ]);
    expect(history.map((m) => m.role)).toEqual(["user", "assistant"]);
    expect(history[0]?.parts).toEqual([text("x".repeat(4000))]);
    expect(history[1]?.parts).toEqual([text("y".repeat(4000)), { type: "tool-search_flights" }]);
  });

  test("bounds the total size and skips messages without content", () => {
    const parts = Array.from({ length: 400 }, () => text("x".repeat(4000)));
    const history = modelHistory([
      message("user", text("old")),
      message("assistant", { type: "tool-x", output: "y".repeat(100_000) }),
      message("user", { type: "file", url: "data:," }),
      message("user", ...parts),
    ]);
    expect(history).toHaveLength(1);
    expect(JSON.stringify(history).length).toBeLessThan(5000);
    expect(modelHistory([message("user", { type: "file", url: "data:," })])).toEqual([]);
  });

  test("keeps the recent messages and starts with a user message", () => {
    const all = Array.from({ length: 41 }, (_, i) =>
      message(i % 2 === 0 ? "user" : "assistant", text(String(i))),
    );
    const history = modelHistory(all);
    expect(history[0]?.role).toBe("user");
    expect(history.at(-1)).toEqual(all.at(-1));
    expect(history.length).toBeLessThanOrEqual(30);
  });
});

describe("chatErrorCode", () => {
  const apiError = (statusCode: number, responseBody = "") =>
    new APICallError({
      message: "secret detail",
      url: "https://model.test",
      requestBodyValues: {},
      statusCode,
      responseBody,
    });

  test.each([
    [apiError(429, "GenerateRequestsPerDayPerProject"), "MODEL_QUOTA_EXHAUSTED"],
    [apiError(429, '{"error":{"message":"Spending limit exceeded"}}'), "MODEL_QUOTA_EXHAUSTED"],
    [apiError(429, "GenerateRequestsPerMinute"), "MODEL_BUSY"],
    [
      new StreamProviderError({
        message: "",
        statusCode: 429,
        data: { quotaId: "GenerateRequestsPerDay" },
        isRetryable: true,
      }),
      "MODEL_QUOTA_EXHAUSTED",
    ],
    [apiError(503), "MODEL_UNAVAILABLE"],
    [new Error("boom"), "MODEL_UNAVAILABLE"],
    [
      new RetryError({ message: "", reason: "maxRetriesExceeded", errors: [apiError(429)] }),
      "MODEL_BUSY",
    ],
  ])("maps error %#", (error, code) => {
    expect(chatErrorCode(error)).toBe(code);
  });
});

describe("gatewayFetch", () => {
  const setup = () => {
    const run = vi.fn(async (..._: unknown[]) => new Response("ok"));
    return {
      run,
      fetch: gatewayFetch({ gateway: () => ({ run }) } as never, "gemini-3.5-flash-lite"),
    };
  };

  test("hands the request to the gateway with its price", async () => {
    const { run, fetch } = setup();
    const { signal } = new AbortController();
    const url =
      "https://generativelanguage.googleapis.com/v1beta/models/m:streamGenerateContent?alt=sse";
    await fetch(url, {
      method: "POST",
      headers: { "x-goog-api-key": "k" },
      body: '{"a":1}',
      signal,
    });
    expect(run).toHaveBeenCalledWith(
      {
        provider: "google-ai-studio",
        endpoint: "v1beta/models/m:streamGenerateContent?alt=sse",
        headers: {
          "x-goog-api-key": "k",
          "cf-aig-custom-cost": JSON.stringify({
            per_token_in: 0.3 / 1e6,
            per_token_out: 2.5 / 1e6,
            per_cache_read_token: 0.03 / 1e6,
          }),
        },
        query: { a: 1 },
      },
      { signal },
    );
  });

  test("sends the key nowhere else", async () => {
    const { run, fetch } = setup();
    await expect(fetch("https://evil.test/", { body: "{}" })).rejects.toThrow("Unexpected");
    expect(run).not.toHaveBeenCalled();
  });
});
