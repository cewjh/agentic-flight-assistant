# Repository Guidelines for AI Agents

> Read [`docs/NOW.md`](./docs/NOW.md) before starting non-trivial work.

A demo website of one fictional airline with a tool-using chat agent. Every booking operation happens in the chat; the site is a showcase. TypeScript, one package, one Cloudflare Worker.

## 1. Commands

- **Install:** `pnpm install`
- **Dev:** `pnpm dev`
- **Lint / format:** `pnpm lint` / `pnpm format`
- **Typecheck:** `pnpm typecheck` (also regenerates `.cloudflare/types`)
- **Fast tests:** `pnpm test:unit`
- **All tests:** `pnpm test`
- **Full verify (before every push):** `pnpm verify`

## 2. Hard Boundaries

- **Generated, never hand-edit:** `.cloudflare/`, `.react-router/`, `migrations/` (made by `drizzle-kit generate`), `pnpm-lock.yaml`.
- **`server/domain/` is pure business logic.** It must not import from `app/`, React, or the AI SDK.
- **`server/domain/policy.ts` is the only place for refund, fee and deadline numbers.** The LLM never calculates money.
- **Identity comes from the session, never from the model or the client.** Tool schemas must not contain a session or user ID. The Worker picks the agent instance from the cookie.
- **Writes need a pending action.** Booking, cancelling and changing go through `preparePendingAction()` and `commitPendingAction()`. No pending record means no write. Approval cards show database values, never model text.
- **Tools return `{ ok: false, code, message, retryable }` for expected failures** instead of throwing.
- **Use `cf`, not Wrangler.** Do not add a Wrangler config file. `cf d1 migrations apply` targets the live database unless you pass `--local`.
- **`agents`, `@cloudflare/ai-chat` and `@json-render/*` are pre-1.0:** pin exact versions. `tests/contract/` pins the approval behaviour we depend on; run it after every upgrade of these or of `ai`.
- **pnpm rejects packages published less than 24 hours ago**, and CI fails on them. Pick an older version; do not relax the rule or add exclusions.
- Money is an integer in kuruş. Time is stored in UTC and shown in `Europe/Istanbul`. Use the `tr` locale for case-insensitive matching.
- User-facing UI, chat, and knowledge base content is Turkish. All code, routes, CSS tokens, engineering docs, eval code/logs, and commit messages are English.

## 3. Planning

- **Tiny fixes (1-2 files, clear scope):** implement and verify directly.
- **Smallest complete design:** one mechanism that meets the request and the boundaries above. Add layers only for a concrete need. This is a demo; avoid over-engineering.
- **The repository owner decides** architecture, technology, cost, anything hard to reverse, and visible behaviour. Bring 2-4 options with cost and a recommendation, then wait.
- **Everything else non-trivial:** short plan in chat, approval, then a self-contained plan in `docs/plans/active/` (`plan-feature`), executed with an independent reviewer (`orchestrate-work`).

## 4. Git, Secrets and Safety

- Conventional Commits with a scope. One logical change per commit. Never use `--no-verify`.
- Run `pnpm verify` after the last edit. Never claim a pass without seeing the output. Never weaken a test or an eval threshold to get one.
- Secrets live in `.dev.vars` (local), `.prod.vars` (uploaded to the live Worker) and `.env` (deploy tooling only). Never print, log, commit or paste their values. The Cloudflare token must not go in `.prod.vars`.
- Ask before deleting live data, moving to a paid plan, or any other irreversible step.
- No personal names, e-mail addresses or account IDs in code or docs.

## 5. Skills (`.agents/skills/`)

Open the matching `SKILL.md` first: planning → `plan-feature`; running a plan, subagents, reviews → `orchestrate-work`; tests, E2E, evals, release checks → `testing-qa`; commits, pushes, pull requests → `git-workflow`; ending a milestone or session → `handoff`.
