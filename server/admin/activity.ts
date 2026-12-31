// Read-only views of what visitors and the assistant did.
import { and, avg, count, desc, eq, isNull, sql } from "drizzle-orm";
import type { Db } from "../db/client.ts";
import { conversations, sessions, toolEvents } from "../db/schema.ts";
import { istanbulDate } from "../domain/time.ts";

const LIST_LIMIT = 50;

/** The latest conversations that wrote at least one message, including pre-migration sessions. */
export async function listConversations(db: Db) {
  const { results } = await db.$client
    .prepare(
      `SELECT conv.id,
         conv.started_at AS startedAt,
         conv.last_seen_at AS lastSeenAt,
         (SELECT COUNT(*) FROM tool_events e WHERE e.conversation_id = conv.id)
           + (SELECT COUNT(*) FROM tool_events e WHERE e.conversation_id IS NULL AND e.session_id = conv.id) AS toolCalls,
         (SELECT COALESCE(SUM(e.ok = 0), 0) FROM tool_events e WHERE e.conversation_id = conv.id)
           + (SELECT COALESCE(SUM(e.ok = 0), 0) FROM tool_events e WHERE e.conversation_id IS NULL AND e.session_id = conv.id) AS failures
       FROM (
         SELECT id, created_at AS started_at, last_seen_at
         FROM conversations
         WHERE message_count > 0
         UNION ALL
         SELECT s.id, s.created_at AS started_at, s.last_seen_at
         FROM sessions s
         WHERE s.count_date IS NOT NULL AND s.active_conversation_id IS NULL
           AND NOT EXISTS (SELECT 1 FROM conversations c WHERE c.id = s.id)
       ) conv
       ORDER BY conv.last_seen_at DESC
       LIMIT ?1`,
    )
    .bind(LIST_LIMIT)
    .all<{
      id: string;
      startedAt: number;
      lastSeenAt: number;
      toolCalls: number;
      failures: number;
    }>();
  return results;
}

export async function conversationExists(db: Db, id: string): Promise<boolean> {
  const conv = await db
    .select({ id: conversations.id })
    .from(conversations)
    .where(eq(conversations.id, id))
    .get();
  if (conv) return true;
  // Legacy sessions created before the conversations table existed.
  return Boolean(
    await db
      .select({ id: sessions.id })
      .from(sessions)
      .where(and(eq(sessions.id, id), isNull(sessions.activeConversationId)))
      .get(),
  );
}

export async function toolSummary(db: Db) {
  const failures = sql<number>`SUM(${toolEvents.ok} = 0)`;
  return await db
    .select({
      tool: toolEvents.tool,
      calls: count(),
      failures,
      averageMs: avg(toolEvents.durationMs).mapWith(Number),
    })
    .from(toolEvents)
    .groupBy(toolEvents.tool)
    .orderBy(desc(count()));
}

export async function recentToolEvents(db: Db) {
  return await db.select().from(toolEvents).orderBy(desc(toolEvents.createdAt)).limit(LIST_LIMIT);
}

export async function messagesToday(db: Db, now: number): Promise<number> {
  const row = await db
    .select({ n: sql<number>`COALESCE(SUM(${sessions.messageCount}), 0)` })
    .from(sessions)
    .where(eq(sessions.countDate, istanbulDate(now)))
    .get();
  return row?.n ?? 0;
}
