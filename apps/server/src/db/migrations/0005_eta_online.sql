-- 0005_eta_online: online ETA monitoring + the two speed features the ETA model needs (T31, ML_PIPELINE §6).
-- One row per accepted, non-batched offer: what dispatch predicted, the heuristic for the same leg, and
-- (filled at AT_PICKUP) what actually happened.
ALTER TABLE eta_predictions ADD COLUMN distance_m integer;
ALTER TABLE eta_predictions ADD COLUMN baseline_sec integer;
ALTER TABLE eta_predictions ADD COLUMN arrived_at timestamptz;
-- rider_speed_7d: this rider's finished legs in the last 7 days.
CREATE INDEX eta_predictions_rider_arrived_idx ON eta_predictions (rider_id, arrived_at DESC) WHERE actual_sec IS NOT NULL;
-- city_speed_60m: every leg that finished in the last hour.
CREATE INDEX eta_predictions_arrived_idx ON eta_predictions (arrived_at) WHERE actual_sec IS NOT NULL;
-- fill the actual at AT_PICKUP
CREATE INDEX eta_predictions_order_rider_idx ON eta_predictions (order_id, rider_id) WHERE actual_sec IS NULL;
