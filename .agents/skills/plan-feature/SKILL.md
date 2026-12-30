---
name: plan-feature
description: Use when planning any non-trivial feature, module or refactor.
---

1. Read the target files first. Never guess paths, schemas or tooling. Check fast-moving libraries (`ai`, `agents`, `cf`) in the installed package's own docs, such as `node_modules/ai/docs` and `node_modules/agents/docs`, before the web.
2. Give a short summary in chat: diagnosis, reason, scope, and options for each open decision. Wait for approval.
3. Write `docs/plans/active/<slug>.md` so a session with no chat history can run it: goal, non-goals, ruled-out options with reasons, file scope, exact contracts, commits with a proof command each, pitfalls.
4. Run it with `orchestrate-work`. When finished, move it to `docs/plans/archive/`.
