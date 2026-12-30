import { expect, test } from "vitest";
import { isSameOrigin, readToken, sessionCookie } from "../../../server/session/guest.ts";

const TOKEN = "a".repeat(43);
const request = (headers: Record<string, string>) =>
  new Request("https://demo.test/api/session", { headers });

test("the cookie is host-only, script-proof and lasts 7 days", () => {
  expect(sessionCookie(TOKEN)).toBe(
    `__Host-session=${TOKEN}; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=604800`,
  );
});

test("reads only a well-formed session cookie", () => {
  expect(readToken(request({ Cookie: `theme=dark; __Host-session=${TOKEN}` }))).toBe(TOKEN);
  expect(readToken(request({}))).toBeUndefined();
  expect(readToken(request({ Cookie: "__Host-session=short" }))).toBeUndefined();
  expect(readToken(request({ Cookie: `session=${TOKEN}` }))).toBeUndefined();
});

test("the origin must be present and equal to the request's own", () => {
  expect(isSameOrigin(request({ Origin: "https://demo.test" }))).toBe(true);
  for (const origin of ["https://evil.test", "http://demo.test", "null"]) {
    expect(isSameOrigin(request({ Origin: origin }))).toBe(false);
  }
  expect(isSameOrigin(request({}))).toBe(false);
});
