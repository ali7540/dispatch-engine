# PROGRESS

> The agent reads this first in every session and updates it at `/finish-task`. Keep it truthful; it is the project's memory.

## Current state
Design complete (agent pack v1, 2026-11-30). No code yet. Next task: **T01** (👤 needs machine setup first, see START_HERE.md).

## Environment facts
| Item | Value | Verified on | By |
|---|---|---|---|
| Machine arch (`uname -m`) | _unknown_ (👤 fill: arm64 for Apple Silicon / x86_64) | | |
| Node.js | 26.x LTS (Active LTS since Oct 2026; 24.x is the fallback if a native dep fails) | | |
| npm | _record at T01_ | | |
| Python | 3.12.x | | |
| Docker Desktop | _record at T01_ | | |
| Postgres/PostGIS image | `postgis/postgis:17-3.5` (amd64) or multi-arch `imresamu/postgis:17-3.5` on arm64. **Verify the tag exists** at T01 (ADR-0003) | | |
| Redis image | `redis:7-alpine` or newer; record exact tag | | |
| Express | 5.x (`latest` on npm) | 2026-11-30 (docs) | design |
| Vite / React / Tailwind | Vite 8.x · React 19.2.x · Tailwind CSS 4.2.x (≥ 4.2.2 for Vite 8 support) | 2026-11-30 (web search) | design |
| react-leaflet / leaflet | 5.0.x / 1.9.x (react-leaflet 5 requires React 19) | 2026-11-30 | design |
| BullMQ | 6.x (v6 released Jul 2026; check migration notes) | 2026-11-30 | design |
| Other pinned versions | _record exact versions from `npm view` at install time_ | | |
| LLM endpoint | `https://generativelanguage.googleapis.com/v1beta/openai/` | 2026-11-30 (Google docs) | design |
| LLM model id | _👤 copy current free-tier Flash/Flash-Lite id from AI Studio at T34_ | | |
| Claude Code instruction files | `CLAUDE.md` imports `@AGENTS.md`; rules in `.claude/rules/*.md` with `paths:` YAML list frontmatter; skills in `.claude/skills/<name>/SKILL.md` with `disable-model-invocation: true` for workflows | 2026-11-30 (code.claude.com docs) | design |
| Dev URLs | API http://localhost:3000 · Web http://localhost:5173 · ML http://localhost:8001 | | |
| Deployed URL | _T38_ | | |

## Known issues
- _(none)_

## Questions for human
- Q1 (T01): What is your machine architecture (`uname -m`)? Decides the PostGIS image.
- Q2 (T05): GitHub repo name/visibility (public recommended for a resume project)?
- Q3 (assumption to confirm): Time budget assumed ~3–4 h/day for ~8–9 weeks; comfortable with JS/React/SQL basics, new to Redis, geo-indexing, queues and ML. Correct?

## Follow-ups
- _(none)_

## Dependencies added
| Date | Package@version | Workspace | Why | Alternatives considered |
|---|---|---|---|---|
| | | | | |

## Metrics history
| Date | Task | Metric | Value | How measured | Where recorded |
|---|---|---|---|---|---|
| | | | | | |

## Log
- 2026-11-30: Design: agent pack created (AGENTS/CLAUDE, rules, skills, docs, ADRs, evals, tasks). Decisions: food delivery; Node 26 + TS + Express 5; PostGIS + Redis GEO; Redis Streams + BullMQ; Leaflet + OSM; Python ML service with baselines; read-only copilot via OpenAI-compatible API (Gemini default); 4 web apps; deployment decided later.
