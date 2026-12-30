import { getAgentByName } from "agents";
import { createDb } from "../db/client.ts";
import { authorizeAgentRequest } from "../session/guest.ts";

/**
 * Connects the chat to the agent of the cookie's session. The agent name in the URL is ignored.
 * Only the socket and the stored conversation are reachable; the SDK has more routes.
 */
export async function handleAgentRequest(request: Request, env: Cloudflare.Env): Promise<Response> {
  const isSocket = request.headers.get("Upgrade")?.toLowerCase() === "websocket";
  // Longer paths would reach the SDK's nested agents, whose name comes from the URL.
  const path = /^\/agents\/flight-agent\/[^/]+(\/get-messages)?$/.exec(
    new URL(request.url).pathname,
  );
  const isHistory = request.method === "GET" && path?.[1] !== undefined;
  if (!path || (!isSocket && !isHistory)) return new Response("Not found", { status: 404 });

  const session = await authorizeAgentRequest(request, createDb(env.DB), Date.now());
  if (session instanceof Response) return session;
  const agent = await getAgentByName(env.FlightAgent, session.id);
  return agent.fetch(request);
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
