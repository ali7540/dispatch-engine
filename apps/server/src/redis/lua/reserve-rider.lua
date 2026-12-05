-- Atomically reserve a rider for one offer (INV-2, ADR-0005). Read-check-write in ONE step.
-- KEYS[1] = de:rider:{id} (hash)   KEYS[2] = de:rider:{id}:reservation (string)
-- ARGV[1] = offerId  ARGV[2] = reservation TTL ms  ARGV[3] = now ms  ARGV[4] = GPS stale limit ms
-- Returns { 1, 'OK' } or { 0, reason }
local h = KEYS[1]
local res = KEYS[2]
if redis.call('EXISTS', h) == 0 then return { 0, 'NO_STATE' } end
local f = redis.call('HMGET', h, 'status', 'pending_offer_id', 'active_orders', 'max_batch', 'last_ping_at')
local status, pending = f[1], f[2]
local active = tonumber(f[3] or '0') or 0
local maxBatch = tonumber(f[4] or '2') or 2
local lastPing = tonumber(f[5] or '0') or 0

-- Self-heal: a reservation whose key expired (crashed worker) no longer blocks the rider.
if status == 'RESERVED' and redis.call('EXISTS', res) == 0 then
  status = (active > 0) and 'BUSY' or 'IDLE'
  pending = ''
end
if status == 'OFFLINE' or status == false then return { 0, 'OFFLINE' } end
if status == 'RESERVED' or (pending and pending ~= '') then return { 0, 'PENDING_OFFER' } end
if redis.call('EXISTS', res) == 1 then return { 0, 'PENDING_OFFER' } end
if active >= maxBatch then return { 0, 'AT_CAPACITY' } end
if tonumber(ARGV[3]) - lastPing > tonumber(ARGV[4]) then return { 0, 'STALE_GPS' } end

redis.call('HSET', h, 'status', 'RESERVED', 'pending_offer_id', ARGV[1])
redis.call('SET', res, ARGV[1], 'PX', ARGV[2])
return { 1, 'OK' }
