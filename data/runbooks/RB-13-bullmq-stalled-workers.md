---
doc_id: RB-13
title: BullMQ Stalled Jobs & Worker Lock Expiration
service_tag: bullmq
---

## Symptoms
Asynchronous provisioning and webhook jobs fail repeatedly with `job stalled more than allowable limit` or execute duplicate side effects across multiple workers.

## Telemetry Signals
- Prometheus `queue_depth` grows steadily while job failure rate climbs and worker `cpu_utilization` sits near 100%.
- Pod logs contain `Missing lock for job`, `job stalled more than allowable limit`, or `Lock renewal failed`.
- Usually caused by synchronous CPU-heavy code blocking the Node.js event loop longer than BullMQ's `lockDuration` (default 30s), preventing heartbeat lock renewal.

## Immediate Mitigation
1. Scale BullMQ worker replicas horizontally and reduce per-worker `concurrency` so each event loop stays responsive.
2. Increase `lockDuration` (e.g., from 30000ms to 60000ms) only as a short-term stopgap for legitimately long I/O tasks.
3. Check Redis latency (`RB-03`) to ensure lock-renewal heartbeats aren't timing out in Redis.

## Permanent Fix
1. Break long synchronous processing into smaller chunked steps or offload CPU-bound loops to Node.js Worker Threads / sandboxed BullMQ processors.
2. Enforce strict idempotency keys on all job handlers so stalled-job retries never create duplicate cloud resources or double charges.
3. Alert on BullMQ `stalled` event counts > 0 per minute.
