# Plan: New Conversation ("Yeni sohbet") Reset

## Goal

Let visitors start a fresh chat conversation ("Yeni sohbet") in one click without deleting prior chat data:
- Keep the guest session (`__Host-session` cookie), bookings ("Biletlerim"), and daily 40-message quota intact.
- Preserve prior conversation Durable Object (DO) transcripts so they remain readable in `/admin` and are cleaned up by the existing 7-day inactivity cron.
- Close any open `pending_actions` approval cards when starting a new conversation.

## Non-Goals

- Full demo reset (clearing bookings and regenerating 3 sample tickets).
- Deleting prior DO transcripts via `@cloudflare/ai-chat` `clearHistory()`.
- Exposing session IDs or conversation IDs to the browser.
- Triggering Turnstile again when starting a new conversation.

## Ruled-Out Options

1. **`@cloudflare/ai-chat` `clearHistory()`**: sends `cf_agent_chat_clear` → `this.#session.clearMessages()`, permanently deleting DO SQLite messages and breaking admin/audit retention. Also does not close D1 `pending_actions`.
2. **Rotating guest `sessions` + cookie**: resets bookings (regenerates 3 sample tickets) and introduces quota-bypass risk unless Turnstile is repeated.

## File Scope

### Backend & Schema
- `server/db/schema.ts` — add `conversations` table, `sessions.activeConversationId`, `toolEvents.conversationId`
- `migrations/*` — generated strictly via `pnpm db:generate` (never hand-edited)
- `server/session/conversations.ts` — active conversation lookup, reverse session resolution, message count upsert, atomic `startNewConversation`
- `server/session/guest.ts` — seed initial `conversations` row atomically with `sessions` in `createGuestSession`
- `server/session/http.ts` — `handleNewConversationRequest`
- `app/routes/api/conversations.ts` — `POST /api/conversations` route (405 on GET/non-POST)
- `app/routes.ts` — register `api/conversations`
- `server/agent/route.ts` — resolve active `conversationId` as DO name; add `Cache-Control: private, no-store` to `/get-messages`
- `server/agent/flight-agent.ts` — resolve `sessionId` from `conversationId` (`this.name`), record conversation message count on counted turns
- `server/agent/tools/run.ts` — log `conversationId` in `toolEvents`
- `server/session/cleanup.ts` — `findSessionConversations` helper
- `server/session/daily.ts` — delete ALL conversation DOs for each expired session
- `server/admin/activity.ts` — list conversations from `conversations`, `conversationExists`
- `app/routes/admin/conversation.tsx` — use `conversationExists`
- `app/routes/admin/tools.tsx` — strip both `sessionId` and `conversationId`

### Frontend
- `app/chat/session.ts` — `startNewConversation()` helper
- `app/chat/panel.tsx` — export `ChatHeader`, add "Yeni sohbet" button, reset banner, remount `<Conversation>` with rotating `agentName`
- `app/chat/conversation.tsx` — accept `agentName` and `onStateChange` props

### Tests
- `tests/unit/app/chat.test.tsx` — `ChatHeader` visibility/disabled states
- `tests/integration/session.test.ts` — `POST /api/conversations` auth, CSRF, idempotency, concurrency, no ID leakage
- `tests/integration/agent.test.ts` — fresh DO switch, old transcript kept, bookings kept, quota shared, pending actions rejected, `no-store` header
- `tests/integration/admin.test.ts` — multiple conversations listed accurately, independent transcript reading, no ID leakage in `/admin/tools`
- `tests/integration/cleanup.test.ts` — cron deletes all conversation DOs per expired session and keeps session if any deletion fails
- `tests/e2e/chat.spec.ts` — full visitor reset flow + bookings kept + both conversations visible in `/admin`

## Exact Contracts

- `POST /api/conversations`:
  - Non-POST → `405` (`Allow: POST`, `Cache-Control: no-store`)
  - Foreign/missing `Origin` → `403` `FORBIDDEN_ORIGIN`
  - Missing/expired session → `401` `UNAUTHENTICATED`
  - Empty active conversation (`message_count = 0`) → `200` `{ ok: true, data: {} }` (no new row created)
  - Non-empty active conversation (`message_count > 0`) → `201` `{ ok: true, data: {} }` (atomically creates new conversation and rotates `sessions.active_conversation_id`)
  - Never returns `sessionId` or `conversationId` in body or headers.
- `GET /agents/flight-agent/:name/get-messages`:
  - Ignores `:name`, routes to cookie session's active `conversationId` DO.
  - Returns `Cache-Control: private, no-store`.
- `FlightAgent`:
  - `this.name` is `conversationId`.
  - `sessionId` is resolved server-side from `conversations.id` (falling back to `conversationId` for legacy/fixture sessions).
  - `sendIdentityOnConnect: false` stays enabled.
- `startNewConversation(db, sessionId, now)`:
  - Calls `rejectOpenActions(db, sessionId)` before rotating.
  - Uses an atomic 2-statement D1 batch so parallel clicks never create duplicate empty conversations.

## Pitfalls

1. **`useAgentChat` module-level `requestCache`**: keyed by agent URL/type/name. Remounting `<Conversation>` with the same `name: "me"` can reuse a stale initial-messages promise. Rotating `agentName` (`me` → `me-1` → `me-2`) avoids this cleanly while the server ignores the URL segment.
2. **Legacy/fixture compatibility**: Integration tests insert `sessions` rows without `conversations` rows or `activeConversationId`. Both `getActiveConversationId` and `resolveConversationSession` fall back to the ID itself, and `findSessionConversations` falls back to `[sessionId]`.
3. **Zero-downtime migration**: Generated SQL must be strictly additive (`CREATE TABLE`, `ALTER TABLE ADD COLUMN`, `CREATE INDEX`).
4. **Pre-existing dirty files**: Do not touch or stage `.gitignore`, `docs/capstone/`, or unrelated files in `docs/plans/archive/`.
5. **Known tradeoff (multi-tab):** A second open browser tab keeps its already-upgraded WebSocket on the prior conversation DO until reconnect; quota stays enforced on `sessions`.

## Commits & Proof Commands

- [x] **1.** `feat(session): add conversations table and new conversation API`
  - Proof: `pnpm lint && pnpm typecheck && pnpm vitest run --project integration tests/integration/session.test.ts`
- [x] **2.** `feat(agent): route chat to active conversation and update cleanup and admin`
  - Proof: `pnpm vitest run --project integration tests/integration/agent.test.ts tests/integration/admin.test.ts tests/integration/cleanup.test.ts`
- [x] **3.** `feat(chat): add new conversation button to chat panel`
  - Proof: `pnpm test:unit && pnpm build`
- [x] **4.** `test(chat): add E2E coverage for starting a new conversation`
  - Proof: `pnpm verify && pnpm test:e2e`
