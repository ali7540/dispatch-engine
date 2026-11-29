---
name: fix-bug
description: Fix a defect properly. Reproduce, form a hypothesis, write a failing regression test, fix the root cause, and log it in ERRORS.md. Use whenever a test fails unexpectedly, behaviour contradicts the docs, or the human reports a bug.
argument-hint: "[short bug description]"
---

# /fix-bug $ARGUMENTS

Never fix a bug by weakening a check, loosening an assertion, raising a timeout, catching-and-ignoring an error, or deleting/skipping a test. If the test itself is wrong, prove it against the docs first and record that reasoning in ERRORS.md.

1. **Reproduce**
   - Get the exact error (full message + stack + failing command). Copy it verbatim.
   - Find the smallest reproduction (single test, single request, single simulator seed). If you can't reproduce it, say so and gather more data (logs with request id, event rows, Redis keys) before changing code.
2. **Hypothesis**
   - Write 1–3 candidate causes, ranked, each with how to confirm or refute it. Check the cheapest first. Use logs, `EXPLAIN`, Redis `MONITOR` on the test instance, or a debugger, not guesses.
3. **Failing regression test**
   - Write a test that fails for the right reason: the assertion message should match the bug. Name it `regression: E<NNN> <short description>` (next free id in ERRORS.md).
   - Run it and paste the failure.
4. **Root-cause fix**
   - Fix the cause, not the symptom. If the cause is in shared code, check for other callers with the same issue.
   - Run the regression test (now passing) and the full related suite.
5. **Log it** in `ERRORS.md` using the template: id, date, task, area, symptom, exact error, hypothesis list, root cause, fix (files), regression test name, lesson (one line a future agent should know).
6. If this is part of the current task, it goes in that task's commit. If it is an unrelated bug, finish or pause the current task first, then fix it in a separate commit `fix(E<NNN>): ...`, recorded in PROGRESS.md.
7. Two failed fix attempts → STOP. Write the evidence and remaining hypotheses in `PROGRESS.md → Known issues` and ask the human.
