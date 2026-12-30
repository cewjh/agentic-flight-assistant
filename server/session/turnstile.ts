import { fail, ok, type Result } from "../domain/result.ts";

const SITEVERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify";
const TIMEOUT_MS = 5000;
/** Tokens are documented to be at most this long. */
const MAX_TOKEN_LENGTH = 2048;

export type TurnstileOptions = {
  secret: string;
  remoteIp: string | null;
  fetch: typeof fetch;
  timeoutMs?: number;
};

const unavailable = () =>
  fail("TURNSTILE_UNAVAILABLE", "The verification service did not answer.", { retryable: true });
const rejected = () => fail("TURNSTILE_REJECTED", "Verification failed.");

/** Anything other than a clear yes from Siteverify counts as not verified. */
export async function verifyTurnstile(
  token: string,
  { secret, remoteIp, fetch, timeoutMs = TIMEOUT_MS }: TurnstileOptions,
): Promise<Result<null>> {
  if (!token || token.length > MAX_TOKEN_LENGTH) return rejected();

  const body = new URLSearchParams({ secret, response: token });
  if (remoteIp) body.set("remoteip", remoteIp);
  let answer: unknown;
  try {
    const response = await fetch(SITEVERIFY_URL, {
      method: "POST",
      body,
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!response.ok) return unavailable();
    answer = await response.json();
  } catch {
    return unavailable();
  }

  const { success, "error-codes": errors } = (answer ?? {}) as Record<string, unknown>;
  if (success === true) return ok(null);
  if (success !== false) return unavailable();
  const codes: unknown[] = Array.isArray(errors) ? errors : [];
  if (codes.some((code) => String(code).endsWith("-input-secret"))) {
    console.error("turnstile secret is missing or wrong");
    return unavailable();
  }
  return codes.includes("internal-error") ? unavailable() : rejected();
}
