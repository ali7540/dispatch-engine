---
name: finish-task
description: Close the current task. Proves every acceptance criterion with evidence, runs all checks, syncs docs, updates PROGRESS/ERRORS/TASKS and makes exactly one commit. Run at the end of every session.
disable-model-invocation: true
argument-hint: "[T<NN>]"
---

# /finish-task $ARGUMENTS

Do these steps in order. If any step fails, fix it (with `/fix-bug` for defects) or STOP and record why in `PROGRESS.md`. Never tick a task with missing evidence.

1. **Evidence per acceptance criterion**
   For each AC of $ARGUMENTS in `TASKS.md`, produce evidence and paste it into the task's `Evidence:` block:
   - test → file path + exact test name + "passed" line from the runner output
   - command → the command and the relevant output lines (trimmed, no secrets)
   - manual/UI → steps followed + screenshot path under `docs/screenshots/T<NN>-*.png` (or mark `👤 needs human check`)
   - metric → value, how measured, and where it's recorded (PROGRESS metrics history / reports/)
   If an AC cannot be met: leave the task unticked, write the reason and proposed next step in `PROGRESS.md → Known issues`, and stop after step 6.
2. **Quality gates**: run `make check` (lint + typecheck + unit + integration). For frontend tasks also run the task's e2e spec. For ML tasks `make test-ml`. Paste the final summary lines.
   - Confirm no `.only/.skip/.todo`: `rg -n "\.(only|skip|todo)\(" apps packages services` must be empty.
   - Confirm no secrets: `git diff --cached` and the working tree contain no keys or tokens; `.env` is not staged.
3. **Docs sync** (same commit). Check each and update if affected:
   `docs/API.md` (endpoints, errors, rate limits, socket events) · `docs/DB_SCHEMA.md` (tables, indexes, queries served) · `.env.example` · `docs/ARCHITECTURE.md` · domain docs · `README.md` (user-visible features, commands) · `CONCEPTS.md` (add concepts this task introduced).
4. **PROGRESS.md**
   - "Current state": one paragraph reflecting reality after this task.
   - Dated log entry: `YYYY-MM-DD — $ARGUMENTS — what changed, evidence summary, anything surprising`.
   - Metrics history if anything was measured. Dependencies added (name@version, why). Follow-ups discovered. Environment facts if versions/URLs changed.
5. **ERRORS.md**: every bug found or fixed during this task has an entry (use the template). If none, state "no bugs found" in the PROGRESS log entry (and be honest).
6. **TASKS.md**: tick `[x] $ARGUMENTS` only if all ACs have evidence. Add any follow-up tasks to the Stretch/Follow-up section (don't renumber existing tasks).
7. **Commit** exactly once: `git add -A && git commit -m "$ARGUMENTS: <imperative summary>"`.
   - Do not amend previous commits, do not squash other tasks in, do not push unless asked.
8. Reply with: summary, the evidence table (AC → evidence), the commit hash, and the next task ID with any 👤 action the human must take first. If the next task is a Review checkpoint, tell the human to run `/prepare-checkpoint` and bring the repo for review.
