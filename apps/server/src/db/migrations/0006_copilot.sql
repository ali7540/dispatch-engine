-- 0006_copilot: read-only views for the ops copilot (T33, LLM_COPILOT §2, ai-safety.md) + conversation storage.
-- dispatch_copilot_ro may SELECT these views and nothing else. Views run with the owner's rights, so the role
-- never touches base tables. PII minimisation: no drop coordinates or addresses, no emails, no phone numbers,
-- people appear only as id + first name.

CREATE VIEW copilot_zones AS
SELECT id, name FROM zones;

CREATE VIEW copilot_riders AS
SELECT r.id,
       split_part(u.name, ' ', 1) AS first_name,
       r.live_status,
       r.account_status,
       r.last_ping_at,
       (SELECT z.id FROM zones z WHERE r.last_location IS NOT NULL AND ST_Covers(z.boundary, r.last_location) LIMIT 1) AS zone_id,
       EXISTS (SELECT 1 FROM rider_shifts s WHERE s.rider_id = r.id AND s.ended_at IS NULL) AS on_shift
  FROM riders r JOIN users u ON u.id = r.id;

CREATE VIEW copilot_orders AS
SELECT o.id,
       o.status,
       left(r.name, 200) AS restaurant_name,
       o.pickup_zone_id,
       pz.name AS pickup_zone_name,
       o.drop_zone_id,
       dz.name AS drop_zone_name,
       split_part(cu.name, ' ', 1) AS customer_first_name,
       o.assigned_rider_id,
       split_part(ru.name, ' ', 1) AS rider_first_name,
       left(o.note, 200) AS note,
       o.placed_at, o.accepted_at, o.dispatching_at, o.assigned_at, o.at_pickup_at,
       o.ready_at_estimate, o.food_ready_at, o.picked_up_at, o.delivered_at, o.cancelled_at,
       o.promised_at,
       o.dispatch_attempts, o.auto_retries,
       left(o.cancel_reason, 200) AS cancel_reason,
       EXISTS (SELECT 1 FROM order_events e WHERE e.aggregate_id = o.id AND e.type = 'order.unassignable') AS ever_unassignable,
       (SELECT max(e.created_at) FROM order_events e WHERE e.aggregate_id = o.id AND e.type = 'order.unassignable') AS unassignable_at
  FROM orders o
  JOIN restaurants r ON r.id = o.restaurant_id
  JOIN zones pz ON pz.id = o.pickup_zone_id
  JOIN zones dz ON dz.id = o.drop_zone_id
  JOIN users cu ON cu.id = o.customer_id
  LEFT JOIN users ru ON ru.id = o.assigned_rider_id;

CREATE VIEW copilot_offers AS
SELECT f.id, f.order_id, f.rider_id, split_part(u.name, ' ', 1) AS rider_first_name, f.attempt_no, f.status,
       f.decline_reason, f.is_batch, f.sent_at, f.expires_at, f.responded_at
  FROM offers f JOIN users u ON u.id = f.rider_id;

CREATE VIEW copilot_dispatch_decisions AS
SELECT d.id, d.order_id, d.attempt_no, d.strategy, d.config_version, d.decided_at, d.latency_ms, d.radius_m,
       d.candidates_considered, d.chosen_rider_id, d.outcome, d.weights, d.model_versions, d.candidates
  FROM dispatch_decisions d;

CREATE VIEW copilot_pickup_etas AS
SELECT p.order_id, o.pickup_zone_id AS zone_id, p.rider_id, p.predicted_sec, p.actual_sec, p.model_version, p.created_at
  FROM eta_predictions p JOIN orders o ON o.id = p.order_id;

CREATE VIEW copilot_demand_forecast AS
SELECT f.zone_id, z.name AS zone_name, f.bucket_start, f.predicted_orders, f.model_version, f.created_at
  FROM demand_forecasts f JOIN zones z ON z.id = f.zone_id;

GRANT SELECT ON copilot_zones, copilot_riders, copilot_orders, copilot_offers, copilot_dispatch_decisions,
  copilot_pickup_etas, copilot_demand_forecast TO dispatch_copilot_ro;

-- Conversation storage (written by the API through the normal app pool; not visible to the copilot role).
CREATE TABLE copilot_conversations (
  id         uuid PRIMARY KEY,
  user_id    uuid NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL
);
CREATE INDEX copilot_conversations_user_idx ON copilot_conversations (user_id, created_at DESC);

CREATE TABLE copilot_messages (
  id              uuid PRIMARY KEY,
  conversation_id uuid NOT NULL REFERENCES copilot_conversations(id) ON DELETE CASCADE,
  role            text NOT NULL CHECK (role IN ('user', 'assistant')),
  content         text NOT NULL,
  tool_calls      jsonb NOT NULL DEFAULT '[]',
  suggested_actions jsonb NOT NULL DEFAULT '[]',
  prompt_version  text,
  model           text,
  outcome         text,
  input_tokens    integer NOT NULL DEFAULT 0,
  output_tokens   integer NOT NULL DEFAULT 0,
  latency_ms      integer NOT NULL DEFAULT 0,
  created_at      timestamptz NOT NULL
);
CREATE INDEX copilot_messages_conversation_idx ON copilot_messages (conversation_id, created_at);
CREATE INDEX copilot_messages_created_idx ON copilot_messages (created_at);
