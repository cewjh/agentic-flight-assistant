// Read-only views of what visitors and the assistant did.
import { avg, count, desc, eq, isNotNull, sql } from "drizzle-orm";
import type { Db } from "../db/client.ts";
import { sessions, toolEvents } from "../db/schema.ts";
import { istanbulDate } from "../domain/time.ts";

const LIST_LIMIT = 50;

/** The latest sessions that wrote at least one message. */
export async function listConversations(db: Db) {
  return await db
    .select({
      id: sessions.id,
      startedAt: sessions.createdAt,
      lastSeenAt: sessions.lastSeenAt,
      toolCalls: count(toolEvents.sessionId),
      failures: sql<number>`COALESCE(SUM(${toolEvents.ok} = 0), 0)`,
    })
    .from(sessions)
    .leftJoin(toolEvents, eq(toolEvents.sessionId, sessions.id))
    .where(isNotNull(sessions.countDate))
    .groupBy(sessions.id)
    .orderBy(desc(sessions.lastSeenAt))
    .limit(LIST_LIMIT);
}

export async function sessionExists(db: Db, id: string): Promise<boolean> {
  return Boolean(
    await db.select({ id: sessions.id }).from(sessions).where(eq(sessions.id, id)).get(),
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
