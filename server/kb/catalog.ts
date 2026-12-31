import { and, asc, eq, inArray, notInArray, or } from "drizzle-orm";
import repoManifestJson from "../../kb/manifest.json" with { type: "json" };
import type { Db } from "../db/client.ts";
import { kbDocuments } from "../db/schema.ts";

export type CatalogEntry = { title: string; summary: string };
export type CatalogStatus = "ready" | "indexing" | "failed";
export type CatalogSource = "repo" | "upload";
export type CatalogRecord = {
  key: string;
  aiSearchId: string | null;
  title: string;
  summary: string;
  contentHash: string;
  source: CatalogSource;
  status: CatalogStatus;
  updatedAt: number;
};

export type ManifestEntry = {
  key: string;
  title: string;
  summary: string;
  contentHash: string;
};

const repoManifest: ManifestEntry[] = repoManifestJson;

export type CatalogStore = {
  ensureRepo(now: number): Promise<void>;
  getByKey(key: string): Promise<CatalogRecord | undefined>;
  listAll(): Promise<CatalogRecord[]>;
  upsert(record: CatalogRecord): Promise<void>;
  syncStatus(key: string, aiSearchId: string, status: CatalogStatus, now: number): Promise<void>;
  deleteByKeyOrAiSearchId(key: string, aiSearchId: string): Promise<void>;
};

export async function sha256Short(bytes: Uint8Array): Promise<string> {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const digest = await crypto.subtle.digest("SHA-256", copy);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0"))
    .join("")
    .slice(0, 16);
}

/** Idempotently seeds `kb/manifest.json` into `kb_documents` with zero writes when unchanged. */
export async function ensureRepoCatalog(db: Db, now: number): Promise<void> {
  const existing = await db.select().from(kbDocuments).where(eq(kbDocuments.source, "repo"));
  const byKey = new Map(existing.map((row) => [row.key, row]));
  const wantedKeys = repoManifest.map((entry) => entry.key);

  const staleKeys = existing.filter((row) => !wantedKeys.includes(row.key)).map((row) => row.key);
  const toUpsert = repoManifest.filter((entry) => {
    const row = byKey.get(entry.key);
    return (
      !row ||
      row.contentHash !== entry.contentHash ||
      row.title !== entry.title ||
      row.summary !== entry.summary
    );
  });

  if (toUpsert.length === 0 && staleKeys.length === 0) return;

  const writes = toUpsert.map((entry) => {
    const current = byKey.get(entry.key);
    // Keep live indexing/failed status when only metadata changed on the same contentHash.
    const nextStatus: CatalogStatus =
      current && current.contentHash === entry.contentHash ? current.status : "ready";
    return db
      .insert(kbDocuments)
      .values({
        key: entry.key,
        aiSearchId: current?.aiSearchId ?? null,
        title: entry.title,
        summary: entry.summary,
        contentHash: entry.contentHash,
        source: "repo",
        status: nextStatus,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: kbDocuments.key,
        set: {
          title: entry.title,
          summary: entry.summary,
          contentHash: entry.contentHash,
          source: "repo",
          status: nextStatus,
          updatedAt: now,
        },
      });
  });

  const deletes =
    staleKeys.length > 0
      ? [
          db
            .delete(kbDocuments)
            .where(and(eq(kbDocuments.source, "repo"), inArray(kbDocuments.key, staleKeys))),
        ]
      : wantedKeys.length === 0
        ? [db.delete(kbDocuments).where(eq(kbDocuments.source, "repo"))]
        : [];

  const [first, ...rest] = [...writes, ...deletes];
  if (first) await db.batch([first, ...rest]);

  // Defensive cleanup for any unexpected repo key not covered above (e.g. concurrent insert).
  if (wantedKeys.length > 0 && staleKeys.length > 0) {
    await db
      .delete(kbDocuments)
      .where(and(eq(kbDocuments.source, "repo"), notInArray(kbDocuments.key, wantedKeys)));
  }
}

export function createDbCatalogStore(db: Db): CatalogStore {
  return {
    ensureRepo: (now) => ensureRepoCatalog(db, now),
    getByKey: async (key) =>
      await db.select().from(kbDocuments).where(eq(kbDocuments.key, key)).get(),
    listAll: async () =>
      await db.select().from(kbDocuments).orderBy(asc(kbDocuments.source), asc(kbDocuments.key)),
    upsert: async (record) => {
      await db
        .insert(kbDocuments)
        .values(record)
        .onConflictDoUpdate({
          target: kbDocuments.key,
          set: {
            aiSearchId: record.aiSearchId,
            title: record.title,
            summary: record.summary,
            contentHash: record.contentHash,
            source: record.source,
            status: record.status,
            updatedAt: record.updatedAt,
          },
        });
    },
    syncStatus: async (key, aiSearchId, status, now) => {
      await db
        .update(kbDocuments)
        .set({ aiSearchId, status, updatedAt: now })
        .where(eq(kbDocuments.key, key));
    },
    deleteByKeyOrAiSearchId: async (key, aiSearchId) => {
      await db
        .delete(kbDocuments)
        .where(or(eq(kbDocuments.key, key), eq(kbDocuments.aiSearchId, aiSearchId)));
    },
  };
}

/** Deterministic list of ready documents for the agent's `<knowledge_catalog>` block. */
export async function getKnowledgeCatalog(db: Db, now: number): Promise<CatalogEntry[]> {
  await ensureRepoCatalog(db, now);
  return await db
    .select({ title: kbDocuments.title, summary: kbDocuments.summary })
    .from(kbDocuments)
    .where(eq(kbDocuments.status, "ready"))
    .orderBy(asc(kbDocuments.source), asc(kbDocuments.key));
}

export async function hasIndexingDocuments(db: Db): Promise<boolean> {
  const row = await db
    .select({ key: kbDocuments.key })
    .from(kbDocuments)
    .where(eq(kbDocuments.status, "indexing"))
    .limit(1)
    .get();
  return row !== undefined;
}
