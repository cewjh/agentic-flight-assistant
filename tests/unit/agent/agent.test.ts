import { APICallError, asSchema, type FlexibleSchema, RetryError, type UIMessage } from "ai";
import { describe, expect, test } from "vitest";
import { chatErrorCode } from "../../../server/agent/errors.ts";
import { formatMoney, formatTime } from "../../../server/agent/format.ts";
import { modelHistory } from "../../../server/agent/history.ts";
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
    [apiError(429, "GenerateRequestsPerMinute"), "MODEL_BUSY"],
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
