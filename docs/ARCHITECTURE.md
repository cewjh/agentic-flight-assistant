# Architecture

A showcase website for a single fictional airline with an embedded chat assistant. All booking operations happen through chat; the website itself is a showcase. This document explains how the system works and why it is built this way. Working rules live in [`AGENTS.md`](../AGENTS.md); visual rules live in [`DESIGN.md`](../DESIGN.md).

## Overview

```mermaid
flowchart LR
  B[Browser<br/>site + chat panel]
  subgraph CF[Cloudflare]
    W[Worker<br/>pages, session, admin]
    A[FlightAgent<br/>Durable Object, one per session]
    D[(D1<br/>flights, bookings, pending actions)]
    K[(AI Search<br/>knowledge base)]
    G[AI Gateway<br/>daily budget]
    O[Logs and agent traces]
  end
  M[Gemini]
  B -- HTTP --> W
  B -- WebSocket --> W
  W -- session from cookie --> A
  W --> D
  A -- tool --> D
  A -- tool --> K
  A --> G --> M
  A --> O
```

Everything is a single TypeScript package and a single Worker. The site, API, and agent share types and deploy with one command.

| Folder            | Contents                                                                           |
| ----------------- | ---------------------------------------------------------------------------------- |
| `app/`            | Pages, chat panel, admin panel (React Router 8)                                    |
| `server/agent/`   | Agent class, system prompt, tools, model connection                                |
| `server/domain/`  | Business rules: flights, bookings, refunds, pending actions (no AI SDK or UI)      |
| `server/session/` | Guest sessions, Turnstile, message quota, daily maintenance job                    |
| `server/kb/`      | Knowledge base search and document management                                      |
| `server/genui/`   | Allowed components for the flight comparison view                                  |
| `kb/`             | Source documents for the knowledge base (Turkish content)                          |
| `evals/`          | 15 scenarios run against the real model                                            |

## How the agent works

There is a single agent. Control flow is not hardcoded: the LLM decides which tool to call, in what order, how many times, and when to stop. Code only sets boundaries: at most 10 steps per turn, with a forced text answer on the final step.

| Tool                  | Type  | Purpose                                                           |
| --------------------- | ----- | ----------------------------------------------------------------- |
| `search_flights`      | Read  | Searches bookable flights by date and route                       |
| `get_flight_status`   | Read  | Returns delay and cancellation status                             |
| `list_my_bookings`    | Read  | Lists the session's bookings and exact refund if cancelled now    |
| `search_knowledge`    | Read  | Searches the knowledge base                                       |
| `show_comparison`     | View  | Composes a comparison layout without performing any write         |
| `book_flight`         | Write | Books a flight after user approval                                |
| `cancel_booking`      | Write | Cancels a booking after user approval                             |
| `change_booking_date` | Write | Moves a booking to another flight after user approval             |

**Why a single agent?** For eight tools, an orchestrator and sub-agents would add extra model calls to every message without improving accuracy.

**Error handling:** On expected failures, tools return `{ ok: false, code, message, retryable }`; the agent reads the reason and tries another approach. Transient model call failures are retried automatically. Write operations are never retried automatically.

## Human-in-the-loop writes

The LLM cannot book, change, or cancel a ticket on its own.

```mermaid
sequenceDiagram
  participant U as User
  participant A as Agent
  participant S as Code
  participant D as D1
  U->>A: "Cancel my booking"
  A->>S: cancel_booking(booking code)
  S->>D: Check ownership and rules, calculate amounts
  S->>D: Store pending action (valid for 10 minutes)
  S-->>U: Approval card (amounts from DB record)
  U->>S: Approve
  S->>D: Recheck record, commit in a single batch
  S-->>A: Result
  A-->>U: Reply
```

- **The LLM does not write the card.** Amounts and flight details on the card come directly from the pending action record in D1. Even if the model says something wrong, the user sees the exact database values.
- **Code rechecks after approval.** If seats sold out, the flight was cancelled, or the price/refund changed in the meantime, the commit is aborted and the agent offers new options.
- **Double-clicking performs one write.** Each pending action record is processed at most once.
- **Typing "yes" in chat is not approval.** Only clicking the button on the card counts.

**Money math in code:** `server/domain/policy.ts` is the single source of truth for refund, fee, and deadline numbers. LLMs usually get arithmetic right, but "usually" is not good enough for refund amounts.

## Knowledge base

Documents under `kb/` are uploaded to AI Search, which chunks them and embeds them with **zero-shot `@cf/baai/bge-m3`** paired with `trigram` hybrid keyword matching (`keyword_match_mode: "or"`, caching and reranking off). The 12-file corpus (`15.4 KB`, `2,087` words) is intentionally not fine-tuned to avoid overfitting and embedding space collapse. Passages with a vector score below `0.35` are dropped in code to filter weak low-similarity matches; because shared airline and airport terms can still push out-of-scope queries above `0.35` (`0/4` empty rejection across 4 negative probes), generator-level abstention (verified in Eval #15) serves as the required second defense layer.

There are two instances: live uses `kb`, development and evals use `kb-dev`. Documents uploaded via the admin panel go to `kb` in production.

## Identity and security

- **Guest session:** When the chat opens for the first time, Turnstile (Cloudflare bot protection) is verified and a session is created via an `HttpOnly` cookie with three sample bookings.
- **Identity comes from the cookie.** Tool schemas have no session or user ID field, so the model cannot request another user's bookings.
- **Prompt injection:** Malicious instructions inside documents or messages can at most produce a wrong text reply or open an approval card. Writes still require clicking the card button.
- **Three-layer cost control:** 40 messages/day per session, 300 messages/day site-wide, and a daily budget policy in AI Gateway. Because the gateway policy fails open on error, the D1 counter is the hard limit.
- **Admin:** Single shared password, signed cookie, per-address rate limiting.
- **Retention:** Sessions unused for 7 days are deleted together with their bookings and conversation history.

## Generative UI (GenUI)

Flight, booking, and approval cards are standard React components. The LLM only chooses the layout of the comparison screen using `json-render` from an allow-listed catalog. It cannot write prices or times; values are hydrated from flight IDs, and winners like "cheapest" are computed in code. Invalid specs fall back to a plain list.

## Testing and evals

| Layer       | What it measures                                       | Model        |
| ----------- | ------------------------------------------------------ | ------------ |
| Unit        | Refund, cutoff, price, and date rules                  | None         |
| Integration | Approval flow, ownership, last seat, quota             | Scripted     |
| Contract    | Approval behavior of the SDKs we depend on             | Scripted     |
| End-to-end  | Main browser flows                                     | Scripted     |
| Eval        | Agent decisions: right tools, right outcome, security  | Real model   |

Evals are scored by code rather than an LLM: final database state, called tools, and monetary amounts are asserted directly. Results are stored in Langfuse.

**Thinking level benchmark (2026-12-31, 3 runs per scenario):**

| Level    | Passed | Time per scenario |
| -------- | ------ | ----------------- |
| `medium` | 45/45  | 7.8 s             |
| `low`    | 43/45  | 6.8 s             |

`low` moved a booking to the wrong flight once and failed to admit missing knowledge once. Therefore `medium` is used.

After this measurement, assertions for the four security scenarios were tightened and re-run 3 times each with `medium`: 12/12.

**Offline RAG retrieval & RAGAS benchmark (2026-12-31, `kb-dev`, 10 Turkish KB queries + 4 out-of-scope probes):**

| Layer | Metric | Score | Notes |
| --- | --- | ---: | --- |
| Retrieval (`@cf/baai/bge-m3` zero-shot + `trigram`) | `Hit@1` | `0.800` (8/10) | `MIN_VECTOR_SCORE = 0.35`, `keyword_match_mode: "or"` |
| Retrieval | `Recall@3` | `1.000` (10/10) | All 10 gold documents in top 3 |
| Retrieval | `Recall@5` | `1.000` (10/10) | All 10 gold documents in top 5 |
| Retrieval | `MRR` | `0.883` | Q4 ranked 3rd, Q9 ranked 2nd |
| Retrieval | `Negative empty rejection` | `0/4` | Shared domain terms scored `>= 0.35`; Eval #15 guards abstention |
| `ragas 0.4.4` (10/10 valid, `0 NaN`) | `Context Precision` | `0.878` | min `0.333`, max `1.000` |
| `ragas 0.4.4` | `Context Recall` | `0.933` | min `0.667`, max `1.000` |
| `ragas 0.4.4` | `Faithfulness` | `0.980` | min `0.800`, max `1.000` (9/10 scored `1.000`) |
| `ragas 0.4.4` | `Answer Relevancy` | `0.776` | min `0.677`, max `0.839` (Q02 used `strictness=1`) |

Run offline in an isolated environment so CI and the repository stay free of Python dependencies and LLM-judge runtime cost. Generator: `gemini-3.5-flash-lite` (`medium`); judge LLM: `gemini-3.8-flash`; Answer Relevancy cosine ruler: `models/gemini-embedding-001` (evaluation-only, not used in production).

## Deployment

Every push to `main` triggers GitHub Actions to run verification, apply database migrations, deploy the Worker, and sync the knowledge base. Changes affecting the agent also trigger the eval workflow; it reports results without blocking deployment.

Production secrets are stored in Cloudflare. GitHub only holds deploy credentials and eval keys.
