// Brings an AI Search instance and kb/manifest.json in line with kb/*.md.
// Usage: pnpm kb:sync <kb-dev|kb>
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { createGoogle } from "@ai-sdk/google";
import type { ManifestEntry } from "../server/kb/catalog.ts";
import { REPO_PREFIX } from "../server/kb/search.ts";
import { summarizeDocument } from "../server/kb/summarize.ts";
import { ApiError, api, type Item, listItems } from "./kb-api.ts";

const INSTANCES = ["kb-dev", "kb"];
const KB_DIR = new URL("../kb/", import.meta.url);
const MANIFEST_PATH = new URL("../kb/manifest.json", import.meta.url);

// The embedding model cannot change once the instance exists.
const SETTINGS = {
  embedding_model: "@cf/baai/bge-m3",
  chunk_size: 400,
  // A percentage, not a token count.
  chunk_overlap: 10,
  index_method: { vector: true, keyword: true },
  fusion_method: "rrf",
  indexing_options: { keyword_tokenizer: "trigram" },
  retrieval_options: { keyword_match_mode: "or" },
  reranking: false,
  cache: false,
  custom_metadata: [
    { field_name: "title", data_type: "text" },
    { field_name: "hash", data_type: "text" },
  ],
};

async function ensureInstance(name: string): Promise<string> {
  try {
    const existing = await api<{
      embedding_model?: string;
      indexing_options?: { keyword_tokenizer?: string };
    }>(`/${name}`);
    const tokenizer = existing.indexing_options?.keyword_tokenizer;
    if (
      existing.embedding_model !== SETTINGS.embedding_model ||
      tokenizer !== SETTINGS.indexing_options.keyword_tokenizer
    ) {
      throw new Error(
        `${name} exists with ${existing.embedding_model} and ${tokenizer}; delete it first.`,
      );
    }
    return "exists";
  } catch (error) {
    if (!(error instanceof ApiError) || error.status !== 404) throw error;
    await api("", { method: "POST", body: JSON.stringify({ id: name, ...SETTINGS }) });
    return "created";
  }
}

function readManifest(): Map<string, ManifestEntry> {
  if (!existsSync(MANIFEST_PATH)) return new Map();
  const entries = JSON.parse(readFileSync(MANIFEST_PATH, "utf8")) as ManifestEntry[];
  return new Map(entries.map((entry) => [entry.key, entry]));
}

function localDocuments() {
  return readdirSync(KB_DIR)
    .filter((file) => file.endsWith(".md"))
    .sort()
    .map((file) => {
      // Normalised, so a Windows checkout does not look like a changed document.
      const content = readFileSync(new URL(file, KB_DIR), "utf8").replaceAll("\r\n", "\n");
      const title = /^# (.+)$/m.exec(content)?.[1]?.trim() ?? file.slice(0, -3);
      const hash = createHash("sha256").update(content).digest("hex").slice(0, 16);
      return { key: `${REPO_PREFIX}${file}`, content, title, hash };
    });
}

async function syncManifest(
  documents: ReturnType<typeof localDocuments>,
): Promise<Map<string, ManifestEntry>> {
  const existing = readManifest();
  const next: ManifestEntry[] = [];
  let changed = false;

  for (const doc of documents) {
    const saved = existing.get(doc.key);
    if (saved && saved.contentHash === doc.hash) {
      next.push(saved);
      continue;
    }
    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) {
      throw new Error(
        `GEMINI_API_KEY is required to summarize changed document ${doc.key}. Run pnpm kb:sync locally and commit kb/manifest.json.`,
      );
    }
    const model = createGoogle({ apiKey })("gemini-3.5-flash-lite");
    const generated = await summarizeDocument(model, {
      name: doc.key.slice(REPO_PREFIX.length),
      mimeType: "text/markdown",
      bytes: new TextEncoder().encode(doc.content),
    });
    next.push({
      key: doc.key,
      title: generated.title,
      summary: generated.summary,
      contentHash: doc.hash,
    });
    changed = true;
  }

  const wanted = new Set(documents.map((doc) => doc.key));
  for (const key of existing.keys()) {
    if (!wanted.has(key)) changed = true;
  }

  next.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  if (changed) {
    writeFileSync(MANIFEST_PATH, `${JSON.stringify(next, null, 2)}\n`, "utf8");
  }
  return new Map(next.map((entry) => [entry.key, entry]));
}

async function upload(name: string, doc: ReturnType<typeof localDocuments>[number], title: string) {
  const form = new FormData();
  form.set("file", new Blob([doc.content], { type: "text/markdown" }), doc.key);
  form.set("metadata", JSON.stringify({ title, hash: doc.hash }));
  return await api<Item>(`/${name}/items`, { method: "POST", body: form });
}

const busy = (item: Item) => item.status === "queued" || item.status === "running";

/** Asks for each item by ID, because the item list lags behind new uploads. */
async function waitForIndexing(name: string, ids: string[]): Promise<Item[]> {
  const deadline = Date.now() + 8 * 60_000;
  for (;;) {
    const items = await Promise.all(ids.map((id) => api<Item>(`/${name}/items/${id}`)));
    if (!items.some(busy)) return items;
    if (Date.now() > deadline)
      throw new Error("Indexing is not finished. Run the sync again later.");
    await new Promise((resolve) => setTimeout(resolve, 5_000));
  }
}

const name = process.argv[2];
if (!name || !INSTANCES.includes(name)) {
  console.error(`Usage: pnpm kb:sync <${INSTANCES.join("|")}>`);
  process.exit(1);
}

const state = await ensureInstance(name);
const documents = localDocuments();
const manifest = await syncManifest(documents);
// An earlier run may have stopped while indexing: settle that before comparing.
const unfinished = (await listItems(name)).filter(busy);
await waitForIndexing(
  name,
  unfinished.map((item) => item.id),
);
const before = await listItems(name);
const current = new Map(before.map((item) => [item.key, item]));

const changed = documents.filter((doc) => {
  const item = current.get(doc.key);
  return item?.status !== "completed" || item.metadata?.hash !== doc.hash;
});
const uploaded: string[] = [];
for (const doc of changed) {
  const title = manifest.get(doc.key)?.title ?? doc.title;
  uploaded.push((await upload(name, doc, title)).id);
}

const wanted = new Set(documents.map((doc) => doc.key));
const stale = before.filter((item) => item.key.startsWith(REPO_PREFIX) && !wanted.has(item.key));

const indexed = await waitForIndexing(name, uploaded);
const failed = indexed.filter((item) => item.status !== "completed");
if (failed.length > 0) {
  console.error(`Not indexed: ${failed.map((item) => `${item.key} (${item.status})`).join(", ")}`);
  process.exit(1);
}
// Only now: a renamed document must not be missing until its new version can be found.
for (const item of stale) await api(`/${name}/items/${item.id}`, { method: "DELETE" });
console.log(
  `${name} (${state}): ${changed.length} uploaded, ${stale.length} removed, ${documents.length - changed.length} unchanged.`,
);
