---
doc_id: RB-15
title: BullMQ Queue Depth Backlog & Consumer Throughput Bottleneck
service_tag: bullmq
---

## Symptoms
Async job completion SLA degrades from seconds to 15+ minutes. Scheduled compute actions and webhook notifications arrive heavily delayed, though jobs eventually succeed without errors.

## Telemetry Signals
- Prometheus `queue_depth` on `waiting` climbs continuously (e.g., >10,000 jobs) while `error_rate_5xx` stays near 0%.
- Worker `cpu_utilization` is low (<30%), indicating I/O-bound waiting (slow external APIs or overly low worker `concurrency`) rather than CPU exhaustion.
- Often triggered by a sudden multi-tenant batch spike, an external API rate-limiter throttling workers, or a single shared queue letting slow bulk jobs starve fast interactive jobs (head-of-line blocking).

## Immediate Mitigation
1. Scale worker deployment replicas immediately and verify Redis/MySQL connection pool headroom before increasing concurrency.
2. Inspect active job types to see if one noisy tenant's bulk batch is starving all other tenants.
3. Temporarily throttle or pause low-priority bulk producers until the waiting queue drains below SLA.

## Permanent Fix
1. Split queues by priority/workload class (e.g., `interactive-high` vs. `bulk-batch`) to eliminate head-of-line blocking.
2. Implement per-tenant fair queuing or BullMQ group/rate-limiter controls so one tenant cannot monopolize shared worker pools.
3. Configure Kubernetes HPA / KEDA to autoscale worker pods directly off Prometheus `queue_depth`.
