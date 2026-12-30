---
name: orchestrate-work
description: Use when running a planned task, splitting work between subagents, or reviewing an implementation.
---

- **Orchestrator** (main session): decomposition, synthesis, full verification, commit, push, deploy, and talking to the repository owner.
- **Implementer** (subagent): large, clearly scoped packages. The brief states files owned, files not to touch, contracts and the proof command. It assumes no chat history.
- **Blind reviewer** (subagent): read-only, no file-editing tools. It gets the diff, the plan and the proof command, not the author's reasoning.

1. Run packages in order. Run two at once only when their files are disjoint.
2. Loop: implement, run the proof command, blind review, fix, re-review by the same reviewer, until `PASS`.
3. The reviewer returns `VERDICT: PASS` or `BLOCKED` with findings ranked `BLOCKER / MAJOR / MINOR`, each with file, line and a concrete failure.
4. Fixes are reviewed too, even one-line ones.
5. If an approved decision cannot be carried out, stop that part and bring options to the owner.
6. Do 1-2 file fixes directly; a subagent costs more than it saves there.
