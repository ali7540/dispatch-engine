-- Release a reservation after decline / expiry / cancel — only if it is still OUR offer.
-- KEYS[1] = rider hash  KEYS[2] = reservation key   ARGV[1] = offerId
-- Returns 1 if released, 0 if the rider was not holding this offer (no-op).
local h = KEYS[1]
if redis.call('HGET', h, 'pending_offer_id') ~= ARGV[1] then
  if redis.call('GET', KEYS[2]) == ARGV[1] then redis.call('DEL', KEYS[2]) end
  return 0
end
local active = tonumber(redis.call('HGET', h, 'active_orders') or '0') or 0
local status = redis.call('HGET', h, 'status')
if status == 'RESERVED' then
  redis.call('HSET', h, 'status', (active > 0) and 'BUSY' or 'IDLE')
end
redis.call('HSET', h, 'pending_offer_id', '')
if redis.call('GET', KEYS[2]) == ARGV[1] then redis.call('DEL', KEYS[2]) end
return 1
