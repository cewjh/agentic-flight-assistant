// Gets the browser a guest session. Turnstile runs only for visitors who have none yet.
type Turnstile = {
  render: (
    container: HTMLElement,
    options: {
      sitekey: string;
      language: string;
      appearance: "interaction-only";
      theme: "light";
      callback: (token: string) => void;
      "before-interactive-callback": () => void;
      "after-interactive-callback": () => void;
      "error-callback": () => void;
    },
  ) => string;
  remove: (widgetId: string) => void;
};
declare global {
  interface Window {
    turnstile?: Turnstile;
  }
}

const SCRIPT = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";

let script: Promise<void> | undefined;

async function loadTurnstile(): Promise<Turnstile> {
  script ??= new Promise((resolve, reject) => {
    const element = document.createElement("script");
    element.src = SCRIPT;
    element.onload = () => resolve();
    element.onerror = () => {
      element.remove();
      script = undefined;
      reject(new Error("Turnstile did not load."));
    };
    document.head.appendChild(element);
  });
  await script;
  if (!window.turnstile) throw new Error("Turnstile is missing.");
  return window.turnstile;
}

async function solve(
  container: HTMLElement,
  sitekey: string,
  signal: AbortSignal,
  onWaiting: (forVisitor: boolean) => void,
): Promise<string> {
  const turnstile = await loadTurnstile();
  signal.throwIfAborted();
  let id: string | undefined;
  try {
    return await new Promise<string>((resolve, reject) => {
      signal.addEventListener("abort", () => reject(signal.reason));
      id = turnstile.render(container, {
        sitekey,
        language: "tr",
        // Visible only when the visitor has to do something.
        appearance: "interaction-only",
        theme: "light",
        callback: resolve,
        "before-interactive-callback": () => onWaiting(true),
        "after-interactive-callback": () => onWaiting(false),
        "error-callback": () => reject(new Error("Turnstile failed.")),
      });
    });
  } finally {
    if (id) turnstile.remove(id);
  }
}

async function sessionState(signal?: AbortSignal) {
  const response = await fetch("/api/session", { signal });
  if (!response.ok) throw new Error(`Session check failed: ${response.status}`);
  return ((await response.json()) as { data: { active: boolean; siteKey: string } }).data;
}

/** True only when the server says so. While it cannot be reached, nothing is known. */
export const isSessionGone = () =>
  sessionState().then(
    ({ active }) => !active,
    () => false,
  );

/**
 * Resolves once the browser has a session cookie. `isNew` tells whether it was created now. Abort
 * it when the panel closes, or the next one would find its container taken. `onWaiting` tells when
 * the visitor has to tick the box.
 */
export async function ensureSession(
  container: HTMLElement,
  signal: AbortSignal,
  onWaiting: (forVisitor: boolean) => void,
): Promise<{ isNew: boolean }> {
  const { active, siteKey } = await sessionState(signal);
  if (active) return { isNew: false };

  const turnstileToken = await solve(container, siteKey, signal, onWaiting);
  const created = await fetch("/api/session", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ turnstileToken }),
  });
  if (!created.ok) throw new Error(`Session was not created: ${created.status}`);
  return { isNew: true };
}

/** Switches the session to a fresh conversation without clearing prior history or bookings. */
export async function startNewConversation(): Promise<"ok" | "expired" | "failed"> {
  try {
    const response = await fetch("/api/conversations", { method: "POST" });
    if (response.status === 401) return "expired";
    return response.ok ? "ok" : "failed";
  } catch {
    return "failed";
  }
}
