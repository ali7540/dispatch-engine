-- 0004_analytics_indexes: indexes for ops analytics (T28, AC3) and the ops order list (T27).
-- Every analytics query is bounded by a time range, optionally per pickup zone. The BRIN index on
-- orders.placed_at is tiny but only pays off on huge, append-ordered tables; a btree serves a 24 h window
-- of 100k+ orders directly. The (zone, time) index serves the zone filter.
CREATE INDEX orders_placed_idx ON orders (placed_at DESC, id DESC);
CREATE INDEX orders_zone_placed_idx ON orders (pickup_zone_id, placed_at DESC);
-- "Orders that ever hit UNASSIGNABLE" scans only those events.
CREATE INDEX order_events_unassignable_idx ON order_events (aggregate_id) WHERE type = 'order.unassignable';
-- Acceptance-rate time series buckets offers by send time.
CREATE INDEX offers_sent_idx ON offers (sent_at);
-- Alerts feed and the API's alert relay read newest first.
CREATE INDEX alerts_created_idx ON alerts (created_at DESC, id DESC);
