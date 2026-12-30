import { eq } from "drizzle-orm";
import type { Db } from "../db/client.ts";
import { sessions } from "../db/schema.ts";
import { fail, ok, type Result } from "../domain/result.ts";
import { istanbulDate } from "../domain/time.ts";

/** Chat messages per Istanbul day. */
export const MESSAGE_LIMITS = { perSession: 40, perSite: 300 };

/**
 * Counts one message if both limits allow it. A single statement, so parallel messages cannot
 * pass a limit together.
 */
export async function consumeMessage(
  db: Db,
  sessionId: string,
  now: number,
  limits = MESSAGE_LIMITS,
): Promise<Result<{ used: number }>> {
  const today = istanbulDate(now);
  const used = await db.$client
    .prepare(
      `UPDATE sessions
       SET message_count = CASE WHEN count_date = ?1 THEN message_count + 1 ELSE 1 END,
         count_date = ?1, last_seen_at = ?5
       WHERE id = ?2
         AND CASE WHEN count_date = ?1 THEN message_count ELSE 0 END < ?3
         AND (SELECT COALESCE(SUM(message_count), 0) FROM sessions WHERE count_date = ?1) < ?4
       RETURNING message_count`,
    )
    .bind(today, sessionId, limits.perSession, limits.perSite, now)
    .first<number>("message_count");
  if (used !== null) return ok({ used });

  const session = await db.select().from(sessions).where(eq(sessions.id, sessionId)).get();
  if (!session) return fail("UNAUTHENTICATED", "There is no valid session.");
  const count = session.countDate === today ? session.messageCount : 0;
  return count >= limits.perSession
    ? fail("SESSION_LIMIT_REACHED", "This session has used all of today's messages.")
    : fail("SITE_LIMIT_REACHED", "The demo has used all of today's messages.");
}
