import { getAgentByName } from "agents";
import { createDb } from "../db/client.ts";
import { getActiveConversationId } from "../session/conversations.ts";
import { authorizeAgentRequest } from "../session/guest.ts";

/**
 * Connects the chat to the active conversation agent of the cookie's session. The agent name in
 * the URL is ignored. Only the socket and the stored conversation are reachable.
 */
export async function handleAgentRequest(request: Request, env: Cloudflare.Env): Promise<Response> {
  const isSocket = request.headers.get("Upgrade")?.toLowerCase() === "websocket";
  // Longer paths would reach the SDK's nested agents, whose name comes from the URL.
  const path = /^\/agents\/flight-agent\/[^/]+(\/get-messages)?$/.exec(
    new URL(request.url).pathname,
  );
  const isHistory = request.method === "GET" && path?.[1] !== undefined;
  if (!path || (!isSocket && !isHistory)) return new Response("Not found", { status: 404 });

  const db = createDb(env.DB);
  const session = await authorizeAgentRequest(request, db, Date.now());
  if (session instanceof Response) return session;
  const conversationId = await getActiveConversationId(db, session.id);
  const agent = await getAgentByName(env.FlightAgent, conversationId);
  const response = await agent.fetch(request);
  if (!isHistory) return response;
  const headers = new Headers(response.headers);
  headers.set("Cache-Control", "private, no-store");
  return new Response(response.body, { status: response.status, headers });
}

/** Removes the stored conversation of a session. */
export async function deleteAgent(env: Cloudflare.Env, sessionId: string): Promise<void> {
  const agent = await getAgentByName(env.FlightAgent, sessionId);
  try {
    await agent.destroy();
  } catch (error) {
    // The agent restarts itself once its storage is gone, which can cut off this very call.
    if (!(error instanceof Error && error.message === "destroyed")) throw error;
  }
}
