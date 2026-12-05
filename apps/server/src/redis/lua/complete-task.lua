-- An active order ended for this rider (delivered / cancelled / unassigned): active_orders − 1.
-- KEYS[1] = rider hash   ARGV[1] = now ms (recorded as idle_since when the rider becomes free).
-- Returns the new active_orders.
local h = KEYS[1]
if redis.call('EXISTS', h) == 0 then return 0 end
local active = tonumber(redis.call('HGET', h, 'active_orders') or '0') or 0
if active > 0 then active = active - 1 end
redis.call('HSET', h, 'active_orders', active)
local status = redis.call('HGET', h, 'status')
if status == 'BUSY' or status == 'IDLE' then
  redis.call('HSET', h, 'status', (active > 0) and 'BUSY' or 'IDLE')
end
if active == 0 then redis.call('HSET', h, 'idle_since', ARGV[1]) end
return active
