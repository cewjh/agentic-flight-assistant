import { describe, expect, test, vi } from "vitest";
import { verifyTurnstile } from "../../../server/session/turnstile.ts";

const answer = (body: unknown, status = 200) =>
  vi.fn<typeof fetch>(async () => new Response(JSON.stringify(body), { status }));

const verify = (fetch: typeof globalThis.fetch, token = "token", timeoutMs?: number) =>
  verifyTurnstile(token, { secret: "secret", remoteIp: "203.0.113.7", fetch, timeoutMs });

test("sends secret, token and client address to Siteverify", async () => {
  const fetch = answer({ success: true });

  expect(await verify(fetch)).toEqual({ ok: true, data: null });

  const [url, init] = fetch.mock.calls[0] ?? [];
  expect(url).toBe("https://challenges.cloudflare.com/turnstile/v0/siteverify");
  expect(init?.method).toBe("POST");
  expect(Object.fromEntries(init?.body as URLSearchParams)).toEqual({
    secret: "secret",
    response: "token",
    remoteip: "203.0.113.7",
  });
});

describe("never verifies without a clear yes", () => {
  test.each([
    ["a refused token", { success: false, "error-codes": ["invalid-input-response"] }, 200, false],
    ["a Siteverify error", { success: false, "error-codes": ["internal-error"] }, 200, true],
    ["a wrong secret", { success: false, "error-codes": ["invalid-input-secret"] }, 200, true],
    ["a success that is not true", { success: "true" }, 200, true],
    ["an empty answer", null, 200, true],
    ["an HTTP error", { success: true }, 500, true],
  ])("%s", async (_, body, status, retryable) => {
    expect(await verify(answer(body, status))).toMatchObject({
      ok: false,
      code: retryable ? "TURNSTILE_UNAVAILABLE" : "TURNSTILE_REJECTED",
      retryable,
    });
  });

  test("malformed JSON", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>(async () => new Response("<html>"));
    expect(await verify(fetch)).toMatchObject({ code: "TURNSTILE_UNAVAILABLE" });
  });

  test("a network failure", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>(async () => {
      throw new TypeError("fetch failed");
    });
    expect(await verify(fetch)).toMatchObject({ code: "TURNSTILE_UNAVAILABLE", retryable: true });
  });

  test("a timeout", async () => {
    const hangs = vi.fn<typeof globalThis.fetch>(
      (_, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => reject(init.signal?.reason));
        }),
    );
    expect(await verify(hangs, "token", 10)).toMatchObject({ code: "TURNSTILE_UNAVAILABLE" });
  });

  test("an empty or oversized token, without asking", async () => {
    const fetch = answer({ success: true });
    expect(await verify(fetch, "")).toMatchObject({ code: "TURNSTILE_REJECTED" });
    expect(await verify(fetch, "x".repeat(2049))).toMatchObject({ code: "TURNSTILE_REJECTED" });
    expect(fetch).not.toHaveBeenCalled();
  });
});
