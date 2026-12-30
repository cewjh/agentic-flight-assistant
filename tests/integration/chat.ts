// Talks to the real Worker and agent over its WebSocket, with the scripted model behind it.
import { exports } from "cloudflare:workers";
import type { UIMessage } from "ai";
import { afterEach, beforeEach, expect } from "vitest";
import { sessions } from "../../server/db/schema.ts";
import { createSampleBookings } from "../../server/domain/bookings.ts";
import { generateFlights } from "../../server/domain/flights.ts";
import { hashToken } from "../../server/session/guest.ts";
import { db, freshDatabase } from "./setup.ts";

export const ORIGIN = "https://demo.test";
export const worker = (exports as unknown as { default: Fetcher }).default;
const tokenOf = (session: string) => session.padEnd(43, "x");
export const cookieOf = (session: string) => `__Host-session=${tokenOf(session)}`;

const open: WebSocket[] = [];
afterEach(() => {
  for (const socket of open.splice(0)) socket.close();
});

// The agent runs on the real clock, unlike the domain tests.
beforeEach(async () => {
  await freshDatabase();
  await db.delete(sessions);
  await generateFlights(db, Date.now());
  for (const id of ["alice", "bob"]) {
    const now = Date.now();
    const tokenHash = await hashToken(tokenOf(id));
    await db.insert(sessions).values({ id, tokenHash, createdAt: now, lastSeenAt: now });
    await createSampleBookings(db, id, now);
  }
});

export const CHAT = `${ORIGIN}/agents/flight-agent/me`;

export async function connect(session: string, url = CHAT) {
  const response = await worker.fetch(url, {
    headers: { Upgrade: "websocket", Origin: ORIGIN, Cookie: cookieOf(session) },
  });
  const socket = response.webSocket;
  if (!socket) throw new Error(`no websocket: ${response.status}`);
  const frames: string[] = [];
  socket.addEventListener("message", (event) => {
    frames.push(String(event.data));
  });
  socket.accept();
  open.push(socket);
  return { socket, frames };
}

export async function history(session: string): Promise<UIMessage[]> {
  const response = await worker.fetch(`${CHAT}/get-messages`, {
    headers: { Cookie: cookieOf(session) },
  });
  expect(response.status).toBe(200);
  return response.json();
}

/** Sends one user message and waits until its turn has ended. */
export async function ask(session: string, text: string, id: string = crypto.randomUUID()) {
  const { socket, frames } = await connect(session);
  const message = { id: crypto.randomUUID(), role: "user", parts: [{ type: "text", text }] };
  const body = JSON.stringify({
    messages: [...(await history(session)), message],
    trigger: "submit-message",
  });
  socket.send(
    JSON.stringify({ type: "cf_agent_use_chat_request", id, init: { method: "POST", body } }),
  );
  await expect
    .poll(() => frames.some((f) => f.includes(id) && f.includes('"done":true')), { timeout: 4000 })
    .toBe(true);
  const reply = (await history(session)).findLast((m) => m.role === "assistant");
  const parts = (reply?.parts ?? []) as { type: string; text?: string; output?: unknown }[];
  return {
    frames: frames.join("\n"),
    tools: parts.filter((part) => part.type.startsWith("tool-")),
    text: parts.map((part) => part.text ?? "").join(""),
  };
}
