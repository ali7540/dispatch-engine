-- Reschedule a failed job for retry, but only if nobody replaced it while it ran (review R2 #6).
-- Without this check a failing run would overwrite a newer schedule of the same id (e.g. a prep-time change
-- rescheduling dispatch-trigger while the old trigger was failing).
-- KEYS[1] = de:jobs:due  KEYS[2] = de:jobs:data
-- ARGV[1] = id  ARGV[2] = raw job we ran  ARGV[3] = new raw job  ARGV[4] = retry at (ms)
-- Returns 1 if rescheduled, 0 if a newer schedule was kept.
if redis.call('HGET', KEYS[2], ARGV[1]) ~= ARGV[2] then return 0 end
if redis.call('ZSCORE', KEYS[1], ARGV[1]) then return 0 end
redis.call('HSET', KEYS[2], ARGV[1], ARGV[3])
redis.call('ZADD', KEYS[1], tonumber(ARGV[4]), ARGV[1])
return 1
