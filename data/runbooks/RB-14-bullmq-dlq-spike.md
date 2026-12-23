---
doc_id: RB-14
title: BullMQ Dead-Letter Queue (DLQ) Surge & Poison-Pill Payloads
service_tag: bullmq
---

## Symptoms
Jobs exhaust all retry attempts and flood the failed/dead-letter queue (DLQ). Customer-facing async workflows (webhooks, billing syncs, VM provisioning) silently stop completing.

## Telemetry Signals
- Prometheus `queue_depth` on `failed` / `dlq` spikes rapidly while `error_rate_5xx` on upstream APIs remains flat.
- Pod logs contain `ValidationError`, `UnrecoverableError`, or `JSON parse error` repeating across exact retry backoff intervals on specific job IDs.
- Recent producer schema change emitted malformed payloads ("poison pills") that workers cannot deserialize.

## Immediate Mitigation
1. Sample 5–10 failed job payloads and stack traces from the DLQ to distinguish transient downstream outages from deterministic schema bugs.
2. Pause auto-replaying the DLQ until the schema mismatch or consumer bug is patched—replaying poison pills wastes worker capacity.
3. Roll back the producer deployment if a newly introduced payload format broke backward compatibility.

## Permanent Fix
1. Validate all job payloads at enqueue time using shared Zod schemas before pushing to BullMQ.
2. Throw BullMQ `UnrecoverableError` for deterministic 4xx/schema validation errors so poison pills skip exponential retries and move straight to DLQ.
3. Build an idempotent DLQ replay tool with payload transformation support and alert when DLQ growth exceeds 10 jobs/5m.
