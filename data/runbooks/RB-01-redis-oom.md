---
doc_id: RB-01
title: Redis OOM & Eviction Storm
service_tag: redis
---

## Symptoms
Client services (such as checkout-service or api-gateway) fail write operations with `OOM command not allowed when used memory > 'maxmemory'` or `MISCONF Redis is configured to save RDB snapshots`. Latency spikes across dependent services as cache misses cascade to primary SQL databases.

## Telemetry Signals
- Prometheus `memory_usage_pct` on `redis` exceeds 95% of `maxmemory`.
- Pod logs contain `OOM command not allowed when used memory > 'maxmemory'`.
- Recent deployments may have removed key TTLs (`EX` / `PX`) or introduced unbounded hash/list growth.

## Immediate Mitigation
1. Inspect memory pressure and current policy via `INFO memory` and `CONFIG GET maxmemory-policy`.
2. If policy is `noeviction`, temporarily switch to `volatile-lru` or `allkeys-lru` (`CONFIG SET maxmemory-policy volatile-lru`) to unblock writes.
3. Flush non-critical ephemeral namespaces if memory stays above 95%.

## Permanent Fix
1. Roll back any recent deployment that writes keys without an explicit TTL.
2. Audit top key prefixes using `redis-cli --bigkeys` and enforce max TTLs in application code.
3. Add a Prometheus alert firing when `memory_usage_pct > 80%` for 5 minutes.