import type { Db } from "../db/client.ts";
import { generateFlights } from "../domain/flights.ts";
import {
  CLEANUP_LIMIT,
  deleteExpiredSessions,
  findExpiredSessions,
  findSessionConversations,
} from "./cleanup.ts";

/** The cron job. A failing step does not stop the other one, but the run still fails. */
export async function runDailyJob(
  db: Db,
  now: number,
  deleteAgent: (sessionId: string) => Promise<void>,
): Promise<void> {
  const errors: unknown[] = [];
  try {
    await generateFlights(db, now);
  } catch (error) {
    errors.push(error);
  }
  try {
    // A session stays until all of its conversations are gone, so a failed one is tried again.
    const ids = await findExpiredSessions(db, now);
    if (ids.length === CLEANUP_LIMIT) console.warn("cleanup limit reached, the rest waits a day");
    const convsBySession = await findSessionConversations(db, ids);
    const settled = await Promise.all(
      ids.map(async (id) => {
        const agentIds = convsBySession.get(id) ?? [id];
        const results = await Promise.allSettled(agentIds.map(deleteAgent));
        const failed = results.flatMap((r) => (r.status === "rejected" ? [r.reason] : []));
        return { id, failed };
      }),
    );
    const done = settled.filter((s) => s.failed.length === 0).map((s) => s.id);
    errors.push(...settled.flatMap((s) => s.failed));
    await deleteExpiredSessions(db, done, now);
  } catch (error) {
    errors.push(error);
  }
  if (errors.length) throw new AggregateError(errors, "The daily job failed.");
}
