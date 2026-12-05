-- Move jobs whose processing lease expired back to "due" (crash recovery).
-- KEYS[1] = due  KEYS[2] = processing   ARGV[1] = now ms. Returns number reaped.
local ids = redis.call('ZRANGEBYSCORE', KEYS[2], '-inf', ARGV[1])
for _, id in ipairs(ids) do
  redis.call('ZREM', KEYS[2], id)
  redis.call('ZADD', KEYS[1], ARGV[1], id)
end
return #ids
