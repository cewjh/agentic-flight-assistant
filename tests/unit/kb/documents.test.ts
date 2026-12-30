import { expect, test } from "vitest";
import {
  type DocumentStore,
  deleteDocument,
  documentName,
  listDocuments,
  MAX_FILE_BYTES,
  uploadDocument,
} from "../../../server/kb/documents.ts";

function fakeStore(keys: string[] = []) {
  const items = keys.map((key, i) => ({ id: `id${i}`, key, status: "completed" }));
  const uploads: { name: string; type: string; metadata: Record<string, string> }[] = [];
  const store: DocumentStore = {
    items: {
      list: async ({ page, per_page }) => ({
        result: items.slice((page - 1) * per_page, page * per_page),
      }),
      upload: async (name, content, { metadata }) => {
        uploads.push({ name, type: content.type, metadata });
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
        items.splice(
          items.findIndex((item) => item.id === id),
          1,
        );
      },
    },
  };
  return { store, uploads, items };
}

test("lists every page, uploads before repository documents", async () => {
  const keys = Array.from({ length: 60 }, (_, i) => `repo--${String(i).padStart(2, "0")}.md`);
  const documents = await listDocuments(fakeStore([...keys, "yaz.md"]).store);
  expect(documents).toHaveLength(61);
  expect(documents[0]).toEqual({
    id: "id60",
    name: "yaz.md",
    title: "yaz.md",
    status: "ready",
    fromRepo: false,
  });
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

test("uses the heading as title and refuses unusable files", async () => {
  const { store, uploads } = fakeStore();
  const upload = (name: string, content: string | Uint8Array<ArrayBuffer>) =>
    uploadDocument(store, new File([content], name));
  expect(await upload("salon.md", "# Yolcu salonu\n\nÜst katta.")).toMatchObject({ ok: true });
  expect(uploads).toEqual([
    { name: "salon.md", type: "text/markdown", metadata: { title: "Yolcu salonu" } },
  ]);
  expect(await upload("bos.md", "")).toMatchObject({ ok: false });
  expect(await upload("a.docx", "x")).toMatchObject({ ok: false });
  expect(await upload("b.txt", new Uint8Array(MAX_FILE_BYTES + 1))).toMatchObject({ ok: false });
  expect(uploads).toHaveLength(1);
});

test("deletes uploads but not repository documents", async () => {
  const { store, items } = fakeStore(["repo--bagaj.md", "salon.md"]);
  expect(await deleteDocument(store, "id0")).toMatchObject({ ok: false });
  expect(await deleteDocument(store, "id1")).toEqual({ ok: true, data: null });
  expect(items.map((item) => item.key)).toEqual(["repo--bagaj.md"]);
});
