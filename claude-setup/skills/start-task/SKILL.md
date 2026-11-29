---
name: start-task
description: Begin work on one task from TASKS.md. Checks repo state, dependencies and docs, then writes a verification plan before any code is written. Run at the start of every session.
disable-model-invocation: true
argument-hint: "[T<NN>]"
---

# /start-task $ARGUMENTS

You are starting task **$ARGUMENTS**. Do not write production code until step 7 is done.

1. **Repo state**
   - Run `git status --short` and `git log --oneline -5`.
   - If there are uncommitted changes you did not make in this session: STOP. Report them and ask the human what to do. Never discard or commit someone else's changes.
2. **Read state**
   - Read `PROGRESS.md` fully (current state, known issues, questions for human).
   - If an open question in "Questions for human" blocks this task: STOP and say so.
3. **Find the task**
   - Open `TASKS.md`, locate `### $ARGUMENTS`. If it is ticked `[x]`, STOP. If it is a 👤 task, list exactly what the human must do and do only the parts that don't need them.
   - Check every `Depends on` task is ticked. If not: STOP and name the missing ones.
4. **Read only what the task needs**
   - Read the docs listed in the task's `Read:` field (whole sections, not just headings).
   - Skim `ERRORS.md` entries tagged with the same area.
   - Look at the existing code you will touch (`rg` / file reads). Note existing patterns to follow.
5. **Environment check**
   - `make up` is running (or start it) and `make check` passes **before** you change anything. If it fails, the repo is already broken: log it in PROGRESS → Known issues and ask before continuing (unless this task is the fix).
6. **Write the plan** in your reply (not a file), with this structure:
   ```
   Task: $ARGUMENTS — <title>
   Files to create/change: ...
   Docs to update in the same commit: ...
   New dependencies (with justification) or "none": ...
   Acceptance criteria → how each will be verified:
     AC1 <text> → test `<file> > <test name>` / command `<cmd>` / manual check <steps>
     AC2 ...
   Risks / open questions: ...
   ```
   Every acceptance criterion must map to concrete evidence. If one cannot be verified, say so now.
7. **Ambiguity check**: if anything in the task conflicts with PRD/ADR/API/DB_SCHEMA, or the plan needs a decision not covered by the docs, write it under `PROGRESS.md → Questions for human` and STOP.
8. Then implement in small steps: test first for domain logic, run the relevant tests often, keep the diff focused on this task only. Out-of-scope issues you notice go to `PROGRESS.md → Follow-ups`, not into this diff.
