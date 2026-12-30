import { APICallError } from "ai";
import { DrizzleQueryError } from "drizzle-orm/errors";
import { expect, test } from "vitest";
import { describeError } from "../../server/log.ts";

test("database errors are logged without the bound values", () => {
  const error = new DrizzleQueryError(
    "insert into bookings",
    ["Ayşe Yılmaz"],
    new Error("UNIQUE constraint failed: bookings.code"),
  );
  const logged = JSON.stringify(describeError(error));
  expect(logged).not.toContain("Ayşe");
  expect(logged).toContain("UNIQUE constraint failed");
});

test("model errors are logged without the conversation", () => {
  const error = new APICallError({
    message: "Service unavailable",
    url: "https://model.test",
    requestBodyValues: { contents: "private question" },
    responseBody: "private answer",
    statusCode: 503,
  });
  const logged = JSON.stringify(describeError(error));
  expect(logged).not.toContain("private");
  expect(logged).toContain("503");
});
