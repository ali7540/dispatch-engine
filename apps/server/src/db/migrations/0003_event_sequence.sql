-- 0003_event_sequence: total insertion order for events (ERRORS.md E005).
-- created_at can be identical for several events (same millisecond, or a frozen test clock) and the
-- uuid tie-breaker has random bits, so timelines could come back shuffled. `seq` is assigned by
-- Postgres at insert time and is used for ordering timelines and the outbox relay.
ALTER TABLE order_events ADD COLUMN seq bigint GENERATED ALWAYS AS IDENTITY;

DROP INDEX order_events_unpublished_idx;
DROP INDEX order_events_aggregate_idx;
CREATE INDEX order_events_unpublished_idx ON order_events (seq) WHERE published_at IS NULL;
CREATE INDEX order_events_aggregate_idx ON order_events (aggregate_id, seq);

-- New identity sequence needs the same grant as other sequences (default privileges cover it, kept explicit).
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO dispatch_app;
