# Yelkovan Hava Yolları

A demo website for a fictional airline with a chat assistant that handles booking operations. The assistant searches flights, books tickets, cancels reservations, and changes dates; it asks for user approval before every write operation. There are no real flights, payments, or passenger data.

- [Architecture and design rationale](./docs/ARCHITECTURE.md)
- [Design guidelines](./DESIGN.md)

## Running locally

Requires Node 22.22 or higher and pnpm.

```sh
pnpm install
pnpm dev:fake
```

The site opens at <http://localhost:5174>. `dev:fake` requires no account or API keys: the assistant runs with a scripted model and knowledge base search is disabled.

To run with the real model, create two files in the project root; neither is committed to git.

| File        | Values                                                                                              |
| ----------- | --------------------------------------------------------------------------------------------------- |
| `.dev.vars` | `GEMINI_API_KEY`, `TURNSTILE_SECRET_KEY`, `SESSION_SECRET` (at least 32 characters), `ADMIN_PASSWORD` |
| `.env`      | `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID` (for knowledge base search)                         |

For `TURNSTILE_SECRET_KEY`, the test key in `.dev.vars.fake.example` is sufficient. For evals, also add `LANGFUSE_PUBLIC_KEY`, `LANGFUSE_SECRET_KEY`, and `LANGFUSE_BASE_URL` to `.dev.vars`.

```sh
pnpm db:migrate:local
pnpm dev
```

## Commands

| Command           | Description                                                     |
| ----------------- | --------------------------------------------------------------- |
| `pnpm verify`     | Lint, typecheck, tests, and build                               |
| `pnpm test:e2e`   | Browser tests (run `pnpm exec playwright install chromium` first) |
| `pnpm eval`       | 15 scenarios against the real model                             |
| `pnpm kb:sync kb` | Syncs `kb/` documents to the live knowledge base                |

The admin panel is available at `/admin`.
