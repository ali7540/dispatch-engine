# T28 AC3 — analytics queries use indexes (100k fixture orders)

Date: 2026-12-05 · Database: `dispatch_test` (test container, PostgreSQL 17 + PostGIS) · Query: the exact `orderKpis`
SQL from `apps/server/src/modules/analytics/repo.ts` (prepared, then `EXPLAIN (ANALYZE, BUFFERS)`).

**Fixture:** the seeded demo city plus 100,000 delivered orders spread over 30 days. Real orders are appended in
time order, so after inserting the fixture in random time order it was physically ordered with
`CLUSTER orders USING orders_placed_idx` (placed_at correlation −1). Without that step (random physical order)
the unfiltered 24 h query fell back to a sequential scan (38.8 ms), which is not what production data looks like.

| Window / filter | Plan | Index | Execution |
|---|---|---|---|
| Last 24 h, all zones (3,364 rows) | Bitmap Heap Scan | `orders_placed_brin` | **2.19 ms** |
| Last 1 h, all zones (138 rows) | Index Scan | `orders_placed_idx` (migration 0004) | **0.19 ms** |
| Last 24 h, one zone (171 rows) | Bitmap Heap Scan | `orders_zone_placed_idx` (migration 0004) | **0.58 ms** |

## Raw output

### 1. Before CLUSTER (random physical order) — last 24 h, all zones
```
 Aggregate (actual time=38.740..38.740 rows=1 loops=1)
   Buffers: shared hit=3580
   ->  Seq Scan on orders (actual time=0.027..36.126 rows=3365 loops=1)
         Filter: ((placed_at >= '2026-12-04 17:36:43.240361+00'::timestamp with time zone) AND (placed_at < '2026-12-05 17:36:43.240361+00'::timestamp with time zone))
         Rows Removed by Filter: 96635
         Buffers: shared hit=3572
 Planning:
   Buffers: shared hit=279
 Planning Time: 0.947 ms
 Execution Time: 38.837 ms
(10 rows)
```

### 2. One zone, last 24 h
```
 Aggregate (actual time=0.505..0.505 rows=1 loops=1)
   Buffers: shared hit=100
   ->  Bitmap Heap Scan on orders (actual time=0.098..0.378 rows=171 loops=1)
         Recheck Cond: ((pickup_zone_id = '0193b000-0000-7000-8000-0000000f4241'::uuid) AND (placed_at >= '2026-12-04 17:36:43.346169+00'::timestamp with time zone) AND (placed_at < '2026-12-05 17:36:43.346169+00'::timestamp with time zone))
         Heap Blocks: exact=89
         Buffers: shared hit=92
         ->  Bitmap Index Scan on orders_zone_placed_idx (actual time=0.080..0.080 rows=171 loops=1)
               Index Cond: ((pickup_zone_id = '0193b000-0000-7000-8000-0000000f4241'::uuid) AND (placed_at >= '2026-12-04 17:36:43.346169+00'::timestamp with time zone) AND (placed_at < '2026-12-05 17:36:43.346169+00'::timestamp with time zone))
               Buffers: shared hit=3
 Planning:
   Buffers: shared hit=285
 Planning Time: 0.547 ms
 Execution Time: 0.578 ms
(13 rows)
```

### 3. After CLUSTER — last 24 h, all zones
```
 Aggregate (actual time=2.115..2.115 rows=1 loops=1)
   Buffers: shared hit=144
   ->  Bitmap Heap Scan on orders (actual time=0.044..0.678 rows=3364 loops=1)
         Recheck Cond: ((placed_at >= '2026-12-04 17:36:54.790212+00'::timestamp with time zone) AND (placed_at < '2026-12-05 17:36:54.790212+00'::timestamp with time zone))
         Rows Removed by Index Recheck: 220
         Heap Blocks: lossy=128
         Buffers: shared hit=136
         ->  Bitmap Index Scan on orders_placed_brin (actual time=0.037..0.037 rows=1280 loops=1)
               Index Cond: ((placed_at >= '2026-12-04 17:36:54.790212+00'::timestamp with time zone) AND (placed_at < '2026-12-05 17:36:54.790212+00'::timestamp with time zone))
               Buffers: shared hit=8
 Planning:
   Buffers: shared hit=284 read=11
 Planning Time: 0.587 ms
 Execution Time: 2.188 ms
(14 rows)
```

### 4. After CLUSTER — last 1 h, all zones
```
 Aggregate (actual time=0.123..0.123 rows=1 loops=1)
   Buffers: shared hit=16
   ->  Index Scan using orders_placed_idx on orders (actual time=0.004..0.015 rows=138 loops=1)
         Index Cond: ((placed_at >= '2026-12-05 16:36:54.860995+00'::timestamp with time zone) AND (placed_at < '2026-12-05 17:36:54.860995+00'::timestamp with time zone))
         Buffers: shared hit=8
 Planning:
   Buffers: shared hit=281
 Planning Time: 0.443 ms
 Execution Time: 0.194 ms
(9 rows)
```
