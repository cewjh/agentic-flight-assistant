// Removes sessions nobody has used for SESSION_TTL_MS. Finding and deleting are separate so that
// the chat agent of each session can be deleted in between.
import { asc, lt } from "drizzle-orm";
import type { Db } from "../db/client.ts";
import { sessions } from "../db/schema.ts";
import { SESSION_TTL_MS } from "./guest.ts";

export const CLEANUP_LIMIT = 100;

export async function findExpiredSessions(
  db: Db,
  now: number,
  limit = CLEANUP_LIMIT,
): Promise<string[]> {
  const rows = await db
    .select({ id: sessions.id })
    .from(sessions)
    .where(lt(sessions.lastSeenAt, now - SESSION_TTL_MS))
    .orderBy(asc(sessions.lastSeenAt))
    .limit(Math.min(limit, CLEANUP_LIMIT));
  return rows.map((row) => row.id);
}

/** All conversation DO IDs belonging to each session, falling back to the session ID itself. */
export async function findSessionConversations(
  db: Db,
  sessionIds: string[],
): Promise<Map<string, string[]>> {
  const bySession = new Map<string, string[]>();
  if (sessionIds.length === 0) return bySession;
  const { results } = await db.$client
    .prepare(
      `SELECT id, session_id AS sessionId
       FROM conversations
       WHERE session_id IN (SELECT value FROM json_each(?1))`,
    )
    .bind(JSON.stringify(sessionIds))
    .all<{ id: string; sessionId: string }>();
  for (const row of results) {
    const list = bySession.get(row.sessionId) ?? [];
    list.push(row.id);
    bySession.set(row.sessionId, list);
  }
  for (const sessionId of sessionIds) {
    if (!bySession.has(sessionId)) bySession.set(sessionId, [sessionId]);
  }
  return bySession;
}

/**
 * Deletes those of the sessions that are still expired and returns the seats their bookings hold,
 * in one transaction. Bookings and pending actions go with the session.
 */
export async function deleteExpiredSessions(
  db: Db,
  ids: string[],
  now: number,
): Promise<{ deleted: number }> {
  const d1 = db.$client;
  const expired = `SELECT id FROM sessions
    WHERE id IN (SELECT value FROM json_each(?1)) AND last_seen_at < ?2`;
  const held = `FROM bookings
    WHERE status = 'active' AND holds_seat = 1 AND session_id IN (${expired})`;
  const params = [JSON.stringify(ids), now - SESSION_TTL_MS];
  const [, removed] = await d1.batch([
    d1
      .prepare(
        `UPDATE flights
         SET seats_left = seats_left + (SELECT COUNT(*) ${held} AND flight_id = flights.id)
         WHERE id IN (SELECT flight_id ${held})`,
      )
      .bind(...params),
    d1.prepare(`DELETE FROM sessions WHERE id IN (${expired}) RETURNING id`).bind(...params),
  ]);
  return { deleted: removed?.results.length ?? 0 };
}
