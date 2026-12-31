import { expect, test, vi } from "vitest";
import type { CatalogRecord, CatalogStore } from "../../../server/kb/catalog.ts";
import {
  type DocumentStore,
  deleteDocument,
  documentName,
  listDocuments,
  MAX_FILE_BYTES,
  syncIndexingStatuses,
  uploadDocument,
} from "../../../server/kb/documents.ts";
import type { DocumentSummarizer } from "../../../server/kb/summarize.ts";

function fakeStore(keys: string[] = []) {
  const items = keys.map((key, i) => ({ id: `id${i}`, key, status: "completed" }));
  const uploads: { name: string; type: string; metadata: Record<string, string> }[] = [];
  const order: string[] = [];
  const store: DocumentStore = {
    items: {
      list: async ({ page, per_page }) => ({
        result: items.slice((page - 1) * per_page, page * per_page),
      }),
      upload: async (name, content, { metadata }) => {
        uploads.push({ name, type: content.type, metadata });
        items.push({ id: "new", key: name, status: "queued" });
        return { id: "new" };
      },
      get: (id) => ({
        info: async () => {
          const item = items.find((candidate) => candidate.id === id);
          if (!item) throw new Error("not found");
          return item;
        },
      }),
      delete: async (id) => {
        order.push(`aiSearch:${id}`);
        items.splice(
          items.findIndex((item) => item.id === id),
          1,
        );
      },
    },
  };
  return { store, uploads, items, order };
}

function fakeCatalog(order: string[] = []) {
  const rows = new Map<string, CatalogRecord>();
  const catalog: CatalogStore = {
    ensureRepo: vi.fn(async () => {}),
    getByKey: async (key) => rows.get(key),
    listAll: async () => [...rows.values()],
    upsert: async (record) => {
      rows.set(record.key, record);
    },
    syncStatus: async (key, aiSearchId, status, now) => {
      const existing = rows.get(key);
      if (existing) rows.set(key, { ...existing, aiSearchId, status, updatedAt: now });
    },
    deleteByKeyOrAiSearchId: async (key, aiSearchId) => {
      order.push(`catalog:${key}`);
      for (const [k, row] of rows) {
        if (k === key || row.aiSearchId === aiSearchId) rows.delete(k);
      }
    },
  };
  return { catalog, rows };
}

test("lists every page, syncs status and summary, uploads before repository documents", async () => {
  const keys = Array.from({ length: 60 }, (_, i) => `repo--${String(i).padStart(2, "0")}.md`);
  const { store } = fakeStore([...keys, "yaz.md"]);
  const { catalog, rows } = fakeCatalog();
  rows.set("yaz.md", {
    key: "yaz.md",
    aiSearchId: null,
    title: "Yaz Tarifesi",
    summary: "Yaz dönemi sefer saatleri.",
    contentHash: "abc",
    source: "upload",
    status: "indexing",
    updatedAt: 1,
  });

  const documents = await listDocuments(store, catalog, 2);
  expect(catalog.ensureRepo).toHaveBeenCalledWith(2);
  expect(documents).toHaveLength(61);
  expect(documents[0]).toEqual({
    id: "id60",
    name: "yaz.md",
    title: "yaz.md",
    summary: "Yaz dönemi sefer saatleri.",
    status: "ready",
    fromRepo: false,
  });
  expect(rows.get("yaz.md")).toMatchObject({ aiSearchId: "id60", status: "ready", updatedAt: 2 });
  expect(documents[1]).toMatchObject({ name: "00.md", fromRepo: true });
});

test.each([
  ["Yaz Tarifesi (2027).PDF", "yaz-tarifesi-2027.pdf"],
  ["Işık İĞÜŞÖÇ.md", "isik-igusoc.md"],
  // An upload can never take the place of a repository document.
  ["repo--bagaj.md", "repo-bagaj.md"],
  ["../../gizli.txt", "gizli.txt"],
  ["virus.exe", undefined],
  ["x.constructor", undefined],
  ["???.md", undefined],
  ["md", undefined],
])("names %s as %s", (input, expected) => {
  expect(documentName(input)).toBe(expected);
});

test("summarizes once per content hash, stores indexing record, and refuses unusable files", async () => {
  const { store, uploads } = fakeStore();
  const { catalog, rows } = fakeCatalog();
  const summarize = vi.fn<DocumentSummarizer>(async () => ({
    title: "Yolcu salonu",
    summary: "Üst kattaki dinlenme salonu bilgileri.",
  }));
  const upload = (name: string, content: string | Uint8Array<ArrayBuffer>) =>
    uploadDocument(store, catalog, new File([content], name), summarize, 100);

  expect(await upload("salon.md", "# Yolcu salonu\n\nÜst katta.")).toMatchObject({
    ok: true,
    data: { id: "new", name: "salon.md", title: "Yolcu salonu" },
  });
  expect(summarize).toHaveBeenCalledTimes(1);
  expect(uploads).toEqual([
    { name: "salon.md", type: "text/markdown", metadata: { title: "Yolcu salonu" } },
  ]);
  expect(rows.get("salon.md")).toMatchObject({
    aiSearchId: "new",
    title: "Yolcu salonu",
    summary: "Üst kattaki dinlenme salonu bilgileri.",
    source: "upload",
    status: "indexing",
    updatedAt: 100,
  });

  // Identical content reuses stored summary without calling summarize again.
  expect(await upload("salon.md", "# Yolcu salonu\n\nÜst katta.")).toMatchObject({ ok: true });
  expect(summarize).toHaveBeenCalledTimes(1);

  expect(await upload("bos.md", "")).toMatchObject({ ok: false });
  expect(await upload("a.docx", "x")).toMatchObject({ ok: false });
  expect(await upload("b.txt", new Uint8Array(MAX_FILE_BYTES + 1))).toMatchObject({ ok: false });
  expect(uploads).toHaveLength(2);
});

test("rejects upload without storing anything when summarizer fails (Decision 1B)", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  const { store, uploads } = fakeStore();
  const { catalog, rows } = fakeCatalog();
  const summarize = vi.fn<DocumentSummarizer>(async () => {
    throw new Error("quota exceeded");
  });

  const result = await uploadDocument(
    store,
    catalog,
    new File(["# Kampanya\n\nİçerik"], "kampanya.md"),
    summarize,
  );
  expect(result).toMatchObject({ ok: false, code: "SUMMARY_FAILED", retryable: true });
  expect(uploads).toHaveLength(0);
  expect(rows.size).toBe(0);
  vi.restoreAllMocks();
});

test("deletes uploads from catalog before AI Search, and never deletes repository documents", async () => {
  const { store, items, order } = fakeStore(["repo--bagaj.md", "salon.md"]);
  const { catalog, rows } = fakeCatalog(order);
  rows.set("salon.md", {
    key: "salon.md",
    aiSearchId: "id1",
    title: "Salon",
    summary: "Salon özeti.",
    contentHash: "h1",
    source: "upload",
    status: "ready",
    updatedAt: 1,
  });

  expect(await deleteDocument(store, catalog, "id0")).toMatchObject({ ok: false });
  expect(await deleteDocument(store, catalog, "id1")).toEqual({ ok: true, data: null });
  expect(order).toEqual(["catalog:salon.md", "aiSearch:id1"]);
  expect(rows.has("salon.md")).toBe(false);
  expect(items.map((item) => item.key)).toEqual(["repo--bagaj.md"]);
});

test("listDocuments does not let a lagging list entry revert an indexing replacement upload", async () => {
  const { store } = fakeStore(["yaz.md"]);
  const { catalog, rows } = fakeCatalog();
  rows.set("yaz.md", {
    key: "yaz.md",
    aiSearchId: "id-new",
    title: "Yaz v2",
    summary: "Yeni sürüm.",
    contentHash: "h2",
    source: "upload",
    status: "indexing",
    updatedAt: 50,
  });
  await listDocuments(store, catalog, 60);
  expect(rows.get("yaz.md")).toMatchObject({ aiSearchId: "id-new", status: "indexing" });
});

test("syncIndexingStatuses queries by aiSearchId, ignores other items and times out", async () => {
  const items = new Map([
    ["id-new", { id: "id-new", key: "yaz.md", status: "completed" }],
    ["id-err", { id: "id-err", key: "bozuk.md", status: "error" }],
  ]);
  const list = vi.fn(async () => ({
    result: [{ id: "id-old", key: "yaz.md", status: "completed" }],
  }));
  const store: DocumentStore = {
    items: {
      list,
      upload: async () => ({ id: "unused" }),
      get: (id) => ({
        info: async () => {
          const item = items.get(id);
          if (!item) throw new Error("missing");
          return item;
        },
      }),
      delete: async () => {},
    },
  };
  const { catalog, rows } = fakeCatalog();
  rows.set("yaz.md", {
    key: "yaz.md",
    aiSearchId: "id-new",
    title: "Yaz",
    summary: "Özet.",
    contentHash: "h1",
    source: "upload",
    status: "indexing",
    updatedAt: 1,
  });
  rows.set("bozuk.md", {
    key: "bozuk.md",
    aiSearchId: "id-err",
    title: "Bozuk",
    summary: "Özet.",
    contentHash: "h2",
    source: "upload",
    status: "indexing",
    updatedAt: 1,
  });
  await syncIndexingStatuses(store, catalog, 99);
  expect(list).not.toHaveBeenCalled();
  expect(rows.get("yaz.md")).toMatchObject({
    aiSearchId: "id-new",
    status: "ready",
    updatedAt: 99,
  });
  expect(rows.get("bozuk.md")).toMatchObject({
    aiSearchId: "id-err",
    status: "failed",
    updatedAt: 99,
  });

  // Timeout cleanly when AI Search stalls.
  vi.useFakeTimers();
  rows.set("yavas.md", {
    key: "yavas.md",
    aiSearchId: "id-slow",
    title: "Yavaş",
    summary: "Özet.",
    contentHash: "h3",
    source: "upload",
    status: "indexing",
    updatedAt: 1,
  });
  const slowStore: DocumentStore = {
    items: {
      list,
      upload: async () => ({ id: "unused" }),
      get: () => ({ info: () => new Promise(() => {}) }),
      delete: async () => {},
    },
  };
  const pending = syncIndexingStatuses(slowStore, catalog, 100, 50);
  const assertion = expect(pending).rejects.toThrow("timed out");
  await vi.advanceTimersByTimeAsync(50);
  await assertion;
  vi.useRealTimers();
});

test("re-uploading changed content re-summarizes, keeps old row on failure, and rolls back on upsert error", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  const { store, uploads, order } = fakeStore();
  const { catalog, rows } = fakeCatalog(order);
  const okSummarize = vi.fn<DocumentSummarizer>(async () => ({
    title: "<b>İlk</b>",
    summary: "<script>İlk özet.</script>",
  }));

  expect(
    await uploadDocument(store, catalog, new File(["v1"], "plan.md"), okSummarize, 1),
  ).toMatchObject({ ok: true, data: { title: "bİlk/b", summary: "scriptİlk özet./script" } });
  expect(rows.get("plan.md")?.summary).toBe("scriptİlk özet./script");

  const failSummarize = vi.fn<DocumentSummarizer>(async () => {
    throw new Error("model down");
  });
  expect(
    await uploadDocument(store, catalog, new File(["v2"], "plan.md"), failSummarize, 2),
  ).toMatchObject({ ok: false, code: "SUMMARY_FAILED", retryable: true });
  expect(failSummarize).toHaveBeenCalledTimes(1);
  expect(uploads).toHaveLength(1);
  expect(rows.get("plan.md")?.summary).toBe("scriptİlk özet./script");

  // If catalog.upsert throws after AI Search upload, roll back the uploaded AI Search item.
  const failingCatalog: CatalogStore = {
    ...catalog,
    upsert: async () => {
      throw new Error("d1 write failed");
    },
  };
  await expect(
    uploadDocument(store, failingCatalog, new File(["v3"], "plan.md"), okSummarize, 3),
  ).rejects.toThrow("d1 write failed");
  expect(order).toContain("aiSearch:new");
  vi.restoreAllMocks();
});
