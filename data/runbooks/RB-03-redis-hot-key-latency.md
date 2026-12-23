---
doc_id: RB-03
title: Redis Hot Key & Single-Threaded CPU Saturation
service_tag: redis
---

## Symptoms
All services sharing the Redis cluster experience sudden p99 latency spikes (>500ms) and command timeouts, even though total memory usage and network bandwidth look normal.

## Telemetry Signals
- Prometheus `cpu_utilization` on `redis` hits 95–100% on a single core while `p99_latency_ms` climbs above 400ms.
- Pod logs show `Command timed out` or `SLOWLOG` entries dominated by `KEYS *`, `SMEMBERS`, or `HGETALL` on massive collections.
- A single tenant or global configuration key receives disproportionate read RPS (hot key).

## Immediate Mitigation
1. Inspect live expensive commands with `SLOWLOG GET 20` and run `redis-cli --hotkeys` (when using LFU) or `MONITOR` briefly for 2 seconds.
2. Disable or rate-limit any administrative endpoint issuing `O(N)` commands (`KEYS *`, unbounded `LRANGE 0 -1`).
3. Enable short-lived in-process L1 caching (5–15s TTL) on API pods for read-heavy global keys.

## Permanent Fix
1. Replace `KEYS *` with incremental `SCAN` and replace full-collection fetches with paginated `HSCAN` / `ZRANGEBYSCORE`.
2. Shard hot keys across randomized key suffixes (e.g., `config:global:{0..9}`) or serve read traffic via Redis read replicas.
3. Add CI lint rules blocking `KEYS` commands in application code.
