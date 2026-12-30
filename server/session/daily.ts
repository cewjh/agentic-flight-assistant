import type { Db } from "../db/client.ts";
import { generateFlights } from "../domain/flights.ts";
import { deleteExpiredSessions, findExpiredSessions } from "./cleanup.ts";

/** The cron job. A failing step does not stop the other one, but the run still fails. */
export async function runDailyJob(db: Db, now: number): Promise<void> {
  const errors: unknown[] = [];
  try {
    await generateFlights(db, now);
  } catch (error) {
    errors.push(error);
  }
  try {
    await deleteExpiredSessions(db, await findExpiredSessions(db, now), now);
  } catch (error) {
    errors.push(error);
  }
  if (errors.length) throw new AggregateError(errors, "The daily job failed.");
}
