# Agentic Flight Assistant

[![CI](https://github.com/cewjh/agentic-flight-assistant/actions/workflows/ci.yml/badge.svg)](https://github.com/cewjh/agentic-flight-assistant/actions/workflows/ci.yml)
[![Evals](https://github.com/cewjh/agentic-flight-assistant/actions/workflows/eval.yml/badge.svg)](https://github.com/cewjh/agentic-flight-assistant/actions/workflows/eval.yml)
[![Stack](https://img.shields.io/badge/AI_SDK_v7_%7C_Agents_SDK-Cloudflare_Workers-09090B)](./cloudflare.config.ts)

Tool-using **agentic flight assistant** built for **Yelkovan Hava Yolları** (a fictional Istanbul Airport / İGA `IST` airline) as a single TypeScript package and **single Cloudflare Worker** (`cf` CLI, no Wrangler). All booking operations happen inside chat via a durable `FlightAgent` (`AIChatAgent` Durable Object), backed by 2-phase server-side HITL approval gates (`pending_actions` + `action_receipts`), code-enforced refund/fee arithmetic in integer kuruş, Cloudflare AI Search (`@cf/baai/bge-m3` + `trigram`) hybrid RAG, schema-enforced read-only `@json-render/react` GenUI, and code-scored Vitest + Langfuse evals.

> **Demo Scope & Local Execution:** There are no real flights, payments, or passenger data. User-facing UI, chat, and knowledge base documents are in **Turkish**; all code, routes, CSS tokens, engineering docs, and evals are in **English**. Run locally with zero accounts or API keys via `pnpm dev:fake` (scripted model, offline mode).

<p align="center">
  <img src="./docs/assets/chat-hitl-approval-hero.png" alt="Yelkovan Hava Yolları departure-clock hero with the embedded chat panel displaying a D1-backed HITL cancellation approval card for delayed flight YLK 103 (1.694 TL full refund, 0 TL fee, explicit approve and decline buttons)" width="100%" />
</p>

---

## Agentic Runtime & Orchestration Architecture

Rather than hardcoding conversation trees or trusting model-generated prices, the system separates **orchestration**, **approval & money enforcement**, **hybrid retrieval**, **presentation**, and **quota/telemetry** into explicit server-side layers inside one Cloudflare Worker.

```mermaid
flowchart LR
  UI["Browser\n(React Router 8 SSR + Chat + GenUI)"]
  EDGE["Single Cloudflare Worker\n(workers/app.ts · Session · Admin · Cron)"]
  DO["FlightAgent DO\n(AIChatAgent · 10-Step Loop · toolApproval)"]
  D1[("Cloudflare D1\n(Drizzle · Flights · Bookings · Pending Actions)")]
  KB[("Cloudflare AI Search\n(bge-m3 + trigram Hybrid KB)")]
  GW["AI Gateway\n(cf-aig-custom-cost · Daily Budget)"]
  LLM["Gemini\n(gemini-3.5-flash-lite · thinking: medium)"]
  OTLP["Cloudflare Agent Traces\n(env.OTLP · prod-only)"]

  UI -->|"HTTPS (SSR + REST)"| EDGE
  UI <-->|"WSS (/agents/*)"| EDGE
  EDGE -->|"Session cookie -> DO ID"| DO
  EDGE --> D1
  DO -->|"read/write tools"| D1
  DO -->|"search_knowledge"| KB
  DO --> GW --> LLM
  DO -. "Async telemetry" .-> OTLP
```

### 1. Durable Single-Agent Loop & Cost-Capped Gateway

- **Durable Object runtime ([`flight-agent.ts`](./server/agent/flight-agent.ts), [`route.ts`](./server/agent/route.ts)):** `FlightAgent` extends `@cloudflare/ai-chat@0.13.0`'s `AIChatAgent` with `sendIdentityOnConnect: false` (so conversation IDs never leak to the browser), `maxPersistedMessages = 100`, `messageConcurrency = "drop"`, and `onBeforeSubAgent` returning `404` to block URL-addressed nested agents.
- **Bounded loop & interruption recovery:** Runs up to `MAX_STEPS = 10` per turn; `prepareStep` forces `toolChoice: "none"` on the final step so visitors always receive a text synthesis. Custom `repairInterruptedToolPart` marks interrupted non-approval tool calls with an instruction to call `list_my_bookings` before claiming any write succeeded.
- **Gateway cost tracking & retry discipline ([`model.ts`](./server/agent/model.ts)):** Production requests pass through Cloudflare AI Gateway with `cf-aig-custom-cost` headers so custom model pricing counts toward the daily budget policy. Model calls use `maxRetries: 2` and `streamRetries: 1`, while the `noRetryOnDailyQuota` middleware turns exhausted daily `429` errors into non-retryable failures immediately.

### 2. Intent-Shaped Tool Surface (`8` Tools Across Read / View / Approved Write)

Control flow is LLM-driven—there is no intent classifier or sub-agent graph. Tool schemas never accept `sessionId` or user IDs; identity is derived strictly from the `__Host-session` cookie in the Worker.

| Tool | Type | Key Invariant / Design Property |
| :--- | :--- | :--- |
| `search_flights` | Read | Searches bookable flights by route, date, and passenger count within the 30-day rolling sale window. |
| `get_flight_status` | Read | Returns delay and cancellation status for a specific flight number and date. |
| `list_my_bookings` | Read | Lists only the session's bookings and attaches code-computed `refundIfCancelledNow` amounts. |
| `search_knowledge` | Read | Queries Cloudflare AI Search (hybrid vector + keyword) and drops weak matches below the vector score floor. |
| `show_comparison` | View | Composes a flight/fare comparison layout using flight IDs only—no writes, no model-supplied prices or times. |
| `book_flight` | Approved Write | Creates a booking after explicit card approval and D1 revalidation (seat count, price, sale window). |
| `cancel_booking` | Approved Write | Cancels an owned booking after explicit card approval using policy-computed refund/fee amounts. |
| `change_booking_date` | Approved Write | Moves an owned booking to another flight on the same route after explicit card approval. |

Expected failures return `{ ok: false, code, message, retryable, nextStep? }` instead of throwing so the agent can recover cleanly and explain next steps.

### 3. Server-Side 2-Phase HITL Writes & Deterministic Money Math

- **Prepare → Card → Revalidate → Atomic Commit ([`pending-actions.ts`](./server/domain/pending-actions.ts), [`write.ts`](./server/agent/tools/write.ts)):** When the model invokes a write tool, AI SDK v7's `toolApproval` callback calls `preparePendingAction()` to verify ownership and eligibility, compute exact amounts from D1, and insert a `pending_actions` row (10-minute TTL, idempotent per `tool_call_id`).
- **Database-sourced approval cards:** The UI loads the card directly from `GET /api/pending-actions/:toolCallId`. LLM text never enters the approval card, and typing `"yes"` in chat never triggers a write.
- **Single-batch idempotency:** On approval, `commitPendingAction()` rechecks session ownership, expiry, seat availability, price, and booking version, then commits inside a single D1 `batch()` inserting into `action_receipts` (`UNIQUE(booking_id, booking_version)`). Double-clicks, forged client history, and concurrent mutations fail closed and roll back cleanly.
- **Single source of policy truth ([`policy.ts`](./server/domain/policy.ts), [`refund.ts`](./server/domain/refund.ts)):** All money is integer kuruş. Basic cancellation keeps `25%` (rounded down in the passenger's favor); Flex cancellation is free; delays `>= 180` minutes or airline cancellations refund in full; date changes charge `300 TL` (Basic) or `0 TL` (Flex) plus positive fare difference; cutoff is `120` minutes before estimated departure. [`tests/unit/kb/policy-numbers.test.ts`](./tests/unit/kb/policy-numbers.test.ts) fails CI if `kb/` documents drift from `policy.ts`.

### 4. Hybrid RAG Knowledge Base (Cloudflare AI Search)

- **Dual instances & Turkish retrieval ([`search.ts`](./server/kb/search.ts), [`documents.ts`](./server/kb/documents.ts)):** Twelve Turkish markdown documents under `kb/` (baggage, fares, check-in, delays/cancellations, date changes, Istanbul Airport, pets, children/pregnancy, special assistance, prohibited items) sync to separate `kb` (production) and `kb-dev` (development/eval) AI Search instances via `pnpm kb:sync`.
- **Scoring & hallucination guard:** Uses `@cf/baai/bge-m3` **zero-shot** (no domain fine-tuning on the 12-file / `15.4 KB` / `2,087`-word corpus to avoid overfitting and embedding space collapse) paired with `trigram` keyword matching (`keyword_match_mode: "or"`, caching and reranking off). Benchmarked on 10 Turkish questions, `trigram` outperformed `porter` on rank-1 hits (`8/10` vs `7/10`). In the decoupled `kb-dev` retrieval benchmark, it reached **`Hit@1 8/10 (0.800)`**, **`Recall@3 10/10 (1.000)`**, **`Recall@5 10/10 (1.000)`**, and **`MRR 0.883`**. Passages with `vector_score < 0.35` are dropped in code to filter weak low-similarity hits; because 4 out-of-scope domain-overlapping probes showed `0/4` empty rejection at `0.35`, generator-level abstention (verified by Eval #15) serves as the required second defense layer.

### 5. Schema-Enforced Read-Only GenUI (`show_comparison`)

- **ID-hydrated catalog ([`comparison.ts`](./server/genui/comparison.ts)):** Uses `@json-render/core` and `@json-render/react@0.24.0` with four allow-listed components (`Stack`, `Highlight`, `Table`, `FareRules`), capped at `12` elements. `parseComparison()` validates schema, uniqueness, root reachability, orphan nodes, and cycle-freedom (which `json-render` does not check on its own).
- **Zero model numbers:** Components accept no free-text or price props. Every time and price hydrates from D1 flight IDs, winners (`cheapestBasic`, `cheapestFlex`, `earliest`, `latest`, `shortest`) are computed in code, and invalid specs fall back to a plain list.

<p align="center">
  <img src="./docs/assets/genui-flight-comparison.png" alt="Constrained json-render flight comparison card rendered inside the chat panel showing YLK 101, YLK 103, and YLK 105 side by side with code-computed cheapest Basic highlight (1.302 TL)" width="100%" />
</p>

---

## At a Glance: Operational, AI & Security Contract

| Property | Behavior | Implementation |
| :--- | :--- | :--- |
| **Identity & Session Isolation** | Anonymous guest session created only after Turnstile verification; `__Host-session` (`HttpOnly`, `Secure`, `SameSite=Lax`) stores a random token, D1 stores only its SHA-256 hash; WebSocket upgrades verify `Origin` and pick the DO from the cookie. | [`guest.ts`](./server/session/guest.ts), [`turnstile.ts`](./server/session/turnstile.ts), [`route.ts`](./server/agent/route.ts) |
| **HITL Write Guard & Idempotency** | Write tools require a server-side `pending_actions` row (`10 min` TTL) and explicit card click; `action_receipts` `UNIQUE(booking_id, booking_version)` prevents duplicate execution inside one D1 `batch()`. | [`pending-actions.ts`](./server/domain/pending-actions.ts), [`write.ts`](./server/agent/tools/write.ts) |
| **Deterministic Money, Time & Locale** | Integer kuruş arithmetic; UTC epoch storage rendered in `Europe/Istanbul`; `tr` locale case-folding; automated drift test between `policy.ts` and `kb/` docs. | [`policy.ts`](./server/domain/policy.ts), [`refund.ts`](./server/domain/refund.ts), [`policy-numbers.test.ts`](./tests/unit/kb/policy-numbers.test.ts) |
| **Prompt Injection Defense** | Tool outputs marked explicitly as untrusted data in system prompt; real enforcement lives in cookie-scoped ownership checks and click-only approval cards rather than prompt wording alone. | [`prompt.ts`](./server/agent/prompt.ts), [`pending-actions.ts`](./server/domain/pending-actions.ts), [`scenarios.ts`](./evals/scenarios.ts) |
| **3-Layer Cost & Quota Control** | Atomic D1 SQL counter (`40/day` per session, `300/day` site-wide, Istanbul day), `FREE_TURNS = 3` continuation cap per counted message, and AI Gateway `$1/day` budget policy with `cf-aig-custom-cost`. | [`quota.ts`](./server/session/quota.ts), [`flight-agent.ts`](./server/agent/flight-agent.ts), [`model.ts`](./server/agent/model.ts) |
| **GenUI Safety** | Allow-listed `json-render` catalog (`<= 12` elements), strict cycle/orphan checks, zero text/price props, ID hydration from D1, plain-list fallback on invalid specs. | [`comparison.ts`](./server/genui/comparison.ts) |
| **Admin & Retention Hygiene** | Shared password with HMAC-signed `__Host-admin` cookie (`8h` TTL, `SameSite=Strict`, constant-time `crypto.subtle.verify`), per-IP/IPv6-`/64` login rate limit (`5 / 15 min`), and daily cron deleting sessions inactive for `7` days while releasing held seats. | [`auth.ts`](./server/admin/auth.ts), [`cleanup.ts`](./server/session/cleanup.ts), [`daily.ts`](./server/session/daily.ts) |
| **Production Build Hygiene** | CI inspects `.cloudflare/output` to guarantee `MockLanguageModel` and `__eval/` are never bundled into production. | [`ci.yml`](./.github/workflows/ci.yml) |

---

## Companion Surfaces: Bookings & Admin Panel

<table>
  <tr>
    <td align="center" valign="top" width="50%">
      <img src="./docs/assets/bookings-after-cancel.png" alt="Passenger Bookings page showing YLK 104 active Flex ticket and cancelled delayed YLK 103 ticket with strike-through original departure time" width="100%" />
      <br /><sub><b>Bookings Page (`/bookings`)</b> — Reflects committed D1 state immediately after card approval (cancelled `YLK 103` with strike-through scheduled departure, active Flex `YLK 104`, and past `YLK 201`).</sub>
    </td>
    <td align="center" valign="top" width="50%">
      <img src="./docs/assets/admin-panel.png" alt="Yelkovan admin panel displaying daily message quota usage and read-only conversation audit table" width="100%" />
      <br /><sub><b>Admin Panel (`/admin`)</b> — Protected by HMAC-signed cookie auth for read-only conversation transcripts, tool call logs, live KB document upload/deletion, and model/prompt/quota settings.</sub>
    </td>
  </tr>
</table>

---

## Key Engineering Decisions, Trade-offs & What We Ruled Out

| Decision | Alternative Considered | Rationale & Trade-off |
| :--- | :--- | :--- |
| **Single agent (`FlightAgent`)** | Orchestrator + sub-agents | With 8 tools, sub-agents add extra model calls per turn without improving accuracy. Single-agent loop keeps latency, cost, and failure modes minimal. |
| **Single TypeScript package + Worker (`cf` CLI)** | Python / LangGraph backend or Wrangler | Shared domain types across SSR, API, DO, and evals with one deploy target. Uses Cloudflare's `cf` CLI directly with no Wrangler config file. |
| **AI SDK v7 `toolApproval` + D1 `pending_actions` / `action_receipts`** | Prompt-only confirmation or typing `"yes"` | Natural-language confirmation is ambiguous and vulnerable to prompt injection. Server-side records guarantee exact amounts and single execution. |
| **Pure `server/domain/` policy & refund math** | Letting the LLM compute refunds/fees | LLMs usually get arithmetic right; `"usually"` is unacceptable for financial amounts. Zero AI/React imports keep domain rules trivial to unit test. |
| **Cloudflare AI Search (`bge-m3` + `trigram`)** | Manual Vectorize pipeline or fine-tuned embeddings | Managed chunking, embeddings, and hybrid search remove boilerplate; zero-shot `bge-m3` avoids overfitting on the small 12-doc (`15.4 KB`) corpus. Trade-off: no local emulator (`pnpm dev` hits remote `kb-dev`; `dev:fake` runs offline). |
| **Typed React cards + constrained `json-render` on one view** | Google A2UI or LLM-rendered approval cards | Approval and ticket cards stay deterministic React components; `json-render` handles layout only on comparisons without A2UI's extra protocol layer. |
| **Code-scored Vitest evals + eval-only Langfuse + native OTLP** | LLM-as-a-judge in CI, DeepEval, or Langfuse inside Worker | CI assertions check final D1 state, called tools, and kuruş amounts deterministically with zero judge cost or Python deps; Langfuse stays outside the production bundle. A separate offline `ragas 0.4.4` snapshot additionally audits RAG retrieval and faithfulness quality. |
| **`gemini-3.5-flash-lite` at `thinkingLevel: "medium"`** | `thinkingLevel: "low"` | Benchmark showed `medium` reached `45/45` vs `43/45` for `low` at `+1.0 s` per scenario—avoiding a wrong-flight move and a missing-knowledge hallucination. |

---

## Evaluations, Observability & Quality Baselines

| Gate / Suite | Command | Verified Baseline | Scope / Notes |
| :--- | :--- | :--- | :--- |
| **Unit Tests** | `pnpm test:unit` | **`14/14` files · `162/162` tests PASS** | Refund/change matrix, parsing, Turkish locale rules, `policy.ts` ↔ `kb/` drift check, GenUI cycle/orphan validation, Turnstile, cookies, staged-secret scanner, eval claim detector. |
| **Worker / D1 Integration** | `pnpm test` | **`8/8` files · `162/162` tests PASS** | Local D1 via `@cloudflare/vitest-plugin`: last seat, double approval, expiry, changed price, ownership isolation, atomic quota, cron cleanup, admin auth/rate limits, agent writes. |
| **SDK Contract Tests** | `pnpm test` | **`1/1` file · `10/10` tests PASS** | Pins pre-1.0 approval behavior of `ai`, `agents`, and `@cloudflare/ai-chat` (`MockLanguageModelV4`, double-approval replay, forged client approval, server-chosen DO name). |
| **Playwright E2E** | `pnpm test:e2e` | **`2` specs · `13` tests** (`admin.spec.ts`, `chat.spec.ts`) | Scripted-model browser flows: main delay → cancel → approve → Bookings scenario, decline, buy, cross-session isolation, stop/outage handling, Turnstile wait hint, conversation reset, admin CRUD. |
| **Real-Model Eval Suite** | `pnpm eval` | **`15` scenarios** (`evals/scenarios.ts`) | Code-scored against real Gemini + `kb-dev` with results stored in Langfuse: `5` Action, `2` Multi-step, `4` Security, `4` Knowledge. |

**Thinking-level benchmark (`2026-12-31`, 3 runs per scenario, real `gemini-3.5-flash-lite`):**

| Thinking Level | Passed | Avg Time / Scenario | Failure Notes |
| :--- | ---: | ---: | :--- |
| **`medium`** *(shipped)* | **`45/45`** | `7.8 s` | After tightening assertions on the 4 security scenarios and re-running 3× each: **`12/12`**. |
| `low` | `43/45` | `6.8 s` | Moved a booking to the wrong flight once and failed to admit missing KB information once. |

**Offline RAG retrieval & RAGAS benchmark (`2026-12-31`, `kb-dev`, 10 Turkish KB queries + 4 out-of-scope probes):**

| Evaluation Layer | Metric | Score | Notes |
| :--- | :--- | ---: | :--- |
| **Decoupled Retrieval** (`@cf/baai/bge-m3` zero-shot + `trigram`, `MIN_VECTOR_SCORE = 0.35`) | `Hit@1` | `0.800` (`8/10`) | `keyword_match_mode: "or"`, caching and reranking off |
| **Decoupled Retrieval** | `Recall@3` | `1.000` (`10/10`) | All 10 gold documents retrieved in top 3 |
| **Decoupled Retrieval** | `Recall@5` | `1.000` (`10/10`) | All 10 gold documents retrieved in top 5 |
| **Decoupled Retrieval** | `MRR` | `0.883` | Q4 ranked 3rd, Q9 ranked 2nd |
| **Decoupled Retrieval** | `Negative empty rejection` | `0/4` | Shared airline/airport vocabulary pushed out-of-scope scores `>= 0.35`; mitigated by generator-level abstention (Eval #15) |
| **Official `ragas 0.4.4`** (`10/10` valid, `0 NaN`) | `Context Precision` | `0.878` | `min 0.333`, `max 1.000` |
| **Official `ragas 0.4.4`** | `Context Recall` | `0.933` | `min 0.667`, `max 1.000` |
| **Official `ragas 0.4.4`** | `Faithfulness` | `0.980` | `min 0.800`, `max 1.000` (`9/10` scored `1.000`) |
| **Official `ragas 0.4.4`** | `Answer Relevancy` | `0.776` | `min 0.677`, `max 0.839` (Q02 scored with `strictness=1` for single-candidate model compatibility) |

*Methodology note:* This RAGAS audit was run offline in an isolated environment—zero Python dependencies or LLM-judge runtime costs were added to the repository or CI. Generator: `gemini-3.5-flash-lite` (`thinkingLevel: "medium"`); judge LLM: `gemini-3.8-flash`; internal Answer Relevancy cosine ruler: `models/gemini-embedding-001` (evaluation-only, not used in production).

- **Observability split:** Production agent turns emit spans via Cloudflare's native `env.OTLP` binding and `cloudflareTelemetry({ tracing: this.tracing })` (`systemInstructions: false`, `tools: false`), while `evals/` exports experiment runs to Langfuse JS v6 (`6.3.0`) strictly outside the Worker bundle.

---

## Tech Stack

| Layer | Technologies |
| :--- | :--- |
| **Frontend** | React `19.3.1`, React Router `8.5.5` (SSR + prerendered `/`), Vite `8.4.6`, TypeScript `7.1.2`, Tailwind CSS `4.3.5`, `@json-render/core` & `@json-render/react` `0.24.0`, `@fontsource-variable/archivo` `5.2.8` |
| **Agent Runtime & AI** | Vercel AI SDK `7.1.22` (`@ai-sdk/google` `4.0.149`, `@ai-sdk/react` `4.0.218`), Cloudflare Agents SDK (`agents` `0.38.1`, `@cloudflare/ai-chat` `0.13.0`), Zod `4.6.7`, `gemini-3.5-flash-lite` |
| **Edge Platform & Data** | Cloudflare Workers (`cf` `1.4.0`, `@cloudflare/vite-plugin` `2.2.3`, `compatibility_date: 2026-12-17`), Durable Objects (SQLite), D1 + Drizzle ORM `0.45.4` (`3` migrations), AI Search (`@cf/baai/bge-m3`), AI Gateway, Turnstile, Scheduled Cron (`10 21 * * *`) |
| **Observability & QA** | Cloudflare OTLP Agent Tracing, Langfuse JS `6.3.0` (eval-only), Biome `2.6.12` (`132` files, `0` errors), Vitest `5.1.2` + `@cloudflare/vitest-plugin` `1.13.2`, Playwright `1.66.1` |

---

## Verification, CI/CD Gates & Agent Harness

| Tier | Trigger | Scope |
| :--- | :--- | :--- |
| **Tier 1: Pre-Commit** | Every commit ([`.githooks/`](./.githooks/)) | `check-staged-secrets.ts`, `pnpm lint`, `pnpm typecheck`, `pnpm test:unit`, and Conventional Commits header validation (`commit-msg`). |
| **Tier 2: PR & Push CI** | Pull requests & pushes to `main` ([`ci.yml`](./.github/workflows/ci.yml)) | Full `pnpm verify` (lint, `cf workers types` + `react-router typegen` + `tsc`, `23` Vitest files / `334` tests, production build), `.cloudflare/output` check banning `MockLanguageModel` / `__eval/`, and Playwright Chromium E2E. |
| **Tier 3: CD & Evals** | Pushes to `main` ([`ci.yml`](./.github/workflows/ci.yml), [`eval.yml`](./.github/workflows/eval.yml)) | Serialized remote D1 migrations (`pnpm db:migrate:live`) → `pnpm cf deploy --prebuilt` → `pnpm kb:sync kb`. Path-filtered `eval.yml` syncs `kb-dev` and runs the 15-scenario Gemini eval suite on `server/{agent,kb,domain}/**`, `server/settings.ts`, `kb/**`, and `evals/**` (non-blocking). |

### AI Agent Context & Harness Architecture

| Layer | Artifact | Enforcement |
| :--- | :--- | :--- |
| **Root Entrypoint** | [`AGENTS.md`](./AGENTS.md) (`48` lines) | Canonical commands, hard module boundaries, pre-1.0 pinning rules, and on-demand skill triggers (`CLAUDE.md` imports it). |
| **Living State** | [`docs/NOW.md`](./docs/NOW.md) (`35` lines) | Standalone status snapshot, locked decisions, and open owner questions for clean session handoffs. |
| **On-Demand Skills** | `.agents/skills/` (`5` skills) | `plan-feature`, `orchestrate-work`, `testing-qa`, `git-workflow`, and `handoff` loaded only when relevant. |
| **Mechanical Guardrails** | `.githooks/`, `tests/contract/`, `docs/plans/` | Pre-commit secret & unit checks, Conventional Commits hook, SDK approval contract tests, and self-contained plans archived in `docs/plans/archive/`. |

<details>
<summary>Repository Structure</summary>

```text
agentic-flight-assistant/
├── workers/app.ts               # Worker entry: /agents/* routing, eval hook (eval mode only), SSR, cron
├── server/
│   ├── agent/                   # FlightAgent DO, prompt, model/gateway, fake model, 8 tool modules
│   ├── domain/                  # Pure business rules: airports, schedule, flights, bookings, policy, refund, pending actions
│   ├── db/                      # Drizzle SQLite schema (10 tables) and D1 client
│   ├── genui/                   # Allow-listed @json-render/core comparison catalog & validator
│   ├── kb/                      # AI Search hybrid retrieval & document metadata helpers
│   ├── session/                 # Guest cookie, Turnstile, atomic D1 quota, conversations, daily cleanup
│   └── admin/                   # Shared-password HMAC cookie auth, IP rate limiting, activity queries
├── app/
│   ├── chat/                    # Chat widget, streaming panel, approval/flight cards, json-render renderer
│   ├── components/              # Departure clock, clock hands, status indicator
│   └── routes/                  # Public pages (/, /flights, /bookings), /admin/*, /api/*
├── kb/                          # 12 Turkish airline & Istanbul Airport markdown documents
├── migrations/                  # 3 Drizzle-generated D1 SQL migrations
├── evals/                       # 15 code-scored real-model scenarios, claims checker, Langfuse runner
├── scripts/                     # dev-isolated, kb-sync/check/questions, check-staged-secrets
├── tests/                       # unit/ (14 files), integration/ (8 files), contract/ (1 file), e2e/ (2 specs)
├── docs/                        # ARCHITECTURE.md, NOW.md, assets/, plans/{active,archive}/
├── .agents/skills/              # 5 progressive-disclosure engineering skills
├── .github/workflows/           # ci.yml (verify + deploy) and eval.yml (path-filtered Gemini evals)
└── .githooks/                   # pre-commit (secrets, lint, typecheck, unit) and commit-msg
```

</details>

---

## Known Limitations & Non-Goals

- **Demo scope only:** Fictional airline and synthetic 30-day rolling schedule—no real flights, payments, connecting flights, user accounts, check-in/seat selection, or email/SMS notifications.
- **Turkish passenger surface:** UI, chat replies, and `kb/` documents are Turkish-only; engineering docs, code, routes, and evals are English.
- **No local AI Search emulator:** `pnpm dev` queries the remote `kb-dev` AI Search instance. Use `pnpm dev:fake` for fully offline development (scripted model, KB search disabled).
- **Free-tier & policy boundaries:** AI Search allows `1,000` semantic queries/month (consumed by evals and live searches). Because AI Gateway budget policies fail open on error, the atomic D1 counter is the hard limit. Inactive sessions and Cloudflare agent traces are retained for `7` days.
- **Tracked follow-up:** Date changes on an airline-cancelled flight currently still apply the standard Basic change fee and 2-hour cutoff (flagged in [`docs/NOW.md`](./docs/NOW.md)).

---

## Running Locally

**Prerequisites:** Node.js `>= 22.22` and `pnpm` 12.

### Zero-key quickstart (offline scripted model)

```sh
git clone https://github.com/cewjh/agentic-flight-assistant.git
cd agentic-flight-assistant
pnpm install
pnpm dev:fake
```

Open <http://localhost:5174>. No Cloudflare account or API keys are required (`dev:fake` runs with a scripted model and KB search disabled).

### With the real Gemini model

Create two git-ignored files in the project root:

| File | Values |
| :--- | :--- |
| `.dev.vars` | `GEMINI_API_KEY`, `TURNSTILE_SECRET_KEY` (test key from `.dev.vars.fake.example` works), `SESSION_SECRET` (≥32 chars), `ADMIN_PASSWORD` |
| `.env` | `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID` (for AI Search `kb-dev` queries) |

For evals, also add `LANGFUSE_PUBLIC_KEY`, `LANGFUSE_SECRET_KEY`, and `LANGFUSE_BASE_URL` to `.dev.vars`.

```sh
pnpm db:migrate:local   # Always pass --local; cf d1 migrations apply targets live by default
pnpm dev
```

The admin panel is available at `/admin`.

### Verification Commands

```sh
pnpm verify      # Biome lint, cf/RR/tsc typecheck, 23 Vitest suites (334 tests), production build
pnpm test:unit   # Fast pure-Node unit tests (14 files, 162 tests)
pnpm test:e2e    # Playwright browser tests (run `pnpm exec playwright install chromium` first)
pnpm eval        # 15-scenario real-model evaluation suite (stores results in Langfuse)
pnpm kb:sync kb  # Sync kb/ markdown documents to the live AI Search instance
```

---

## Further Documentation

- [`docs/ARCHITECTURE.md`](./docs/ARCHITECTURE.md) — System overview, HITL sequence diagram, knowledge base retrieval, GenUI, and deployment notes.
- [`DESIGN.md`](./DESIGN.md) — Visual tokens, Archivo typography, departure-clock concept, and Turkish UX copy rules.
- [`docs/NOW.md`](./docs/NOW.md) — Current milestone snapshot, locked decisions, and open repository-owner questions.
- [`AGENTS.md`](./AGENTS.md) — Root agent harness entrypoint, hard module boundaries, and verification rules.
