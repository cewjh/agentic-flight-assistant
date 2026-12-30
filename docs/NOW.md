# NOW: Current Status

- **Last updated:** 2026-12-31
- **Stage:** Implementation complete; site deployed to production for the first time. Live verification and closeout remain.
- **Plan:** [`flight-assistant-mvp.md`](./plans/active/flight-assistant-mvp.md), open items 14, 17, and 18.

## Status

- Local `main` is ahead of `origin/main` and **has not been pushed**. Pushing automatically deploys to production and starts the eval workflow.
- Last verified commit is `eafc543`: `pnpm verify` 317 tests, E2E 12/12, two reviewers `PASS`. This is also the version currently live.
- A follow-up small fix (telling visitors when the Turnstile checkbox waits for them) is not live yet. Its own E2E test passed; full `verify`, full E2E, and review have not run yet.
- The live main scenario has not been run yet: Turnstile asked for human verification, so a human must tick the checkbox.
- The live flight board is empty. Flights are generated on the first visitor session or by the daily job at 00:10 Istanbul time.

## Next steps

1. Run `pnpm verify` and `pnpm test:e2e`, then push `main`; check CI, deploy, and eval results.
2. Repository owner opens chat on the live site and completes Turnstile. Then run the main scenario once: delay question, cancel, approve, "Bookings" page.
3. Confirm the budget counter increments on a live request and agent traces appear; measure page and agent CPU time (Free plan limit is 10 ms per page request). Record results in the plan.
4. Archive the plan and update this file.

## Locked decisions

- Single agent, AI SDK 7 + Cloudflare Agents SDK, `gemini-3.5-flash-lite`, thinking level `medium` (45/45; `low` was 43/45).
- Writes require user approval and a server-side pending action record.
- D1 + Drizzle, AI Search, GitHub Actions, `cf` CLI. Langfuse is used for evals only.
- Upgrading to a paid plan has not been approved.

## Open questions (for the repository owner)

- Date change on an airline-cancelled flight still charges 300 TL for Basic and hits the 2-hour cutoff. Recommendation: make it free.
- Daily model budget was set to \$1 (suggestion). Is that acceptable?
- The live URL includes the Cloudflare account subdomain (username). Should that stay as is?
- Fictional rules inside `kb/` (baggage, check-in, pregnancy, children, pets) should be reviewed.
- Deadline and school requirements were deferred.
