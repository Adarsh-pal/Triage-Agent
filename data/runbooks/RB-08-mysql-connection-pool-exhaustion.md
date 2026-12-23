---
doc_id: RB-08
title: MySQL Connection Pool Exhaustion (ER_CON_COUNT_ERROR)
service_tag: mysql
---

## Symptoms
Microservices fail database queries with `ER_CON_COUNT_ERROR: Too many connections` or ORM pool timeouts (`Timeout acquiring a connection from pool`), causing widespread HTTP 500/503 errors.

## Telemetry Signals
- Prometheus `db_active_conns` hits 100% of `max_connections` and `p99_latency_ms` spikes above 5000ms.
- Pod logs contain `ER_CON_COUNT_ERROR: Too many connections` or `Pool is full`.
- Recent HPA autoscaling events multiplied pod replicas without scaling down per-pod pool size (`replicas * pool_max > db max_connections`), or transactions leaked connections without calling `release()`.

## Immediate Mitigation
1. Run `SHOW PROCESSLIST` to identify sleeping/idle connections or long-running unindexed queries.
2. Cap replica count temporarily or reduce per-pod connection pool `max` setting and trigger a rolling restart.
3. Kill idle leaked sessions older than 120 seconds using an admin superuser connection.

## Permanent Fix
1. Calculate per-pod pool budgets strictly using `(max_connections * 0.8) / max_hpa_replicas` or introduce a connection proxy (ProxySQL / RDS Proxy).
2. Wrap all manual transaction checkouts in `try / finally { conn.release(); }` blocks and enforce `acquireTimeout` and `idleTimeout`.
3. Add Prometheus alerts when `db_active_conns` exceeds 75% of `max_connections`.
