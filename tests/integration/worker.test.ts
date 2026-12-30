import { env } from "cloudflare:workers";
import { expect, test } from "vitest";

test("runs inside the Workers runtime", () => {
  expect(navigator.userAgent).toBe("Cloudflare-Workers");
  expect(env).toBeDefined();
});
