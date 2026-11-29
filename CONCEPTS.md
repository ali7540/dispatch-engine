# CONCEPTS: explain these in your own words before interviews

How to use: after each phase, try to explain each ticked concept **out loud without notes in 2 minutes**, then point at the exact file/test in this repo that shows it. Write your own explanation under "My words" (not the agent's). Tick only when you can also answer the follow-up question.

Legend: `[ ]` not yet · `[~]` shaky · `[x]` confident

## A. System design & architecture
- [ ] **Modular monolith vs microservices**: why one codebase with api + worker processes. *Follow-up: when would you split dispatch into its own service?* (ADR-0001)
- [ ] **Stateless API + horizontal scaling**: what state lives where; why WebSockets need sticky sessions or a pub/sub adapter.
- [ ] **Source of truth vs cache/live state**: Postgres vs Redis for riders; how drift is detected and repaired. *Follow-up: what if Redis is wiped mid-dinner-rush?* (ADR-0003, `rebuildRiderState`)
- [ ] **Dual-write problem & transactional outbox**. *Follow-up: why not publish to Redis inside the DB transaction?* (ADR-0004)
- [ ] **At-least-once delivery & idempotent consumers**: dedupe by event id. *Follow-up: can you get exactly-once?*
- [ ] **Delayed jobs** (BullMQ) vs cron vs `setTimeout`; deterministic job ids.
- [ ] **Back-pressure & rate limiting**: sliding window vs token bucket; why limit per user, not per IP.
- [ ] **Partitioning plan for 50k riders / multiple cities** (key prefixes by city, sharding Redis, partitioned tables).

My words:

## B. Concurrency & correctness
- [ ] **State machines** for orders/offers/riders; side effects as data. *Follow-up: how do you add a new state safely?*
- [ ] **Optimistic concurrency** (`WHERE status = expected`, `version`) vs pessimistic (`SELECT … FOR UPDATE`).
- [ ] **Atomic reservation with Lua** and why "read then write" fails under concurrency. (INV-2 test)
- [ ] **DB constraints as a backstop** (partial unique indexes). *Follow-up: why both Lua and the index?*
- [ ] **Idempotency keys**: in-progress marker, replay, mismatch. *Follow-up: what happens if the server crashes after commit but before responding?*
- [ ] **Race: two orders, one rider**: walk through the exact sequence. (DEMO-3)
- [ ] **Invariants** INV-1..9 and how they're tested (unit, integration, post-run checker).

My words:

## C. Geo & real-time
- [ ] **Haversine distance**, why lat/lng vs lng/lat order bites you, detour factor.
- [ ] **Redis GEO (geohash in a sorted set)**: how GEOSEARCH finds neighbours; complexity.
- [ ] **PostGIS geography vs geometry, GIST index, KNN `<->`**. (EXPLAIN in T04)
- [ ] **GPS noise, accuracy, staleness, teleport detection**: why each rejection rule exists.
- [ ] **Geofences** for pickup/drop and their trade-offs (noise vs fraud).
- [ ] **Socket.IO rooms, auth handshake, fan-out, throttling, viewport filtering**.
- [ ] **Rendering 10k markers** (canvas vs DOM).

My words:

## D. Dispatch algorithm
- [ ] **Why "nearest rider" is not optimal**: rider wait vs food wait, acceptance, fairness.
- [ ] **Weighted cost function** and choosing weights ("seconds-equivalent"). *Follow-up: how would you tune them?*
- [ ] **Dispatch timing** (`dispatch_at`) and its effect on rider idle time.
- [ ] **Sequential offers vs broadcast vs global matching (Hungarian / min-cost flow)**. (ADR-0005, S1)
- [ ] **Batching** conditions and their cost.
- [ ] **Explainability**: decision records. *Follow-up: why store top-10 instead of all candidates?*
- [ ] **Offline simulation, determinism, A/B comparison, bootstrap confidence intervals**. *Follow-up: why can simulated wins fail to transfer to the real world?*

My words:

## E. ML
- [ ] **Baselines first**: heuristic ETA, seasonal naive. *Follow-up: what if the model doesn't beat the baseline?*
- [ ] **Time-based train/test split and data leakage**.
- [ ] **MAE vs p90 error vs MAPE; WAPE for demand**.
- [ ] **Gradient boosted trees** at a high level; why they suit tabular data.
- [ ] **Serving**: batching, timeouts, circuit breaker, fallback, model versioning, online monitoring.
- [ ] **Synthetic data limits**: what the models actually learned.

My words:

## F. LLM / AI safety
- [ ] **Tool calling / function calling** loop.
- [ ] **Prompt injection** (direct and via data), and why read-only tools + a separate DB role matter more than prompt wording.
- [ ] **Grounding & citations**; the groundedness checker and its limits.
- [ ] **Evals**: gold sets, hostile sets, dev vs test split, human verification. *Follow-up: how do you avoid overfitting prompts to the eval?*
- [ ] **Cost & rate control**: budgets, per-user limits; provider-agnostic client.

My words:

## G. Security
- [ ] **Password hashing (argon2id)**; why not SHA-256.
- [ ] **JWT access + rotating refresh tokens, reuse detection**; where tokens are stored and why.
- [ ] **AuthZ = role + ownership**; why 404 instead of 403 for others' resources.
- [ ] **SQL injection prevention with parameterised queries**; `sql` template safety.
- [ ] **PII minimisation** (who can see rider location / customer address, and when).
- [ ] **Least-privilege DB roles** (app, migrate, copilot read-only).

My words:

## H. Testing & engineering process
- [ ] **Test pyramid** here and why integration tests use a real Postgres/Redis.
- [ ] **Dependency injection** for clock/RNG/clients, and why tests must never touch dev data.
- [ ] **Regression tests + error log**: the habit and its value.
- [ ] **Load testing** with k6: what p95 means; finding the bottleneck.
- [ ] **CI gates**, coverage on domain code, dependency audits.

My words:
