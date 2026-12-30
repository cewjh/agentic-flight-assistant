---
name: testing-qa
description: Use when writing tests, running verification, E2E or evals, or checking a release.
---

1. **Unit (`tests/unit`)**: pure logic, plain Node. Run with `pnpm test:unit`.
2. **Integration (`tests/integration`)**: Worker runtime and local D1. **Contract (`tests/contract`)**: SDK approval behaviour. Run one project with `pnpm vitest run --project <name>`.
3. **E2E (`tests/e2e`)**: `pnpm test:e2e` starts `pnpm dev:fake` (scripted model, test secrets, an empty database) and drives it with Playwright. **Evals**: added by a later commit of the active plan. They use the real model and spend quota, so run them only when a prompt, tool or agent file changes.
4. Unit, integration, contract and E2E tests never call Gemini, AI Search or any other live service.
5. Cover each write path for: wrong session, expired approval, double approval, changed price, last seat.
6. Turn every bug found into a permanent test. Never lower a threshold to get a pass.
7. After a release, run the main scenario on the live site, read the logs, and say what was not tried.
