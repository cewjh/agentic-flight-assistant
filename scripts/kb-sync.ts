// Brings an AI Search instance in line with kb/*.md. Usage: pnpm kb:sync <kb-dev|kb>
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { REPO_PREFIX } from "../server/kb/search.ts";
import { ApiError, api, type Item, listItems } from "./kb-api.ts";

const INSTANCES = ["kb-dev", "kb"];
const KB_DIR = new URL("../kb/", import.meta.url);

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

async function upload(name: string, doc: ReturnType<typeof localDocuments>[number]) {
  const form = new FormData();
  form.set("file", new Blob([doc.content], { type: "text/markdown" }), doc.key);
  form.set("metadata", JSON.stringify({ title: doc.title, hash: doc.hash }));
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
for (const doc of changed) uploaded.push((await upload(name, doc)).id);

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
