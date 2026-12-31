// Conversations inside a guest session. Each conversation maps to one FlightAgent Durable Object
// so starting a new chat switches to a fresh instance while keeping the old transcript for 7 days.
import { and, eq, gte } from "drizzle-orm";
import type { Db } from "../db/client.ts";
import { conversations, sessions } from "../db/schema.ts";
import { fail, ok, type Result } from "../domain/result.ts";
import { SESSION_TTL_MS } from "./guest.ts";

/** Returns the session's active conversation ID, falling back to the session ID for legacy rows. */
export async function getActiveConversationId(db: Db, sessionId: string): Promise<string> {
  const row = await db
    .select({ activeConversationId: sessions.activeConversationId })
    .from(sessions)
    .where(eq(sessions.id, sessionId))
    .get();
  return row?.activeConversationId ?? sessionId;
}

/** Resolves a FlightAgent DO name (conversation ID) back to its owning session ID. */
export async function resolveConversationSession(db: Db, conversationId: string): Promise<string> {
  const row = await db
    .select({ sessionId: conversations.sessionId })
    .from(conversations)
    .where(eq(conversations.id, conversationId))
    .get();
  return row?.sessionId ?? conversationId;
}

/** Records a counted user message on the conversation row, creating it if it does not exist yet. */
export async function recordConversationMessage(
  db: Db,
  sessionId: string,
  conversationId: string,
  now: number,
): Promise<void> {
  await db.$client
    .prepare(
      `INSERT INTO conversations (id, session_id, message_count, created_at, last_seen_at)
       VALUES (?1, ?2, 1, ?3, ?3)
       ON CONFLICT(id) DO UPDATE SET
         message_count = message_count + 1,
         last_seen_at = MAX(last_seen_at, excluded.last_seen_at)`,
    )
    .bind(conversationId, sessionId, now)
    .run();
}

/**
 * Closes open approval cards and switches the session to a new empty conversation when the active
 * one already has at least one message (including pre-migration sessions without a row yet).
 * Runs as a single D1 batch so parallel requests never spawn duplicates and transient failures
 * leave approval cards untouched.
 */
export async function startNewConversation(
  db: Db,
  sessionId: string,
  now: number,
): Promise<Result<{ conversationId: string; created: boolean }>> {
  const cutoff = now - SESSION_TTL_MS;
  const row = await db
    .select({ id: sessions.id, activeConversationId: sessions.activeConversationId })
    .from(sessions)
    .where(and(eq(sessions.id, sessionId), gte(sessions.lastSeenAt, cutoff)))
    .get();
  if (!row) return fail("UNAUTHENTICATED", "There is no valid session.");

  const currentId = row.activeConversationId ?? row.id;
  const newId = crypto.randomUUID();
  const [, , , updated] = await db.$client.batch([
    // Reject open cards atomically with rotation, only while the session is still valid.
    db.$client
      .prepare(
        `UPDATE pending_actions
         SET status = 'rejected'
         WHERE session_id = ?1 AND status = 'pending'
           AND EXISTS (SELECT 1 FROM sessions WHERE id = ?1 AND last_seen_at >= ?2)`,
      )
      .bind(sessionId, cutoff),
    // Backfill a pre-migration session's original conversation so admin and cleanup keep tracking it.
    db.$client
      .prepare(
        `INSERT OR IGNORE INTO conversations (id, session_id, message_count, created_at, last_seen_at)
         SELECT s.id, s.id, MAX(s.message_count, 1), s.created_at, s.last_seen_at
         FROM sessions s
         WHERE s.id = ?1 AND s.active_conversation_id IS NULL
           AND s.count_date IS NOT NULL AND s.last_seen_at >= ?2`,
      )
      .bind(sessionId, cutoff),
    db.$client
      .prepare(
        `INSERT INTO conversations (id, session_id, message_count, created_at, last_seen_at)
         SELECT ?1, s.id, 0, ?4, ?4
         FROM sessions s
         JOIN conversations c ON c.id = COALESCE(s.active_conversation_id, s.id)
         WHERE s.id = ?2 AND c.id = ?3 AND c.message_count > 0 AND s.last_seen_at >= ?5`,
      )
      .bind(newId, sessionId, currentId, now, cutoff),
    db.$client
      .prepare(
        `UPDATE sessions
         SET active_conversation_id = ?1, last_seen_at = MAX(last_seen_at, ?4)
         WHERE id = ?2 AND COALESCE(active_conversation_id, id) = ?3
           AND EXISTS (SELECT 1 FROM conversations WHERE id = ?1)
         RETURNING active_conversation_id`,
      )
      .bind(newId, sessionId, currentId, now),
  ]);

  const rotated = (updated?.results[0] as { active_conversation_id?: string } | undefined)
    ?.active_conversation_id;
  if (rotated === newId) return ok({ conversationId: newId, created: true });

  const stillValid = await db
    .select({ id: sessions.id, activeConversationId: sessions.activeConversationId })
    .from(sessions)
    .where(and(eq(sessions.id, sessionId), gte(sessions.lastSeenAt, cutoff)))
    .get();
  if (!stillValid) return fail("UNAUTHENTICATED", "There is no valid session.");
  return ok({
    conversationId: stillValid.activeConversationId ?? stillValid.id,
    created: false,
  });
}
