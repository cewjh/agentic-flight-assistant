// Gets the browser a guest session. Turnstile runs only for visitors who have none yet.
type Turnstile = {
  render: (
    container: HTMLElement,
    options: {
      sitekey: string;
      language: string;
      appearance: "interaction-only";
      callback: (token: string) => void;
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

async function loadTurnstile(): Promise<Turnstile> {
  if (!window.turnstile) {
    await new Promise<void>((resolve, reject) => {
      const script = document.createElement("script");
      script.src = SCRIPT;
      script.onload = () => resolve();
      script.onerror = () => {
        script.remove();
        reject(new Error("Turnstile did not load."));
      };
      document.head.appendChild(script);
    });
  }
  if (!window.turnstile) throw new Error("Turnstile is missing.");
  return window.turnstile;
}

async function solve(container: HTMLElement, sitekey: string): Promise<string> {
  const turnstile = await loadTurnstile();
  let id: string | undefined;
  try {
    return await new Promise<string>((resolve, reject) => {
      id = turnstile.render(container, {
        sitekey,
        language: "tr",
        // Visible only when the visitor has to do something.
        appearance: "interaction-only",
        callback: resolve,
        "error-callback": () => reject(new Error("Turnstile failed.")),
      });
    });
  } finally {
    if (id) turnstile.remove(id);
  }
}

/** Resolves once the browser has a session cookie. `isNew` tells whether it was created now. */
export async function ensureSession(container: HTMLElement): Promise<{ isNew: boolean }> {
  const state = await fetch("/api/session");
  if (!state.ok) throw new Error(`Session check failed: ${state.status}`);
  const { data } = (await state.json()) as { data: { active: boolean; siteKey: string } };
  if (data.active) return { isNew: false };

  const turnstileToken = await solve(container, data.siteKey);
  const created = await fetch("/api/session", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ turnstileToken }),
  });
  if (!created.ok) throw new Error(`Session was not created: ${created.status}`);
  return { isNew: true };
}
