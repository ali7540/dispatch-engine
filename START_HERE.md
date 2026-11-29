# START HERE (for you, the human)

You are the reviewer and decision-maker. The coding agent (Claude Code) builds one task at a time, and you check its evidence. This page tells you how to run the loop.

## 1. What's in this folder
| File | What it is | You… |
|---|---|---|
| `AGENTS.md` / `CLAUDE.md` | Rules the agent loads automatically | read once |
| `.claude/rules/` | Topic rules (style, testing, security, backend, frontend, dispatch safety, AI safety) | skim |
| `.claude/skills/` | `/start-task`, `/finish-task`, `/fix-bug`, `/prepare-checkpoint` workflows | use them |
| `docs/PRD.md` | What we're building and why (requirements with IDs, demos, scale targets) | **read fully** |
| `docs/DISPATCH_ENGINE.md` | The algorithm, the core of your interviews | **read fully** |
| `docs/ARCHITECTURE.md`, `API.md`, `DB_SCHEMA.md` | How it fits together | read as tasks need |
| `docs/ML_PIPELINE.md`, `LLM_COPILOT.md`, `SIMULATOR.md`, `TESTING.md`, `EVAL.md` | Domain specs | read before those phases |
| `docs/adr/` | Why each big decision was made | read; they become interview answers |
| `TASKS.md` | 38 tasks + 7 review checkpoints, each with acceptance criteria | follow in order |
| `PROGRESS.md` | Project memory: state, versions, questions for you, metrics | check after every task |
| `ERRORS.md` | Bug log | check it's growing |
| `CONCEPTS.md` | What you must be able to explain | **your** homework |
| `evals/` | Copilot gold questions and hostile prompts; ML results | you verify gold answers (T34) |

## 2. One-time setup (before T01)
1. Install: **Node 26 LTS** via nvm (`nvm install 26`), **Docker Desktop** (start it), **Python 3.12**, **Git**, VS Code (optional), and **Claude Code**.
2. Run `uname -m` and put the answer in `PROGRESS.md → Questions for human → Q1` (arm64 = Apple Silicon → multi-arch PostGIS image).
3. Install the Claude Code config (rules, skills, settings) into `.claude/`: `bash claude-setup/install.sh`. Then open `claude` and run `/context` to confirm the rule files load, and type `/` to see `start-task`, `finish-task`, `fix-bug` and `prepare-checkpoint`.
4. In this folder: `git init && git add -A && git commit -m "T00: agent pack (design docs)"`.
5. Answer Q3 in PROGRESS.md (time budget and experience) if the assumption is wrong.
6. Later accounts (only when the task asks): GitHub repo (T05), Google AI Studio API key for Gemini (T34), hosting account (T38).

## 3. The loop for every task
```text
claude                        # open Claude Code in this folder
/start-task T01               # agent reads state, checks deps, posts a plan
→ you: read the plan. Does every acceptance criterion have a concrete check? If not, say so.
→ agent implements
/finish-task T01              # agent shows evidence per criterion, runs make check, updates docs, commits once
→ you: review (5–15 min, see checklist below), then start a NEW session for the next task
```
One task per session keeps context clean. If the agent asks a question in PROGRESS.md, answer it there (or in chat), then rerun `/start-task`.

### Your 10-minute review checklist per task
- [ ] `git show --stat`: only files related to this task changed; one commit named `T<NN>: …`
- [ ] Evidence block in TASKS.md: every AC has a test name/command output, not just "done"
- [ ] Run `make check` yourself (trust, but verify)
- [ ] Open 1–2 of the new tests: do they assert something meaningful? Would they fail if the feature broke?
- [ ] No `.skip`/`.only`, no loosened assertions, no raised timeouts in the diff
- [ ] Docs updated if API/DB/env changed
- [ ] PROGRESS log entry written; ERRORS.md has entries if anything broke
- [ ] You can explain what changed in 2 sentences (add to CONCEPTS.md "My words")

## 4. Review checkpoints (R1–R7)
At each `R<N>` task: run `/prepare-checkpoint R<N>`, then bring the repo (or the checkpoint bundle + diff) back to me (your technical lead) and say "review R<N>". I'll write `reports/REVIEW_<range>.md` with High/Medium/Low findings and a fix order: security holes, layers that exist but don't actually protect anything, tests passing for the wrong reason, per-user limits, config drift, skipped criteria and process gaps. High findings become tasks before continuing.

## 5. Demo accounts (after T04 seed; dev only)
| Role | Email | Password |
|---|---|---|
| Customer | `customer1@demo.local` | `SEED_PASSWORD` from your `.env` |
| Restaurant | `restaurant1@demo.local` | same |
| Rider | `rider1@demo.local` | same |
| Ops | `ops1@demo.local` | same |

## 6. Timeline (assumed ~3–4 h/day)
| Weeks | Phase | Ends with |
|---|---|---|
| 1 | A: Foundation (T01–T06) | R1 |
| 2 | B: Orders & riders (T07–T12) | R2 |
| 3–4 | C: Dispatch core (T13–T18) | R3 (most important review) |
| 4–5 | D: Simulator (T19–T22) | R4 + first compare report |
| 5–6 | E: Web apps (T23–T29) | R5 |
| 7 | F: ML + copilot (T30–T34) | R6 |
| 8–9 | G: Hardening, README, deploy (T35–T38) | R7 + live URL |
If you fall behind, use the cut order at the top of TASKS.md. **Never cut tests, invariants or reviews.**

## 7. Interview prep as you go
After each phase, do the matching CONCEPTS.md section out loud. By the end you should be able to whiteboard: the order state machine, the dispatch sequence diagram, the two-orders-one-rider race, the outbox flow, and the SMART cost function, and say what you measured.

## 8. If something goes wrong
- Agent stuck twice on the same bug → it writes to PROGRESS → Known issues and stops. Bring it to me with the error.
- Agent wants to change the stack or a requirement → it must propose in PROGRESS; you decide; an ADR is written.
- `make check` red on main → nothing else proceeds until fixed via `/fix-bug`.
