-- Claim up to N due jobs (delayed-job scheduler, ADR-0013). Due = score ≤ now.
-- Claimed jobs move to the "processing" set with a lease; if the worker dies, the lease expires and
-- jobs-reap.lua puts them back (no job is lost).
-- KEYS[1] = de:jobs:due (zset)  KEYS[2] = de:jobs:processing (zset)  KEYS[3] = de:jobs:data (hash)
-- ARGV[1] = now ms  ARGV[2] = max jobs  ARGV[3] = lease ms
-- Returns flat list: id1, json1, id2, json2, ...
local ids = redis.call('ZRANGEBYSCORE', KEYS[1], '-inf', ARGV[1], 'LIMIT', 0, tonumber(ARGV[2]))
local out = {}
for _, id in ipairs(ids) do
  redis.call('ZREM', KEYS[1], id)
  redis.call('ZADD', KEYS[2], tonumber(ARGV[1]) + tonumber(ARGV[3]), id)
  table.insert(out, id)
  table.insert(out, redis.call('HGET', KEYS[3], id) or '')
end
return out
