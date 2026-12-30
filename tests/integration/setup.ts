/// <reference types="@cloudflare/vitest-plugin/types" />
import { applyD1Migrations, reset } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { createDb } from "../../server/db/client.ts";
import { sessions } from "../../server/db/schema.ts";
import { generateFlights } from "../../server/domain/flights.ts";

declare global {
  namespace Cloudflare {
    interface Env {
      TEST_MIGRATIONS: import("cloudflare:test").D1Migration[];
    }
  }
}

/** Sunday noon in Istanbul. */
export const NOW = Date.parse("2027-01-10T12:00:00+03:00");
export const db = createDb(env.DB);

/** Empty, migrated database with flights and two sessions, `alice` and `bob`. */
export async function freshDatabase() {
  await reset();
  await applyD1Migrations(env.DB, env.TEST_MIGRATIONS);
  await generateFlights(db, NOW);
  await db
    .insert(sessions)
    .values(["alice", "bob"].map((id) => ({ id, tokenHash: id, createdAt: NOW, lastSeenAt: NOW })));
}
