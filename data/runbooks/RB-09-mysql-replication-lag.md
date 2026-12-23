---
doc_id: RB-09
title: MySQL Read Replica Lag & Stale Read Anomalies
service_tag: mysql
---

## Symptoms
Users report missing updates immediately after writes (read-your-own-writes violations), such as newly provisioned cloud instances or orders not appearing on dashboard reloads.

## Telemetry Signals
- Prometheus `p99_latency_ms` remains normal on writes, while read-replica lag metric `Seconds_Behind_Master` climbs from <1s to >30s.
- Pod logs show `EntityNotFoundException` immediately following successful `201 Created` write logs for the same entity ID.
- Large single-transaction `UPDATE`/`DELETE` batch migrations on the primary delay single-threaded or binlog apply on replicas.

## Immediate Mitigation
1. Inspect replica status via `SHOW REPLICA STATUS\G` and verify `Seconds_Behind_Source` and `Replica_SQL_Running_State`.
2. Route latency-critical read-after-write endpoints temporarily to the primary writer database via feature flag.
3. Pause non-urgent bulk backfill or cleanup scripts writing heavy binlog volume to the primary.

## Permanent Fix
1. Route read-after-write flows (user profile updates, newly created resource status) to the primary DB or short-lived Redis write-through cache.
2. Chunk bulk migrations into small batches (1,000–5,000 rows per transaction) with 100ms sleeps to avoid binlog spikes.
3. Enable MySQL multi-threaded parallel replication (`replica_parallel_workers`) and alert when lag exceeds 5 seconds.
