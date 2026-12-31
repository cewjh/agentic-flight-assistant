import type { Db } from "../../db/client.ts";
import { toolEvents } from "../../db/schema.ts";
import { fail, type Result } from "../../domain/result.ts";
import { logError } from "../../log.ts";

/** Who is asking and against which database. The session comes from the agent, never the model. */
export type ToolContext = { db: Db; sessionId: string; conversationId?: string };

/**
 * Runs one tool call. A crash becomes a retryable failure, so the model can react to it and the
 * turn goes on. Every call is logged without its arguments, which may hold personal data.
 */
export async function runTool<T>(
  { db, sessionId, conversationId }: ToolContext,
  tool: string,
  call: (now: number) => Promise<Result<T>>,
): Promise<Result<T>> {
  const startedAt = Date.now();
  let result: Result<T>;
  try {
    result = await call(startedAt);
  } catch (error) {
    logError("tool crashed", error, { tool });
    result = fail("INTERNAL_ERROR", "The tool failed unexpectedly.", { retryable: true });
  }
  try {
    await db.insert(toolEvents).values({
      sessionId,
      conversationId: conversationId ?? sessionId,
      tool,
      ok: result.ok,
      code: result.ok ? null : result.code,
      durationMs: Date.now() - startedAt,
      createdAt: startedAt,
    });
  } catch (error) {
    logError("tool event not logged", error, { tool });
  }
  return result;
}

export function mapResult<T, U>(result: Result<T>, map: (data: T) => U): Result<U> {
  return result.ok ? { ok: true, data: map(result.data) } : result;
}
