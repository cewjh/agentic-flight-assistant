// The documents of the knowledge base, for the admin panel.
import { fail, ok, type Result } from "../domain/result.ts";
import { REPO_PREFIX } from "./search.ts";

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
  status: "ready" | "indexing" | "failed";
  /** Comes from kb/ in the repository, and the next sync would bring it back. */
  fromRepo: boolean;
};

const isFromRepo = (key: string) => key.startsWith(REPO_PREFIX);

function toView({ id, key, status, metadata }: Item): DocumentView {
  const fromRepo = isFromRepo(key);
  const name = fromRepo ? key.slice(REPO_PREFIX.length) : key;
  return {
    id,
    name,
    title: typeof metadata?.title === "string" ? metadata.title : name,
    status:
      status === "completed"
        ? "ready"
        : status === "error" || status === "skipped"
          ? "failed"
          : "indexing",
    fromRepo,
  };
}

/** Uploads first, then the ones from the repository. */
export async function listDocuments(store: DocumentStore): Promise<DocumentView[]> {
  const items: Item[] = [];
  for (let page = 1; ; page++) {
    const { result } = await store.items.list({ page, per_page: PAGE_SIZE });
    items.push(...result);
    if (result.length < PAGE_SIZE) break;
  }
  return items
    .map(toView)
    .sort((a, b) => Number(a.fromRepo) - Number(b.fromRepo) || a.name.localeCompare(b.name, "tr"));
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

/** A file with the same name replaces the earlier one. */
export async function uploadDocument(
  store: DocumentStore,
  file: File,
): Promise<Result<{ id: string; name: string }>> {
  const name = documentName(file.name);
  if (!name) return fail("INVALID_INPUT", `Only ${ACCEPTED.join(", ")} files can be added.`);
  if (file.size === 0) return fail("INVALID_INPUT", "The file is empty.");
  if (file.size > MAX_FILE_BYTES) return fail("INVALID_INPUT", "The file is larger than 2 MB.");
  const isPdf = name.endsWith(".pdf");
  const heading = isPdf ? undefined : /^#\s+(.+)$/m.exec(await file.text())?.[1]?.trim();
  const title = (heading ?? file.name.replace(/\.[^.]+$/, "")).slice(0, 120);
  const type = TYPES[name.slice(name.lastIndexOf(".") + 1)];
  const content = new Blob([await file.arrayBuffer()], { type });
  const { id } = await store.items.upload(name, content, { metadata: { title } });
  return ok({ id, name });
}

export async function deleteDocument(store: DocumentStore, id: string): Promise<Result<null>> {
  // Looked up again: the ID comes from the browser.
  const item = await store.items.get(id).info();
  if (isFromRepo(item.key)) {
    return fail("INVALID_INPUT", "This document belongs to the repository. Remove it from kb/.");
  }
  await store.items.delete(id);
  return ok(null);
}
