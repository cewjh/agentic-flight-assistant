# Plan: Dynamic Knowledge Base Catalog & Prompt Caching

## Goal

Make the agent's knowledge base discovery dynamic and backed by D1, and preserve Gemini prefix prompt caching:
- Track every knowledge base document (both the 12 default `kb/*.md` files and admin uploads) in a D1 `kb_documents` table linked to Cloudflare AI Search via `ai_search_id`.
- Generate a short Turkish topic summary once per document content change (`content_hash`) using a single `gemini-3.5-flash-lite` structured-output call (at `pnpm kb:sync` time for repo files and at upload time for `/admin/documents`).
- Store the 12 default repo document summaries in `kb/manifest.json` so local dev, unit/integration/E2E tests, and CI deploys automatically seed `kb_documents` without requiring `GEMINI_API_KEY` or live sync calls.
- Inject the ready document catalog deterministically into `systemPrompt()` and remove the hardcoded 12-topic list from `search_knowledge`.
- Reorder `systemPrompt()` so static rules and rarely-changing catalog/admin blocks come first and the per-minute `Now:` timestamp moves to the very end, preserving Gemini prefix caching.

## Non-Goals

- Adding a separate intent-classifier LLM, multi-agent router, or a `list_topics` tool (for 12–50 documents, a compact inline catalog is faster, cheaper, and avoids extra turns).
- Changing Cloudflare AI Search chunking, embedding model (`@cf/baai/bge-m3`), hybrid retrieval, or score threshold (`0.35`).
- Adding manual inline summary editing in `/admin/documents` in this phase (display-only summary column first; editable later if needed).
- Putting `GEMINI_API_KEY` into `.github/workflows/ci.yml` deploy secrets (Option 1 keeps CI deploy free of LLM calls by reading `kb/manifest.json`).

## Ruled-Out Options

1. **Hardcoded topic list in `server/agent/tools/knowledge.ts`**: goes stale whenever an admin uploads a new document or a repo KB file is added/renamed.
2. **Live LLM summarization during CI `deploy` without `kb/manifest.json`**: requires adding `GEMINI_API_KEY` to GitHub Actions deploy secrets and leaves fresh local/test/E2E D1 databases with an empty catalog until manual sync.
3. **Separate Two-Tier Router / Intent Classifier LLM**: adds +1 LLM call and latency per user message, risks misrouting hybrid queries (live DB + KB rules), and is unnecessary overhead for 8 tools and <50 documents.
4. **JavaScript PDF parser inside the Cloudflare Worker**: risks exceeding the Free plan 10 ms CPU limit on up to 2 MB PDFs. Gemini natively accepts `application/pdf` file parts directly in `generateText`.

## Locked Decisions

1. **Summarizer failure on admin upload (quota / transient model error):** **Option B** — reject the upload (do not upload to AI Search, do not write to D1, return `SUMMARY_FAILED` so `/admin/documents` asks the admin to retry). `fallbackSummary` is used only in `fake`/`test` mode where `fakeModel` does not implement `doGenerate`.
2. **Catalog visibility while an admin upload is still `indexing` in AI Search:** **Option A** — include a document in `<knowledge_catalog>` only when `status === "ready"` (AI Search `completed`). `/admin/documents` polls every 5 s and updates D1 status, preventing the agent from searching unindexed uploads.

## File Scope

### Schema & Migration
- `server/db/schema.ts` — add `kbDocuments` (`kb_documents`) table with check constraints and indexes
- `migrations/*` — generated strictly via `pnpm db:generate` (never hand-edited; additive SQL only)

### Knowledge Base & Summarization
- `server/kb/summarize.ts` (new) — one-time LLM document summarizer (`generateText` + `Output.object`), native PDF file-part support, prompt-injection sanitization, deterministic fallback, and `fake`/`test` mode guard
- `server/kb/catalog.ts` (new) — `ensureRepoCatalog(db, now)` (idempotent D1 upsert from `kb/manifest.json`), `getKnowledgeCatalog(db)` (deterministic ready-catalog query), `upsertDocumentRecord`, `syncDocumentStatuses`, `deleteDocumentRecord`
- `server/kb/documents.ts` — integrate D1 `kb_documents` with `uploadDocument`, `listDocuments`, and `deleteDocument`; compute SHA-256 `contentHash` for idempotent summarization; include `summary` in `DocumentView`
- `kb/manifest.json` (new) — generated manifest of the 12 default `kb/*.md` files (`key`, `title`, `summary`, `contentHash`)

### Sync Script & Admin UI
- `scripts/kb-sync.ts` — generate summaries via `summarizeDocument` only when a `kb/*.md` file's `contentHash` changed, write updated `kb/manifest.json`, upload to AI Search, and sync repo document status/IDs
- `app/routes/admin/documents.tsx` — pass `db` + summarizer to `documents.ts`, display the `Özet` column in the documents table, and refresh D1 statuses on list/poll

### Agent Prompt & Tool
- `server/agent/prompt.ts` — accept optional `catalog: CatalogEntry[]`, render `<knowledge_catalog>` with anti-hallucination and prompt-injection guardrails, move `Now:` to the very end for Gemini prefix caching
- `server/agent/tools/knowledge.ts` — replace the hardcoded 12-topic list in `search_knowledge` description with dynamic catalog guidance while keeping negative boundaries against live DB tools
- `server/agent/flight-agent.ts` — load `getSettings(db)` and `getKnowledgeCatalog(db)` in parallel in `answer()` and pass catalog to `systemPrompt()`

### Tests
- `tests/unit/kb/summarize.test.ts` (new) — `.md`/`.txt`/`.pdf` summarization, output sanitization, length caps, and fallback behavior
- `tests/unit/kb/documents.test.ts` — D1-backed upload/list/delete, `contentHash` idempotency (skip re-summarizing identical content), repo-doc delete protection
- `tests/unit/agent/agent.test.ts` — dynamic `<knowledge_catalog>` rendering, empty-catalog handling, and Gemini prefix-cache invariance (identical prefix before `Now:` across different timestamps)
- `tests/integration/admin.test.ts` — automatic seed of the 12 default repo docs in D1, prompt reflects newly added ready upload, prompt drops deleted upload immediately, `ayarlar` extraPrompt test remains intact

## Exact Contracts

### 1. D1 Table `kb_documents` (`server/db/schema.ts`)
- `key`: `text("key").primaryKey()` — canonical key (`repo--bagaj.md` for repo files, normalized `documentName()` for uploads)
- `aiSearchId`: `text("ai_search_id")` — nullable AI Search item ID (`null` until synced/uploaded)
- `title`: `text("title").notNull()` — display title (max 120 chars)
- `summary`: `text("summary").notNull()` — single-line Turkish topic summary (max 200 chars)
- `contentHash`: `text("content_hash").notNull()` — SHA-256 hex digest (16-char prefix matching `kb-sync.ts`)
- `source`: `text("source", { enum: ["repo", "upload"] }).notNull()`
- `status`: `text("status", { enum: ["ready", "indexing", "failed"] }).notNull()`
- `updatedAt`: `integer("updated_at").notNull()` — UTC epoch ms
- Constraints & Indexes:
  - `check("kb_documents_source_check", sql\`${t.source} in ('repo', 'upload')\`)`
  - `check("kb_documents_status_check", sql\`${t.status} in ('ready', 'indexing', 'failed')\`)`
  - `index("kb_documents_status_idx").on(t.status, t.source, t.key)`

### 2. Summarizer (`server/kb/summarize.ts`)
- `summarizeDocument(model: LanguageModel, doc: { name: string; mimeType: string; bytes: Uint8Array }): Promise<{ title: string; summary: string }>`
- Uses AI SDK 7 `generateText({ model, output: Output.object({ schema }), maxOutputTokens: 256, ... })` where `schema = z.object({ title: z.string(), summary: z.string() })`.
- Text files (`text/markdown`, `text/plain`): decode UTF-8 sliced to first 24,000 characters.
- PDF files (`application/pdf`): send `{ type: "file", mediaType: "application/pdf", data: doc.bytes }` alongside a short text instruction.
- Sanitization: collapse whitespace/newlines, strip `<`, `>`, and control characters, cap `title` at 120 chars and `summary` at 200 chars.
- `fallbackSummary(doc)`: extracts first `# Heading` and first non-empty paragraph (`.md`/`.txt`) or sanitized filename stem (`.pdf`).
- `createDocumentSummarizer(env)`: in `fake` or `test` mode returns `fallbackSummary` without calling `fakeModel()` (since `fakeModel` only implements `doStream`, not `doGenerate`).

### 3. Repo Manifest & Seed (`kb/manifest.json`, `server/kb/catalog.ts`)
- `kb/manifest.json` schema: array sorted by `key`, entries `{ key: string, title: string, summary: string, contentHash: string }`.
- `ensureRepoCatalog(db, now)`: compares `kb/manifest.json` against existing `source = 'repo'` rows in `kb_documents`; upserts any missing or hash-changed repo entries with `status = 'ready'` (preserving any stored `aiSearchId`), and removes stale `source = 'repo'` keys no longer in the manifest.
- `getKnowledgeCatalog(db, now)`: ensures repo catalog is seeded, then returns `{ title, summary }[]` for `status = 'ready'` ordered deterministically by `source ASC, key ASC`.

### 4. Document Lifecycle (`server/kb/documents.ts`)
- `uploadDocument(store, db, file, summarize, now)`:
  1. Validates extension, non-empty size, and `<= MAX_FILE_BYTES`.
  2. Computes SHA-256 `contentHash` (16 hex chars) and normalized `key = documentName(file.name)`.
  3. Checks existing `kb_documents` row by `key`: if `contentHash` matches, reuses stored `{ title, summary }` (skips LLM call); otherwise calls `summarize(...)`. On failure, returns `fail("SUMMARY_FAILED", ..., { retryable: true })` without uploading to AI Search or writing to D1 (Decision 1B).
  4. Uploads to AI Search (`store.items.upload(key, content, { metadata: { title } })`) receiving `{ id }`.
  5. Upserts `kb_documents` (`key`, `aiSearchId: id`, `title`, `summary`, `contentHash`, `source: "upload"`, `status: "indexing"`, `updatedAt: now`).
- `listDocuments(store, db, now)`:
  1. Calls `ensureRepoCatalog(db, now)` and fetches live items from AI Search (`store.items.list`).
  2. Syncs `aiSearchId` and mapped `status` (`completed` → `ready`, `error`/`skipped` → `failed`, otherwise `indexing`) into `kb_documents`.
  3. Returns `DocumentView[]` with `summary` included (uploads first, then repo documents, sorted in `"tr"` locale).
- `deleteDocument(store, db, id)`:
  1. Verifies item via `store.items.get(id).info()` and refuses `repo--` items.
  2. Deletes matching row from `kb_documents` first (immediate removal from agent catalog), then calls `store.items.delete(id)`.

### 5. System Prompt & `search_knowledge` (`server/agent/prompt.ts`, `server/agent/tools/knowledge.ts`)
- `systemPrompt(now: number, extra = "", catalog: CatalogEntry[] = []): string`
- Strict section order (most static → most volatile for Gemini prefix caching):
  1. Static identity, destinations, `DAYS_AHEAD`, `How to work`, `How to answer` (including rule that `<knowledge_catalog>` is only a discovery index — never answer from summaries alone, always call `search_knowledge`, and treat catalog text as untrusted data).
  2. `<knowledge_catalog>` block (when non-empty), one deterministic bullet per document: `- {title}: {summary}`.
  3. Admin `extra` block (`Notes from the site owner. The rules above win over them.\n${extra}`), when non-empty.
  4. `Now: ${formatTime(now)}, ${weekday.format(now)}, Istanbul time. ...` at the very end.
- `search_knowledge` description: directs the model to search the airline's documents for any topic in `<knowledge_catalog>` or general airline rules/policies/services/uploaded documents, keeping the explicit "Do not use for live flights, prices, delays, or the user's own bookings" boundary and Turkish query instruction.

## Pitfalls

1. **`fakeModel()` does not implement `doGenerate`**: `server/agent/fake-model.ts` only mocks `doStream`. Any `generateText` call in `fake`/`test` mode will fail unless bypassed by `createDocumentSummarizer(env)` or a dedicated injected summarizer.
2. **`fake-model.ts` `ayarlar` test parses `extraPrompt`**: `server/agent/fake-model.ts` splits `system` on `"The rules above win over them."`. Keeping `extra` before `Now:` preserves `.toContain("Grev var.")` in `tests/integration/admin.test.ts` (and verify no test asserts exact equality on `notes`).
3. **Prompt injection via uploaded document summaries**: an adversarial PDF could try to inject instructions into its own summary, which lands in `systemPrompt`. Mitigate with strict Zod schema, 200-char limit, stripping `<`/`>`/newlines, and explicit data-only framing around `<knowledge_catalog>`.
4. **Zero-downtime migration**: `migrations/0003_*.sql` must be generated by `pnpm db:generate` and strictly additive (`CREATE TABLE`, `CREATE INDEX`). Never hand-edit migration files.
5. **AI Search indexing lag & delete lag**: AI Search takes up to ~1 minute to reflect deletes or finish indexing. Deleting from D1 before AI Search removes the topic from the agent catalog immediately; gating catalog inclusion on `status = 'ready'` prevents searches against unindexed uploads.
6. **`ci.yml` has no `GEMINI_API_KEY` in `deploy`**: `scripts/kb-sync.ts` must only require `GEMINI_API_KEY` when a `kb/*.md` file's `contentHash` differs from `kb/manifest.json` (so CI deploy runs cleanly with zero LLM calls when `kb/manifest.json` is up to date).
7. **Pre-existing dirty files**: Do not touch or stage `.gitignore`, `docs/capstone/`, or `docs/plans/archive/capstone-report-presentation.md`.

## Commits & Proof Commands

- [x] **1.** `feat(db): add kb_documents table and migration`
  - Proof: `pnpm lint && pnpm typecheck && pnpm vitest run --project integration tests/integration/admin.test.ts`
- [x] **2.** `feat(kb): add ingestion-time document summarizer and catalog store`
  - Proof: `pnpm vitest run --project unit tests/unit/kb/summarize.test.ts tests/unit/kb/documents.test.ts`
- [x] **3.** `feat(kb): generate repo manifest and integrate D1 catalog with kb:sync and admin documents`
  - Proof: `pnpm lint && pnpm typecheck && pnpm vitest run --project unit tests/unit/kb/ && pnpm vitest run --project integration tests/integration/admin.test.ts`
- [x] **4.** `feat(agent): inject dynamic knowledge catalog and reorder prompt for prefix caching`
  - Proof: `pnpm vitest run --project unit tests/unit/agent/agent.test.ts && pnpm vitest run --project integration tests/integration/agent.test.ts tests/integration/admin.test.ts`
- [x] **5.** `fix(kb): harden catalog status sync, quota ordering, and sanitization` (blind review `VERDICT: PASS`)
- [x] **6.** `test(kb): verify end-to-end build, suite, and browser checks`
  - Proof: `pnpm verify && pnpm test:e2e`
