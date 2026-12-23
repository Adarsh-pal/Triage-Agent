---
doc_id: RB-10
title: API Gateway Upstream 504 Gateway Timeout & Tail Latency Amplification
service_tag: api-gateway
---

## Symptoms
Clients receive `504 Gateway Timeout` on aggregate dashboard or checkout endpoints. Average latency may appear acceptable, while p99 tail latency explodes above gateway timeout thresholds (e.g., 5s–10s).

## Telemetry Signals
- Prometheus `p99_latency_ms` on `api-gateway` exceeds 4000ms and `error_rate_5xx` spikes above 5%.
- Pod logs show `ETIMEDOUT`, `upstream request timeout`, or `504 Gateway Timeout` targeting one specific downstream provider or microservice.
- Fan-out endpoints making parallel calls to multiple services suffer tail latency amplification when a single downstream service degrades.

## Immediate Mitigation
1. Identify the slow downstream service from gateway access logs (`upstream_response_time`) and check its Prometheus latency/DB metrics.
2. Lower per-upstream request timeout (e.g., to 2000ms) and return graceful partial/cached responses for non-critical dashboard widgets.
3. Disable aggressive synchronous retries at the gateway to prevent retry storms from worsening downstream overload.

## Permanent Fix
1. Enforce strict timeout budgets across all gateway fan-out calls, paired with bounded exponential backoff + full jitter only on idempotent requests.
2. Isolate slow third-party provider integrations behind asynchronous BullMQ workflows rather than blocking synchronous HTTP requests.
3. Track per-upstream p95/p99 SLOs independently in Prometheus/Grafana.
