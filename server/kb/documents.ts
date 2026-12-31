// The documents of the knowledge base, for the admin panel.
import { fail, ok, type Result } from "../domain/result.ts";
import { logError } from "../log.ts";
import { type CatalogStatus, type CatalogStore, sha256Short } from "./catalog.ts";
import { REPO_PREFIX } from "./search.ts";
import { type DocumentSummarizer, SUMMARY_MAX, sanitizeField, TITLE_MAX } from "./summarize.ts";

/** Development has its own copy, so a changed document can be tried out first. */
export const KB_INSTANCE = import.meta.env.PROD ? "kb" : "kb-dev";
export const MAX_FILE_BYTES = 2 * 1024 * 1024;
const PAGE_SIZE = 50;
const TYPES: Record<string, string> = {
  md: "text/markdown",
  txt: "text/plain",
  pdf: "application/pdf",
};
export const ACCEPTED = Object.keys(TYPES).map((extension) => `.${extension}`);

type Item = {
  id: string;
  key: string;
  status: string;
  created_at?: string;
  metadata?: Record<string, unknown>;
};
/** The part of the AI Search binding that the panel needs. */
export type DocumentStore = {
  items: {
    list(params: { page: number; per_page: number }): Promise<{ result: Item[] }>;
    upload(
      name: string,
      content: Blob,
      options: { metadata: Record<string, string> },
    ): Promise<{ id: string }>;
    get(id: string): { info(): Promise<Item> };
    delete(id: string): Promise<unknown>;
  };
};

export type DocumentView = {
  id: string;
  name: string;
  title: string;
  summary: string;
  status: CatalogStatus;
  /** Comes from kb/ in the repository, and the next sync would bring it back. */
  fromRepo: boolean;
};

const isFromRepo = (key: string) => key.startsWith(REPO_PREFIX);

function mapStatus(status: string): CatalogStatus {
  if (status === "completed") return "ready";
  if (status === "error" || status === "skipped") return "failed";
  return "indexing";
}

function toView({ id, key, status, metadata }: Item, summary: string): DocumentView {
  const fromRepo = isFromRepo(key);
  const name = fromRepo ? key.slice(REPO_PREFIX.length) : key;
  return {
    id,
    name,
    title: typeof metadata?.title === "string" ? metadata.title : name,
    summary,
    status: mapStatus(status),
    fromRepo,
  };
}

async function listAllItems(store: DocumentStore): Promise<Item[]> {
  const items: Item[] = [];
  for (let page = 1; ; page++) {
    const { result } = await store.items.list({ page, per_page: PAGE_SIZE });
    items.push(...result);
    if (result.length < PAGE_SIZE) break;
  }
  return items;
}

/** Uploads first, then the ones from the repository. Syncs live statuses into D1. */
export async function listDocuments(
  store: DocumentStore,
  catalog: CatalogStore,
  now = Date.now(),
): Promise<DocumentView[]> {
  await catalog.ensureRepo(now);
  const [items, records] = await Promise.all([listAllItems(store), catalog.listAll()]);
  const stored = new Map(records.map((row) => [row.key, row]));

  for (const item of items) {
    const row = stored.get(item.key);
    if (!row) continue;
    // Never let a lagging items.list entry revert a newer replacement upload's aiSearchId.
    if (row.status === "indexing" && row.aiSearchId !== null && row.aiSearchId !== item.id) {
      continue;
    }
    const status = mapStatus(item.status);
    if (row.aiSearchId !== item.id || row.status !== status) {
      await catalog.syncStatus(item.key, item.id, status, now);
    }
  }

  return items
    .map((item) => toView(item, stored.get(item.key)?.summary ?? ""))
    .sort((a, b) => Number(a.fromRepo) - Number(b.fromRepo) || a.name.localeCompare(b.name, "tr"));
}

const SYNC_TIMEOUT_MS = 2_000;

/**
 * Refreshes `status` by querying each `indexing` document directly by `aiSearchId` so list lag
 * cannot revert a replacement upload, bounded by a short timeout so chat turns never stall.
 */
export async function syncIndexingStatuses(
  store: DocumentStore,
  catalog: CatalogStore,
  now = Date.now(),
  timeoutMs = SYNC_TIMEOUT_MS,
): Promise<void> {
  const indexing = (await catalog.listAll()).filter(
    (row): row is typeof row & { aiSearchId: string } =>
      row.status === "indexing" && row.aiSearchId !== null,
  );
  if (indexing.length === 0) return;

  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error("Indexing status sync timed out")), timeoutMs);
    });
    await Promise.race([
      Promise.allSettled(
        indexing.map(async (row) => {
          const item = await store.items.get(row.aiSearchId).info();
          const status = mapStatus(item.status);
          if (status !== row.status) {
            await catalog.syncStatus(row.key, row.aiSearchId, status, now);
          }
        }),
      ),
      timeout,
    ]);
  } finally {
    clearTimeout(timer);
  }
}

/** "Yaz Tarifesi (2027).PDF" → "yaz-tarifesi-2027.pdf" */
export function documentName(fileName: string): string | undefined {
  const [, stem, extension] = /^(.+)\.([a-z]+)$/i.exec(fileName) ?? [];
  if (!stem || !extension || !Object.hasOwn(TYPES, extension.toLowerCase())) return;
  const plain = stem
    .toLocaleLowerCase("tr")
    .replaceAll("ı", "i")
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 80);
  return plain ? `${plain}.${extension.toLowerCase()}` : undefined;
}

/**
 * A file with the same name replaces the earlier one. Summarization runs once per distinct
 * content hash; if summarizing fails, nothing is uploaded or stored (Decision 1B).
 */
export async function uploadDocument(
  store: DocumentStore,
  catalog: CatalogStore,
  file: File,
  summarize: DocumentSummarizer,
  now = Date.now(),
): Promise<Result<{ id: string; name: string; title: string; summary: string }>> {
  const name = documentName(file.name);
  if (!name) return fail("INVALID_INPUT", `Only ${ACCEPTED.join(", ")} files can be added.`);
  if (file.size === 0) return fail("INVALID_INPUT", "The file is empty.");
  if (file.size > MAX_FILE_BYTES) return fail("INVALID_INPUT", "The file is larger than 2 MB.");

  const type = TYPES[name.slice(name.lastIndexOf(".") + 1)] ?? "application/octet-stream";
  const bytes = new Uint8Array(await file.arrayBuffer());
  const contentHash = await sha256Short(bytes);

  const existing = await catalog.getByKey(name);
  let title: string;
  let summary: string;
  if (existing && existing.contentHash === contentHash) {
    title = existing.title;
    summary = existing.summary;
  } else {
    try {
      const generated = await summarize({ name, mimeType: type, bytes });
      title = sanitizeField(generated.title, TITLE_MAX);
      summary = sanitizeField(generated.summary, SUMMARY_MAX);
      if (!summary) throw new Error("Empty document summary");
      if (!title) title = sanitizeField(name.replace(/\.[^.]+$/, ""), TITLE_MAX) || name;
    } catch (error) {
      logError("document summarize failed", error, { name });
      return fail(
        "SUMMARY_FAILED",
        "Could not generate a summary for this document. Please try again.",
        { retryable: true },
      );
    }
  }

  const content = new Blob([bytes], { type });
  const { id } = await store.items.upload(name, content, { metadata: { title } });
  try {
    await catalog.upsert({
      key: name,
      aiSearchId: id,
      title,
      summary,
      contentHash,
      source: "upload",
      status: "indexing",
      updatedAt: now,
    });
  } catch (error) {
    await store.items.delete(id).catch(() => {});
    throw error;
  }
  return ok({ id, name, title, summary });
}

export async function deleteDocument(
  store: DocumentStore,
  catalog: CatalogStore,
  id: string,
): Promise<Result<null>> {
  // Looked up again: the ID comes from the browser.
  const item = await store.items.get(id).info();
  if (isFromRepo(item.key)) {
    return fail("INVALID_INPUT", "This document belongs to the repository. Remove it from kb/.");
  }
  // Remove from D1 first so the agent catalog stops referencing it immediately.
  await catalog.deleteByKeyOrAiSearchId(item.key, id);
  await store.items.delete(id);
  return ok(null);
}
