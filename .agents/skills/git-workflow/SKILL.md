---
name: git-workflow
description: Use when committing, pushing, branching or preparing a pull request.
---

1. Review `git status` and `git diff --cached` for secrets and unrelated edits.
2. Commit one logical change with a Conventional Commit header and scope. Hooks run lint, typecheck and unit tests; never bypass them.
3. Tick the matching box in the active plan in the same commit.
4. Push only after the package has a reviewer `PASS` and `pnpm verify` succeeds.
5. Do not rewrite pushed history. Do not invent dates or authors.
6. After the initial build, use short-lived branches and pull requests.
