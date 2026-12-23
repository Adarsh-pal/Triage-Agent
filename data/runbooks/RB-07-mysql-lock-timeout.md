---
doc_id: RB-07
title: MySQL InnoDB Lock Wait Timeout & Deadlock Spike
service_tag: mysql
---

## Symptoms
Write endpoints return HTTP 500 or 504 with `ER_LOCK_WAIT_TIMEOUT: Lock wait timeout exceeded; try restarting transaction` (Error 1205) or `ER_LOCK_DEADLOCK` (Error 1213). Throughput drops sharply while `db_active_conns` climbs toward pool exhaustion.

## Telemetry Signals
- Prometheus `db_active_conns` exceeds 85% of pool capacity and `p99_latency_ms` exceeds 3000ms.
- Pod logs contain `ER_LOCK_WAIT_TIMEOUT` or `Lock wait timeout exceeded` on hot transactional tables (`orders`, `inventory`, `compute_allocations`).
- Recent migrations or batch jobs lacking composite indexes often cause full-table scans that acquire excessive gap locks under `REPEATABLE READ`.

## Immediate Mitigation
1. Inspect blocking transactions with `SELECT * FROM performance_schema.data_lock_waits` and `SHOW ENGINE INNODB STATUS`.
2. Terminate runaway batch/analytical queries holding locks for >30s using `KILL <process_id>`.
3. Temporarily throttle background reconciliation workers to drain lock queues.

## Permanent Fix
1. Run `EXPLAIN` on slow write/update queries and add missing composite indexes to eliminate gap-lock escalation.
2. Keep transactions short—move external HTTP/API calls outside `BEGIN ... COMMIT` blocks.
3. Enforce consistent row-locking order across concurrent services to prevent deadlocks.