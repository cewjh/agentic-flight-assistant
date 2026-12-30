import type { Db } from "../db/client.ts";
import { generateFlights } from "../domain/flights.ts";
import { CLEANUP_LIMIT, deleteExpiredSessions, findExpiredSessions } from "./cleanup.ts";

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
    // A session stays until its conversation is gone, so a failed one is tried again tomorrow.
    const ids = await findExpiredSessions(db, now);
    if (ids.length === CLEANUP_LIMIT) console.warn("cleanup limit reached, the rest waits a day");
    const results = await Promise.allSettled(ids.map(deleteAgent));
    const done = ids.filter((_, i) => results[i]?.status === "fulfilled");
    await deleteExpiredSessions(db, done, now);
    errors.push(...results.flatMap((r) => (r.status === "rejected" ? [r.reason] : [])));
  } catch (error) {
    errors.push(error);
  }
  if (errors.length) throw new AggregateError(errors, "The daily job failed.");
}
