---
name: prepare-checkpoint
description: Prepare a review-checkpoint bundle so the human (and their reviewer) can audit the code against the docs. Collects evidence only and does not fix anything.
disable-model-invocation: true
argument-hint: "[R<N>]"
---

# /prepare-checkpoint $ARGUMENTS

This task does **not** change application code. It produces `reports/CHECKPOINT_$ARGUMENTS.md` for the reviewer, who then writes `reports/REVIEW_<range>.md`.

1. Identify the task range covered by $ARGUMENTS from `TASKS.md` (tasks since the previous checkpoint).
2. Run and capture output (summary lines only): `make check`, `make test-e2e` (if web exists), `npm audit --omit=dev`, `pip-audit` (if ml exists), `git log --oneline <prev-checkpoint>..HEAD`.
3. Write `reports/CHECKPOINT_$ARGUMENTS.md` with:
   - Tasks in range: ID, title, ticked?, commit hash, link to its Evidence block.
   - Any acceptance criterion marked 👤 or not fully evidenced.
   - Test inventory: counts of unit/integration/e2e tests per module; list of invariant tests (`invariant:`) and regression tests (`regression:`).
   - Config drift check: every var used in `settings.ts` is in `.env.example` and vice versa (show the diff, if any).
   - Docs drift check: endpoints registered in the router vs endpoints in `docs/API.md`; tables in migrations vs `docs/DB_SCHEMA.md` (list mismatches).
   - Security self-check: routes without `requireRole`, raw `sql` usages, places reading `process.env`, rate limiters and what key they use (user id vs IP).
   - ERRORS.md entries added in range (count + ids). If zero, say so explicitly.
   - Metrics measured in range.
   - Open questions and known issues.
4. Commit: `R<N>: checkpoint bundle` (this is the one commit allowed for the checkpoint task).
5. Tell the human: "Checkpoint ready, bring the repo for review." Do not start the next task until `reports/REVIEW_<range>.md` exists and its High findings are turned into tasks.
