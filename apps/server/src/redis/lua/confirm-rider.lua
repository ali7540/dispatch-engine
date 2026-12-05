-- Offer accepted: RESERVED → BUSY, active_orders + 1, clear the reservation.
-- KEYS[1] = rider hash  KEYS[2] = reservation key   ARGV[1] = offerId
-- Returns new active_orders, or -1 if the rider is not holding this offer (caller repairs from Postgres).
local h = KEYS[1]
if redis.call('HGET', h, 'pending_offer_id') ~= ARGV[1] then return -1 end
local active = redis.call('HINCRBY', h, 'active_orders', 1)
redis.call('HSET', h, 'status', 'BUSY', 'pending_offer_id', '')
redis.call('DEL', KEYS[2])
return active
